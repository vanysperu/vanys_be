import { QueryTypes, Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import { CashMovementDirection } from "../../model/cash_movement.model";
import { buildPaginationMeta, PaginatedResult } from "../../../../../core/utils/paginate";
import { fromMoneyUnits, toMoneyUnits } from "../../../../../core/utils/money";
import { toDateOnlyString, todayInBusinessTz } from "../../../../../utils/dateUtils";
import {
  ADJUSTMENT_ENTRY_FROM_SQL,
  ADJUSTMENT_ENTRY_SCOPE_SQL,
  EXPENSE_ACTIVE_SQL,
  EXPENSE_FUNDING_JOIN_SQL,
  EXPENSE_PAID_BY_COMPANY_SQL,
  REIMBURSEMENT_ALLOCATIONS_FROM_SQL,
  REIMBURSEMENT_SCOPE_SQL,
  LOAN_PAYMENT_FROM_SQL,
  LOAN_PAYMENT_SCOPE_SQL,
  LOAN_SCOPE_SQL,
} from "../shared/cash_flow.sql";
import { correctionsCountSql } from "../../../money_correction/services/shared/corrections_count";
import { parseMoneyCorrectionValues } from "../../../money_correction/services/find/money_correction.service";
import {
  CASH_ACCOUNT_NAME,
  CashAdjustmentAction,
  CashAdjustmentLegType,
  CashEntryKind,
  CashPeriodStatus,
  CashRowAdjustmentInfo,
  CashRowPeriodStatus,
} from "../../../cash_closing/types/cash_closing.types";
import {
  buildCashPeriodStatus,
  CashPeriodMap,
  CashPeriodState,
  periodStatusOfDate,
} from "../../../cash_closing/services/shared/period_state.service";

// Shape normalizado común a todas las fuentes que se juntan en un solo
// listado (pedido explícito del usuario: "toda entrada y salida de dinero").
// Nunca se duplican: cada fila vive en su propia tabla y acá solo se refleja.
//   - "manual": movimientos de esta tabla (alquiler, aporte de capital…).
//   - "quotation_payment": pagos de clientes.
//   - "quotation_expense": gastos de cotizaciones (toda compra de una orden
//     genera uno).
//   - "employee_debt": gastos que un trabajador pagó con su plata fuera de
//     una orden (deuda manual).
//   - "employee_debt_payment": reposiciones a trabajadores.
//
// Caja = dinero que REALMENTE entra o sale de la empresa. Un gasto pagado con
// plata de un trabajador (compra o deuda manual) se lista para que se sepa
// quién lo pagó, pero con moves_cash=false: no suma, porque la empresa no
// soltó nada. El egreso es la reposición, en su fecha, por su monto y desde
// su cuenta (antes la compra figuraba como egreso el día de la compra y la
// reposición no figuraba en ninguna parte).
export type CashMovementSource =
  | "manual"
  | "quotation_payment"
  | "quotation_expense"
  | "employee_debt"
  | "employee_debt_payment";

export const CASH_MOVEMENT_SOURCES: CashMovementSource[] = [
  "manual",
  "quotation_payment",
  "quotation_expense",
  "employee_debt",
  "employee_debt_payment",
];

// Fuentes de las filas de Caja: las 5 de arriba + las transferencias entre
// cuentas (tabla cash_transfer). Una transferencia se lista como DOS filas
// (sale de una cuenta / entra a otra) que mueven el saldo de cada cuenta pero
// NO son ingreso ni egreso de la empresa: van a `transfers` en el resumen.
// Se mantiene aparte de CashMovementSource porque las transferencias no tienen
// historial en money_correction ni patas de ajuste (ver cash_transfer/README).
// "loan" (21-nov): préstamos a personas y sus cobros. Como una transferencia,
// el capital mueve el saldo de la cuenta pero no es ingreso ni egreso (va a
// `transfers` en el resumen); el interés cobrado sí es ingreso. Sin historial
// en money_correction: se corrige desde Préstamos.
export type CashFlowSource = CashMovementSource | "transfer" | "loan";

export const CASH_FLOW_SOURCES: CashFlowSource[] = [...CASH_MOVEMENT_SOURCES, "transfer", "loan"];

// Solo en filas de transferencia: las dos puntas.
export interface CashTransferLegInfo {
  transfer_id: number;
  from_payment_account_id: number | null;
  from_account_name: string;
  to_payment_account_id: number | null;
  to_account_name: string;
}

export interface CashMovementListItem {
  id: string;
  source: CashFlowSource;
  // Solo los movimientos "manual" se pueden deshabilitar desde este módulo
  // — el resto se gestiona desde su propia pantalla de origen.
  source_id: number;
  direction: CashMovementDirection;
  category: string | null;
  amount: number;
  description: string | null;
  occurred_at: string;
  quotation_id: number | null;
  purchase_order_id: number | null;
  business_unit_id: number | null;
  // Empresa del movimiento: el Super Administrador la necesita para ofrecer
  // las cuentas correctas al corregir uno.
  company_id: number;
  // false = gasto pagado con plata de un trabajador: informativo, no suma.
  moves_cash: boolean;
  // Cuenta por la que entró/salió el dinero (null = efectivo; en las filas
  // que no mueven caja, siempre null).
  payment_account_id: number | null;
  payment_account_name: string | null;
  operation_number: string | null;
  // Solo en gastos pagados con plata de un trabajador: quién puso el dinero
  // y cuánto se le repuso ya.
  paid_by_employee_name: string | null;
  reimbursement_status: "pending" | "paid" | null;
  reimbursed_amount: number | null;
  reimbursed_at: string | null;
  // Solo en reposiciones: el monto total de la reposición (si se filtra por
  // tienda o cotización, `amount` es solo la parte que les corresponde).
  reimbursement_total: number | null;
  // Cuántas correcciones tiene la fila (badge "Corregido" + historial), de
  // cualquier fuente: cada una guarda su historial en money_correction.
  corrections_count: number;
  // Solo en filas "quotation_expense" que son una COMPRA de una orden: id de la
  // compra (purchase_order_item_purchase). Con él, Caja abre el diálogo de
  // corregir compra en vez del de corregir gasto. Null = gasto manual.
  purchase_id: number | null;
  // Solo en filas "employee_debt": origen de la deuda. Caja solo lista las
  // manuales (las de compra se corrigen desde la compra), pero se expone para
  // que el frontend no tenga que suponerlo.
  debt_origin: "manual" | "purchase" | null;
  // Factura de un gasto general (30-nov): solo en egresos manuales y deudas
  // manuales a trabajadores. null = sin factura (o la fila no puede llevarla).
  general_invoice: CashRowInvoiceRef | null;
  created_at: string;
  // Cierre de caja (fase 2):
  //   - movement     = fila real de su fuente;
  //   - closing_hold = pata "Valor al cierre": mantiene un mes cerrado tal
  //     como se cerró (fecha original, monto con signo, puede ser negativo);
  //   - adjustment   = pata "Ajuste": la diferencia, registrada el día de la
  //     corrección en el mes abierto (monto con signo).
  entry_kind: CashEntryKind;
  // Estado del mes de la fila (candado en Caja). Solo se calcula para las
  // filas de la página.
  period_status: CashRowPeriodStatus;
  // Solo en las patas: qué corrección las generó y por qué.
  adjustment: CashRowAdjustmentInfo | null;
  // Solo en filas source = "transfer": de qué cuenta a qué cuenta.
  transfer: CashTransferLegInfo | null;
  // Solo en filas source = "loan": de qué préstamo y qué parte es.
  loan: CashLoanLegInfo | null;
}

export interface CashRowInvoiceRef {
  id: number;
  has_file: boolean;
  series_number: string | null;
}

// Fila de un préstamo en Caja (21-nov): la salida del préstamo, o el capital
// o el interés de un cobro (un cobro con interés se lista como dos filas).
export interface CashLoanLegInfo {
  loan_id: number;
  borrower_name: string;
  part: "disbursement" | "principal" | "interest";
}

export interface CashAccountSummary {
  // null = efectivo.
  payment_account_id: number | null;
  payment_account_name: string;
  income: number;
  expense: number;
  // Transferencias entre cuentas (neto con signo: lo que entró por
  // transferencia menos lo que salió). No es ingreso ni egreso.
  transfers: number;
  // Ajustes de meses cerrados registrados en el rango (patas "adjustment",
  // con signo: lo que suman o restan al saldo).
  adjustments: number;
  net: number;
}

// Totales de TODO lo filtrado (no de la página), solo con lo que mueve caja.
// net = income − expense + transfers + adjustments. Las patas "Valor al
// cierre" ya van dentro de income/expense (con signo), así un mes cerrado
// suma exactamente lo que sumaba al cerrarse. `transfers` de la empresa es 0
// salvo que se filtre por cuenta (entonces solo se ve una de las dos puntas):
// pasar plata entre cuentas propias no cambia lo que tiene la empresa.
export interface CashMovementSummary {
  income: number;
  expense: number;
  transfers: number;
  adjustments: number;
  net: number;
  by_account: CashAccountSummary[];
}

export interface CashMovementListResult extends PaginatedResult<CashMovementListItem> {
  summary: CashMovementSummary;
  // Estado del cierre de la empresa filtrada (mismo shape que GET
  // /cash-closing/status); null si un Super Administrador no eligió empresa.
  cash_period: CashPeriodStatus | null;
}

export interface CashMovementListFilter {
  // null = is_system (ve todo). La tienda (businessUnitId) sigue el mismo
  // criterio de alcance ya usado en clientes/cotizaciones/usuarios (ver
  // core/rbac/businessUnitScope.ts).
  companyId: number | null;
  businessUnitId?: number;
  direction?: CashMovementDirection;
  category?: string;
  source?: CashFlowSource;
  // Cuenta; "cash" = solo los movimientos en efectivo (sin cuenta).
  paymentAccountId?: number | "cash";
  quotationId?: number;
  purchaseOrderId?: number;
  dateFrom?: string;
  dateTo?: string;
  page: number;
  limit: number;
}

// Mismos filtros sin paginar, para los totales (cierres de caja, saldos). Con
// `transaction`, todas las consultas corren en la conexión de esa
// transacción (el cierre lee dentro de su transacción READ COMMITTED).
export type CashFlowFilter = Omit<CashMovementListFilter, "page" | "limit"> & { transaction?: Transaction };

interface RawRow {
  id: number;
  direction: CashMovementDirection;
  category: string | null;
  amount: string;
  description: string | null;
  occurred_at: string;
  quotation_id: number | null;
  purchase_order_id: number | null;
  business_unit_id: number | null;
  company_id: number;
  moves_cash: number | string;
  payment_account_id: number | null;
  payment_account_name: string | null;
  paid_by_employee_name?: string | null;
  reimbursement_status?: "pending" | "paid" | null;
  reimbursed_amount?: string | null;
  reimbursed_at?: string | null;
  reimbursement_total?: string | null;
  corrections_count?: number | string | null;
  operation_number?: string | null;
  purchase_id?: number | string | null;
  debt_origin?: "manual" | "purchase" | null;
  // Factura de gasto general (30-nov), en manuales y deudas manuales.
  invoice_id?: number | string | null;
  invoice_has_file?: number | string | null;
  invoice_series_number?: string | null;
  created_at: Date;
}

// Factura de gasto general de la fila (30-nov). Texto fijo: los JOIN van con
// el alias del gasto (`cm` o `ed`) y la columna del vínculo.
const generalInvoiceJoinSql = (column: "cash_movement_id" | "employee_debt_id", expenseAlias: string) =>
  `LEFT JOIN invoice_expense gie ON gie.${column} = ${expenseAlias}.id
      LEFT JOIN invoice ginv ON ginv.id = gie.invoice_id`;
const GENERAL_INVOICE_COLUMNS_SQL =
  "ginv.id AS invoice_id, (ginv.file_name IS NOT NULL) AS invoice_has_file, ginv.series_number AS invoice_series_number";

const generalInvoiceOf = (row: RawRow): CashRowInvoiceRef | null =>
  row.invoice_id === null || row.invoice_id === undefined
    ? null
    : { id: Number(row.invoice_id), has_file: Number(row.invoice_has_file) === 1, series_number: row.invoice_series_number ?? null };

// Condición de cuenta reutilizada por las consultas. `column` es siempre
// un nombre fijo del código, nunca un valor del usuario (que va bindeado).
const accountCondition = (column: string, filter: CashFlowFilter): string => {
  if (filter.paymentAccountId === "cash") return `AND ${column} IS NULL`;
  if (typeof filter.paymentAccountId === "number") return `AND ${column} = :paymentAccountId`;
  return "";
};

const baseReplacements = (filter: CashFlowFilter) => ({
  companyId: filter.companyId,
  businessUnitId: filter.businessUnitId ?? null,
  quotationId: filter.quotationId ?? null,
  purchaseOrderId: filter.purchaseOrderId ?? null,
  category: filter.category ?? null,
  direction: filter.direction ?? null,
  source: filter.source ?? null,
  paymentAccountId: typeof filter.paymentAccountId === "number" ? filter.paymentAccountId : null,
  dateFrom: filter.dateFrom ?? null,
  dateTo: filter.dateTo ?? null,
});

const toItem = (source: CashMovementSource, prefix: string, row: RawRow): CashMovementListItem => ({
  id: `${prefix}-${row.id}`,
  source,
  source_id: row.id,
  direction: row.direction,
  category: row.category,
  amount: Number(row.amount),
  description: row.description,
  occurred_at: row.occurred_at,
  quotation_id: row.quotation_id,
  purchase_order_id: row.purchase_order_id,
  business_unit_id: row.business_unit_id,
  company_id: Number(row.company_id),
  moves_cash: Number(row.moves_cash) === 1,
  payment_account_id: row.payment_account_id,
  payment_account_name: row.payment_account_name,
  operation_number: row.operation_number ?? null,
  paid_by_employee_name: row.paid_by_employee_name ?? null,
  reimbursement_status: row.reimbursement_status ?? null,
  reimbursed_amount: row.reimbursed_amount === null || row.reimbursed_amount === undefined ? null : Number(row.reimbursed_amount),
  reimbursed_at: row.reimbursed_at ?? null,
  reimbursement_total:
    row.reimbursement_total === null || row.reimbursement_total === undefined ? null : Number(row.reimbursement_total),
  corrections_count: Number(row.corrections_count ?? 0),
  purchase_id: row.purchase_id === null || row.purchase_id === undefined ? null : Number(row.purchase_id),
  debt_origin: row.debt_origin ?? null,
  general_invoice: generalInvoiceOf(row),
  created_at: new Date(row.created_at).toISOString(),
  entry_kind: "movement",
  // Se completa después, solo para las filas de la página (ver withPeriodStatus).
  period_status: "no_ledger",
  adjustment: null,
  transfer: null,
  loan: null,
});

const selectRows = async <T = RawRow>(sql: string, filter: CashFlowFilter): Promise<T[]> =>
  (await DataBase.instance.sequelize.query(sql, {
    type: QueryTypes.SELECT,
    replacements: baseReplacements(filter),
    transaction: filter.transaction,
  })) as T[];

// corrections_count: cuántas correcciones tiene cada fila, dentro de la MISMA
// consulta (nunca una consulta aparte por fila) y en TODAS las fuentes. La
// subconsulta cuenta sobre el índice (source_type, source_id, created_at) de
// money_correction.
const getManualMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  const rows = await selectRows(
    `
      SELECT cm.id, cm.direction, cm.category, cm.amount, cm.description, cm.occurred_at, cm.quotation_id,
             cm.purchase_order_id, cm.business_unit_id, cm.company_id, 1 AS moves_cash, cm.payment_account_id,
             pa.name AS payment_account_name, cm.operation_number,
             ${correctionsCountSql("manual", "cm.id")} AS corrections_count,
             ${GENERAL_INVOICE_COLUMNS_SQL},
             cm.created_at
      FROM cash_movement cm
      LEFT JOIN general_variable pa ON pa.id = cm.payment_account_id
      ${generalInvoiceJoinSql("cash_movement_id", "cm")}
      WHERE cm.is_deleted = false
        AND (:companyId IS NULL OR cm.company_id = :companyId)
        AND (:businessUnitId IS NULL OR cm.business_unit_id = :businessUnitId)
        AND (:direction IS NULL OR cm.direction = :direction)
        AND (:category IS NULL OR cm.category = :category)
        AND (:quotationId IS NULL OR cm.quotation_id = :quotationId)
        AND (:purchaseOrderId IS NULL OR cm.purchase_order_id = :purchaseOrderId)
        AND (:dateFrom IS NULL OR cm.occurred_at >= :dateFrom)
        AND (:dateTo IS NULL OR cm.occurred_at <= :dateTo)
        ${accountCondition("cm.payment_account_id", filter)}
    `,
    filter
  );

  return rows.map((row) => toItem("manual", "manual", row));
};

const getQuotationPaymentMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  // Los pagos son siempre un ingreso sin orden de compra asociada — si se
  // pide "egreso" o un purchase_order_id puntual, ningún pago puede
  // matchear, así que se ahorra la consulta.
  if (filter.direction === "expense" || filter.purchaseOrderId) return [];

  const rows = await selectRows(
    `
      SELECT qp.id, 'income' AS direction, qp.method AS category, qp.amount, qp.notes AS description,
             qp.paid_at AS occurred_at, qp.quotation_id, NULL AS purchase_order_id, q.business_unit_id, q.company_id,
             1 AS moves_cash, qp.payment_account_id, pa.name AS payment_account_name, qp.operation_number,
             ${correctionsCountSql("quotation_payment", "qp.id")} AS corrections_count, qp.created_at
      FROM quotation_payment qp
      INNER JOIN quotation q ON q.id = qp.quotation_id
      LEFT JOIN general_variable pa ON pa.id = qp.payment_account_id
      WHERE qp.is_deleted = false
        AND (:companyId IS NULL OR q.company_id = :companyId)
        AND (:businessUnitId IS NULL OR q.business_unit_id = :businessUnitId)
        AND (:quotationId IS NULL OR qp.quotation_id = :quotationId)
        AND (:category IS NULL OR qp.method = :category)
        AND (:dateFrom IS NULL OR qp.paid_at >= :dateFrom)
        AND (:dateTo IS NULL OR qp.paid_at <= :dateTo)
        ${accountCondition("qp.payment_account_id", filter)}
    `,
    filter
  );

  return rows.map((row) => toItem("quotation_payment", "qp", row));
};

const getQuotationExpenseMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  if (filter.direction === "income") return [];

  // Con filtro de cuenta solo entran los gastos que pagó la empresa: uno
  // pagado por un trabajador no salió de ninguna cuenta (ni de efectivo).
  const accountFilter = filter.paymentAccountId === undefined
    ? ""
    : `${accountCondition("qe.payment_account_id", filter)} AND ${EXPENSE_PAID_BY_COMPANY_SQL}`;

  const rows = await selectRows(
    `
      SELECT qe.id, 'expense' AS direction, qe.category, qe.amount, qe.description, qe.spent_at AS occurred_at,
             qe.quotation_id, poi.purchase_order_id, q.business_unit_id, q.company_id,
             CASE WHEN ${EXPENSE_PAID_BY_COMPANY_SQL} THEN 1 ELSE 0 END AS moves_cash,
             CASE WHEN ${EXPENSE_PAID_BY_COMPANY_SQL} THEN qe.payment_account_id ELSE NULL END AS payment_account_id,
             CASE WHEN ${EXPENSE_PAID_BY_COMPANY_SQL} THEN pa.name ELSE NULL END AS payment_account_name,
             CASE WHEN ${EXPENSE_PAID_BY_COMPANY_SQL} THEN qe.operation_number ELSE NULL END AS operation_number,
             CASE WHEN ${EXPENSE_PAID_BY_COMPANY_SQL} THEN NULL ELSE CONCAT(u.name, ' ', u.paternal_lastname) END
               AS paid_by_employee_name,
             COALESCE(ed.status, xed.status) AS reimbursement_status,
             COALESCE(ed.paid_amount, xed.paid_amount) AS reimbursed_amount,
             COALESCE(ed.paid_at, xed.paid_at) AS reimbursed_at,
             fpop.id AS purchase_id,
             ${correctionsCountSql("quotation_expense", "qe.id")} AS corrections_count,
             qe.created_at
      FROM quotation_expense qe
      INNER JOIN quotation q ON q.id = qe.quotation_id
      ${EXPENSE_FUNDING_JOIN_SQL}
      LEFT JOIN purchase_order_item poi ON poi.id = fpop.purchase_order_item_id
      LEFT JOIN employee_debt ed ON ed.purchase_order_item_purchase_id = fpop.id
      LEFT JOIN employee_debt xed ON xed.quotation_expense_id = qe.id
      LEFT JOIN user u ON u.id = COALESCE(fpop.paid_by_user_id, xed.user_id)
      LEFT JOIN general_variable pa ON pa.id = qe.payment_account_id
      WHERE ${EXPENSE_ACTIVE_SQL}
        AND (:companyId IS NULL OR q.company_id = :companyId)
        AND (:businessUnitId IS NULL OR q.business_unit_id = :businessUnitId)
        AND (:quotationId IS NULL OR qe.quotation_id = :quotationId)
        AND (:purchaseOrderId IS NULL OR poi.purchase_order_id = :purchaseOrderId)
        AND (:category IS NULL OR qe.category = :category)
        AND (:dateFrom IS NULL OR qe.spent_at >= :dateFrom)
        AND (:dateTo IS NULL OR qe.spent_at <= :dateTo)
        ${accountFilter}
    `,
    filter
  );

  return rows.map((row) => toItem("quotation_expense", "qe", row));
};

// Deudas manuales: un gasto que el trabajador pagó con su plata fuera de una
// orden. Informativo (no mueve caja): no tiene cuenta, cotización ni orden.
const getManualDebtMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  const cannotMatch =
    filter.direction === "income" ||
    filter.paymentAccountId !== undefined ||
    filter.quotationId !== undefined ||
    filter.purchaseOrderId !== undefined;
  if (cannotMatch) return [];

  const rows = await selectRows(
    `
      SELECT ed.id, 'expense' AS direction, ed.category, ed.amount, ed.description, ed.incurred_at AS occurred_at,
             NULL AS quotation_id, NULL AS purchase_order_id, ed.business_unit_id, ed.company_id, 0 AS moves_cash,
             NULL AS payment_account_id, NULL AS payment_account_name,
             CONCAT(u.name, ' ', u.paternal_lastname) AS paid_by_employee_name,
             ed.status AS reimbursement_status, ed.paid_amount AS reimbursed_amount, ed.paid_at AS reimbursed_at,
             ed.origin AS debt_origin,
             ${correctionsCountSql("employee_debt", "ed.id")} AS corrections_count,
             ${GENERAL_INVOICE_COLUMNS_SQL},
             ed.created_at
      FROM employee_debt ed
      INNER JOIN user u ON u.id = ed.user_id
      ${generalInvoiceJoinSql("employee_debt_id", "ed")}
      WHERE ed.origin = 'manual' AND ed.status <> 'cancelled'
        AND (:companyId IS NULL OR ed.company_id = :companyId)
        AND (:businessUnitId IS NULL OR ed.business_unit_id = :businessUnitId)
        AND (:category IS NULL OR ed.category = :category)
        AND (:dateFrom IS NULL OR ed.incurred_at >= :dateFrom)
        AND (:dateTo IS NULL OR ed.incurred_at <= :dateTo)
    `,
    filter
  );

  return rows.map((row) => toItem("employee_debt", "ed", row));
};

// Reposiciones: el egreso real de lo que los trabajadores pagaron con su
// plata. Con filtro de tienda, cotización u orden, el monto es solo la
// parte de la reposición que cubrió deudas de ahí (ver cash_flow.sql.ts).
// MAX() en las columnas fijas de la reposición: MariaDB no reconoce la
// dependencia funcional con p.id bajo ONLY_FULL_GROUP_BY.
const getReimbursementMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  if (filter.direction === "income" || filter.category !== undefined) return [];

  const rows = await selectRows(
    `
      SELECT p.id, 'expense' AS direction, NULL AS category, SUM(a.amount) AS amount,
             MAX(p.amount) AS reimbursement_total,
             CONCAT('Reposición a ', MAX(u.name), ' ', MAX(u.paternal_lastname)) AS description,
             MAX(p.paid_at) AS occurred_at, NULL AS quotation_id, NULL AS purchase_order_id,
             NULL AS business_unit_id, MAX(p.company_id) AS company_id, 1 AS moves_cash,
             MAX(p.payment_account_id) AS payment_account_id,
             MAX(pa.name) AS payment_account_name,
             MAX(p.operation_number) AS operation_number,
             ${correctionsCountSql("employee_debt_payment", "p.id")} AS corrections_count,
             MAX(p.created_at) AS created_at
      FROM ${REIMBURSEMENT_ALLOCATIONS_FROM_SQL}
      INNER JOIN user u ON u.id = p.user_id
      LEFT JOIN general_variable pa ON pa.id = p.payment_account_id
      WHERE ${REIMBURSEMENT_SCOPE_SQL}
        AND (:quotationId IS NULL OR rq.id = :quotationId)
        AND (:purchaseOrderId IS NULL OR rpo.id = :purchaseOrderId)
        AND (:dateFrom IS NULL OR p.paid_at >= :dateFrom)
        AND (:dateTo IS NULL OR p.paid_at <= :dateTo)
        ${accountCondition("p.payment_account_id", filter)}
      GROUP BY p.id
    `,
    filter
  );

  return rows.map((row) => toItem("employee_debt_payment", "edp", row));
};

interface RawAdjustmentRow {
  id: number;
  source_type: CashMovementSource;
  source_id: number;
  leg: CashAdjustmentLegType;
  direction: CashMovementDirection;
  amount: string;
  occurred_at: string | Date;
  quotation_id: number | null;
  purchase_order_id: number | null;
  business_unit_id: number | null;
  company_id: number;
  payment_account_id: number | null;
  payment_account_name: string | null;
  affected_period: string;
  money_correction_id: number;
  posted_date: string | Date | null;
  reason: string;
  previous_values: unknown;
  new_values: unknown;
  created_by_name: string | null;
  corrections_count: number | string | null;
  purchase_id: number | string | null;
  created_at: Date;
}

const nullableNumber = (value: unknown): number | null =>
  value === null || value === undefined || value === "" ? null : Number(value);

// Qué hizo la corrección padre: anular/restaurar guardan { is_deleted } en
// sus valores (core/money/cashPeriod.ts → toggleAdjustmentValues).
const adjustmentActionOf = (nextValues: Record<string, unknown>): CashAdjustmentAction => {
  if (!("is_deleted" in nextValues)) return "correction";
  return Number(nextValues.is_deleted) === 1 ? "annul" : "restore";
};

const toAdjustmentItem = (row: RawAdjustmentRow): CashMovementListItem => {
  const previous = parseMoneyCorrectionValues(row.previous_values, row.source_type);
  const next = parseMoneyCorrectionValues(row.new_values, row.source_type);
  const occurredAt = toDateOnlyString(row.occurred_at);
  return {
    id: `adj-${row.id}`,
    source: row.source_type,
    source_id: Number(row.source_id),
    direction: row.direction,
    category: null,
    amount: Number(row.amount),
    description: null,
    occurred_at: occurredAt,
    quotation_id: nullableNumber(row.quotation_id),
    purchase_order_id: nullableNumber(row.purchase_order_id),
    business_unit_id: nullableNumber(row.business_unit_id),
    company_id: Number(row.company_id),
    moves_cash: true,
    payment_account_id: nullableNumber(row.payment_account_id),
    payment_account_name: row.payment_account_name,
    operation_number: null,
    paid_by_employee_name: null,
    reimbursement_status: null,
    reimbursed_amount: null,
    reimbursed_at: null,
    reimbursement_total: null,
    corrections_count: Number(row.corrections_count ?? 0),
    purchase_id: nullableNumber(row.purchase_id),
    debt_origin: null,
    general_invoice: null,
    created_at: new Date(row.created_at).toISOString(),
    entry_kind: row.leg === "hold" ? "closing_hold" : "adjustment",
    period_status: "no_ledger",
    adjustment: {
      correction_id: Number(row.money_correction_id),
      affected_period: row.affected_period,
      posted_date: row.posted_date === null ? occurredAt : toDateOnlyString(row.posted_date),
      action: adjustmentActionOf(next),
      previous_amount: typeof previous.amount === "number" || typeof previous.amount === "string" ? Number(previous.amount) : null,
      new_amount: typeof next.amount === "number" || typeof next.amount === "string" ? Number(next.amount) : null,
      reason: row.reason,
      created_by_name: row.created_by_name,
    },
    transfer: null,
    loan: null,
  };
};

// 6.º lector: patas de ajuste del cierre de caja (cash_adjustment_entry).
// Mismos filtros que el resto sobre la pata (`e`): fuente, sentido,
// cotización, orden, fecha, cuenta y empresa/tienda. Las patas no tienen
// categoría: con filtro de categoría no entra ninguna (limitación
// documentada en el README de cierres).
const getAdjustmentEntries = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  if (filter.category !== undefined) return [];

  const rows = await selectRows<RawAdjustmentRow>(
    `
      SELECT e.id, e.source_type, e.source_id, e.leg, e.direction, e.amount, e.entry_date AS occurred_at,
             e.quotation_id, e.purchase_order_id, e.business_unit_id, e.company_id, e.payment_account_id,
             pa.name AS payment_account_name, e.affected_period, e.money_correction_id,
             (SELECT MAX(pe.entry_date) FROM cash_adjustment_entry pe
               WHERE pe.money_correction_id = e.money_correction_id AND pe.leg = 'posting') AS posted_date,
             mc.reason, mc.previous_values, mc.new_values,
             CONCAT(u.name, ' ', u.paternal_lastname) AS created_by_name,
             (SELECT COUNT(*) FROM money_correction cc
               WHERE cc.source_type = e.source_type AND cc.source_id = e.source_id) AS corrections_count,
             CASE WHEN e.source_type = 'quotation_expense'
               THEN (SELECT MAX(ap.id) FROM purchase_order_item_purchase ap WHERE ap.quotation_expense_id = e.source_id)
               ELSE NULL END AS purchase_id,
             e.created_at
      FROM ${ADJUSTMENT_ENTRY_FROM_SQL}
      LEFT JOIN user u ON u.id = mc.created_by
      WHERE ${ADJUSTMENT_ENTRY_SCOPE_SQL}
        AND (:source IS NULL OR e.source_type = :source)
        AND (:direction IS NULL OR e.direction = :direction)
        AND (:quotationId IS NULL OR e.quotation_id = :quotationId)
        AND (:purchaseOrderId IS NULL OR e.purchase_order_id = :purchaseOrderId)
        AND (:dateFrom IS NULL OR e.entry_date >= :dateFrom)
        AND (:dateTo IS NULL OR e.entry_date <= :dateTo)
        ${accountCondition("e.payment_account_id", filter)}
    `,
    filter
  );

  return rows.map(toAdjustmentItem);
};

interface RawTransferRow {
  id: number;
  amount: string;
  description: string | null;
  occurred_at: string;
  business_unit_id: number | null;
  company_id: number;
  operation_number: string | null;
  from_payment_account_id: number | null;
  from_account_name: string | null;
  to_payment_account_id: number | null;
  to_account_name: string | null;
  created_at: Date;
}

// ¿La pata (cuenta de esa punta) pasa el filtro de cuenta?
const legMatchesAccount = (accountId: number | null, filter: CashFlowFilter): boolean => {
  if (filter.paymentAccountId === undefined) return true;
  if (filter.paymentAccountId === "cash") return accountId === null;
  return accountId === filter.paymentAccountId;
};

// Una pata de transferencia como fila de Caja: la salida es un "expense" de la
// cuenta de origen y la entrada un "income" de la de destino (así el saldo de
// cada cuenta cuadra), pero buildSummary las suma en `transfers`, nunca en
// ingresos/egresos de la empresa.
const toTransferLeg = (row: RawTransferRow, direction: CashMovementDirection): CashMovementListItem => {
  const fromId = nullableNumber(row.from_payment_account_id);
  const toId = nullableNumber(row.to_payment_account_id);
  const transfer: CashTransferLegInfo = {
    transfer_id: Number(row.id),
    from_payment_account_id: fromId,
    from_account_name: fromId === null ? CASH_ACCOUNT_NAME : (row.from_account_name ?? "Cuenta"),
    to_payment_account_id: toId,
    to_account_name: toId === null ? CASH_ACCOUNT_NAME : (row.to_account_name ?? "Cuenta"),
  };
  const isOut = direction === "expense";
  return {
    ...toItem("manual", "trf", {
      id: row.id,
      direction,
      category: null,
      amount: row.amount,
      description: row.description,
      occurred_at: toDateOnlyString(row.occurred_at),
      quotation_id: null,
      purchase_order_id: null,
      business_unit_id: row.business_unit_id,
      company_id: row.company_id,
      moves_cash: 1,
      payment_account_id: isOut ? fromId : toId,
      payment_account_name: isOut ? transfer.from_account_name : transfer.to_account_name,
      operation_number: row.operation_number,
      created_at: row.created_at,
    }),
    // Dos filas por transferencia: el id de la fila lleva la punta.
    id: `trf-${row.id}-${isOut ? "out" : "in"}`,
    source: "transfer",
    transfer,
  };
};

// 7.º lector: transferencias entre cuentas (cash_transfer). Mismos filtros que
// el resto; una transferencia no tiene categoría, cotización ni orden, así que
// con esos filtros no entra ninguna. Con filtro de cuenta o de sentido entra
// solo la punta que corresponde.
const getTransferMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  const cannotMatch =
    filter.category !== undefined || filter.quotationId !== undefined || filter.purchaseOrderId !== undefined;
  if (cannotMatch) return [];

  const rows = await selectRows<RawTransferRow>(
    `
      SELECT t.id, t.amount, t.description, t.occurred_at, t.business_unit_id, t.company_id, t.operation_number,
             t.from_payment_account_id, fa.name AS from_account_name,
             t.to_payment_account_id, ta.name AS to_account_name, t.created_at
      FROM cash_transfer t
      LEFT JOIN general_variable fa ON fa.id = t.from_payment_account_id
      LEFT JOIN general_variable ta ON ta.id = t.to_payment_account_id
      WHERE t.is_deleted = false
        AND (:companyId IS NULL OR t.company_id = :companyId)
        AND (:businessUnitId IS NULL OR t.business_unit_id = :businessUnitId)
        AND (:dateFrom IS NULL OR t.occurred_at >= :dateFrom)
        AND (:dateTo IS NULL OR t.occurred_at <= :dateTo)
    `,
    filter
  );

  const wants = (direction: CashMovementDirection) => filter.direction === undefined || filter.direction === direction;
  return rows.flatMap((row) => {
    const legs: CashMovementListItem[] = [];
    if (wants("expense") && legMatchesAccount(nullableNumber(row.from_payment_account_id), filter)) {
      legs.push(toTransferLeg(row, "expense"));
    }
    if (wants("income") && legMatchesAccount(nullableNumber(row.to_payment_account_id), filter)) {
      legs.push(toTransferLeg(row, "income"));
    }
    return legs;
  });
};

interface RawLoanLegRow {
  id: number;
  loan_id: number;
  borrower_name: string;
  amount: string;
  occurred_at: string;
  business_unit_id: number | null;
  company_id: number;
  payment_account_id: number | null;
  payment_account_name: string | null;
  operation_number: string | null;
  created_at: Date;
}

const LOAN_LEG_TEXT: Record<CashLoanLegInfo["part"], string> = {
  disbursement: "Préstamo a",
  principal: "Cobro de préstamo (capital) —",
  interest: "Interés de préstamo —",
};

const toLoanLeg = (row: RawLoanLegRow, part: CashLoanLegInfo["part"]): CashMovementListItem => {
  const accountId = nullableNumber(row.payment_account_id);
  const direction: CashMovementDirection = part === "disbursement" ? "expense" : "income";
  return {
    ...toItem("manual", "loan", {
      id: row.id,
      direction,
      category: null,
      amount: row.amount,
      description: `${LOAN_LEG_TEXT[part]} ${row.borrower_name}`,
      occurred_at: toDateOnlyString(row.occurred_at),
      quotation_id: null,
      purchase_order_id: null,
      business_unit_id: row.business_unit_id,
      company_id: row.company_id,
      moves_cash: 1,
      payment_account_id: accountId,
      payment_account_name: accountId === null ? CASH_ACCOUNT_NAME : (row.payment_account_name ?? "Cuenta"),
      operation_number: row.operation_number,
      created_at: row.created_at,
    }),
    // Un cobro puede dar dos filas (capital e interés): el id lleva la parte.
    id: part === "disbursement" ? `loan-${row.id}` : `loanpay-${row.id}-${part}`,
    source: "loan",
    loan: { loan_id: Number(row.loan_id), borrower_name: row.borrower_name, part },
  };
};

// 8.º lector: préstamos (salida del día del préstamo) y sus cobros (capital
// e interés por separado). Sin categoría, cotización ni orden: con esos
// filtros no entra ninguno.
const getLoanMovements = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  const cannotMatch =
    filter.category !== undefined || filter.quotationId !== undefined || filter.purchaseOrderId !== undefined;
  if (cannotMatch) return [];
  const wants = (direction: CashMovementDirection) => filter.direction === undefined || filter.direction === direction;

  const [loans, payments] = await Promise.all([
    wants("expense")
      ? selectRows<RawLoanLegRow>(
          `
            SELECT l.id, l.id AS loan_id, l.borrower_name, l.principal AS amount, l.loaned_at AS occurred_at,
                   l.business_unit_id, l.company_id, l.payment_account_id, pa.name AS payment_account_name,
                   l.operation_number, l.created_at
            FROM loan l
            LEFT JOIN general_variable pa ON pa.id = l.payment_account_id
            WHERE ${LOAN_SCOPE_SQL}
              AND (:dateFrom IS NULL OR l.loaned_at >= :dateFrom)
              AND (:dateTo IS NULL OR l.loaned_at <= :dateTo)
              ${accountCondition("l.payment_account_id", filter)}
          `,
          filter
        )
      : Promise.resolve([]),
    wants("income")
      ? selectRows<RawLoanLegRow & { principal_part: string; interest_part: string }>(
          `
            SELECT lp.id, lp.loan_id, l.borrower_name, lp.amount, lp.principal_part, lp.interest_part,
                   lp.paid_at AS occurred_at, l.business_unit_id, l.company_id, lp.payment_account_id,
                   pa.name AS payment_account_name, lp.operation_number, lp.created_at
            FROM ${LOAN_PAYMENT_FROM_SQL}
            LEFT JOIN general_variable pa ON pa.id = lp.payment_account_id
            WHERE ${LOAN_PAYMENT_SCOPE_SQL}
              AND (:dateFrom IS NULL OR lp.paid_at >= :dateFrom)
              AND (:dateTo IS NULL OR lp.paid_at <= :dateTo)
              ${accountCondition("lp.payment_account_id", filter)}
          `,
          filter
        )
      : Promise.resolve([]),
  ]);

  return [
    ...loans.map((row) => toLoanLeg(row, "disbursement")),
    ...payments.flatMap((row) => [
      ...(Number(row.principal_part) > 0 ? [toLoanLeg({ ...row, amount: row.principal_part }, "principal")] : []),
      ...(Number(row.interest_part) > 0 ? [toLoanLeg({ ...row, amount: row.interest_part }, "interest")] : []),
    ]),
  ];
};

const SOURCE_LOADERS: Record<CashFlowSource, (filter: CashFlowFilter) => Promise<CashMovementListItem[]>> = {
  manual: getManualMovements,
  quotation_payment: getQuotationPaymentMovements,
  quotation_expense: getQuotationExpenseMovements,
  employee_debt: getManualDebtMovements,
  employee_debt_payment: getReimbursementMovements,
  transfer: getTransferMovements,
  loan: getLoanMovements,
};

// Todas las filas filtradas (las 6 fuentes, o la pedida, + las patas de
// ajuste), sin ordenar ni paginar. Las patas de ajuste nunca son de una
// transferencia: con ?source=transfer no se cargan.
const loadCashFlowRows = async (filter: CashFlowFilter): Promise<CashMovementListItem[]> => {
  const sources: CashFlowSource[] = filter.source ? [filter.source] : CASH_FLOW_SOURCES;
  const withAdjustments = filter.source !== "transfer" && filter.source !== "loan";
  const loaders = [...sources.map((source) => SOURCE_LOADERS[source]), ...(withAdjustments ? [getAdjustmentEntries] : [])];
  const results = await Promise.all(loaders.map((loader) => loader(filter)));
  return results.flat();
};

interface AccountCents {
  id: number | null;
  name: string;
  income: number;
  expense: number;
  transfers: number;
  adjustments: number;
}

// Efecto de una fila en el saldo, en céntimos con signo.
const netCents = (direction: CashMovementDirection, cents: number): number => (direction === "income" ? cents : -cents);

// Totales en céntimos (sin errores de redondeo), solo de lo que mueve caja.
//   - movement y closing_hold suman a income/expense según su sentido (una
//     pata "Valor al cierre" lleva signo: puede restar);
//   - transfer (pata de una transferencia entre cuentas) va a `transfers` con
//     su efecto en el saldo de ESA cuenta: no es ingreso ni egreso;
//   - adjustment (pata posting) va a `adjustments` con su efecto en el saldo.
const buildSummary = (rows: CashMovementListItem[]): CashMovementSummary => {
  const accounts = new Map<string, AccountCents>();
  let incomeCents = 0;
  let expenseCents = 0;
  let transferCents = 0;
  let adjustmentCents = 0;

  for (const row of rows) {
    if (!row.moves_cash) continue;
    const cents = toMoneyUnits(row.amount);
    const key = row.payment_account_id === null ? "cash" : String(row.payment_account_id);
    const current = accounts.get(key) ?? {
      id: row.payment_account_id,
      name: row.payment_account_id === null ? "Efectivo" : (row.payment_account_name ?? "Cuenta"),
      income: 0,
      expense: 0,
      transfers: 0,
      adjustments: 0,
    };
    // Capital de un préstamo (lo prestado y lo devuelto): como una transferencia,
    // mueve el saldo pero no es ingreso ni egreso. El interés cae abajo como ingreso.
    const isLoanCapital = row.source === "loan" && row.loan?.part !== "interest";
    if (row.source === "transfer" || isLoanCapital) {
      const effect = netCents(row.direction, cents);
      transferCents += effect;
      accounts.set(key, { ...current, transfers: current.transfers + effect });
      continue;
    }
    if (row.entry_kind === "adjustment") {
      const effect = netCents(row.direction, cents);
      adjustmentCents += effect;
      accounts.set(key, { ...current, adjustments: current.adjustments + effect });
      continue;
    }
    if (row.direction === "income") {
      incomeCents += cents;
      accounts.set(key, { ...current, income: current.income + cents });
      continue;
    }
    expenseCents += cents;
    accounts.set(key, { ...current, expense: current.expense + cents });
  }

  // Efectivo primero; después las cuentas por nombre.
  const byAccount = [...accounts.values()]
    .sort((a, b) => (a.id === null ? -1 : b.id === null ? 1 : a.name.localeCompare(b.name, "es")))
    .map((account) => ({
      payment_account_id: account.id,
      payment_account_name: account.name,
      income: fromMoneyUnits(account.income),
      expense: fromMoneyUnits(account.expense),
      transfers: fromMoneyUnits(account.transfers),
      adjustments: fromMoneyUnits(account.adjustments),
      net: fromMoneyUnits(account.income - account.expense + account.transfers + account.adjustments),
    }));

  return {
    income: fromMoneyUnits(incomeCents),
    expense: fromMoneyUnits(expenseCents),
    transfers: fromMoneyUnits(transferCents),
    adjustments: fromMoneyUnits(adjustmentCents),
    net: fromMoneyUnits(incomeCents - expenseCents + transferCents + adjustmentCents),
    by_account: byAccount,
  };
};

/**
 * Totales de Caja (mismo cálculo que el resumen del listado) sin paginar ni
 * armar filas para el cliente. Es la ÚNICA fuente de los números del cierre
 * de caja y de los saldos (cash_closing/services/shared/balances.service.ts):
 * así un mes cerrado siempre coincide con lo que muestra Caja para ese rango.
 */
const getCashFlowSummary = async (filter: CashFlowFilter): Promise<CashMovementSummary> =>
  buildSummary(await loadCashFlowRows(filter));

// Libro + meses de varias empresas en dos consultas (las empresas de una
// página de Caja: un Super Administrador sin empresa elegida ve varias).
const loadPeriodMaps = async (companyIds: number[]): Promise<Map<number, CashPeriodMap>> => {
  const maps = new Map<number, CashPeriodMap>();
  if (companyIds.length === 0) return maps;

  const ledgers = await DataBase.instance.cash_ledger.findAll({ where: { company_id: companyIds } });
  const ledgerCompanyIds = ledgers.map((ledger) => Number(ledger.company_id));
  const periodRows =
    ledgerCompanyIds.length === 0
      ? []
      : await DataBase.instance.cash_period.findAll({ where: { company_id: ledgerCompanyIds }, order: [["period", "ASC"]] });

  for (const ledger of ledgers) {
    const companyId = Number(ledger.company_id);
    const periods = new Map<string, CashPeriodState>(
      periodRows
        .filter((row) => Number(row.company_id) === companyId)
        .map((row) => [
          row.period,
          { id: Number(row.id), period: row.period, status: row.status, closeCount: Number(row.close_count) },
        ])
    );
    maps.set(companyId, {
      ledger: {
        id: Number(ledger.id),
        companyId,
        startPeriod: ledger.start_period,
        startDate: toDateOnlyString(ledger.start_date),
        notes: ledger.notes,
      },
      periods,
    });
  }
  return maps;
};

const EMPTY_PERIOD_MAP: CashPeriodMap = { ledger: null, periods: new Map() };

// Candado de cada fila de la página: estado del mes de su fecha en el libro
// de SU empresa.
const withPeriodStatus = (rows: CashMovementListItem[], maps: Map<number, CashPeriodMap>): CashMovementListItem[] =>
  rows.map((row) => ({
    ...row,
    period_status: periodStatusOfDate(maps.get(row.company_id) ?? EMPTY_PERIOD_MAP, row.occurred_at),
  }));

// Junta las fuentes pedidas, ordena por fecha (y created_at como desempate)
// y pagina en memoria — volumen esperado de un libro de caja de una pyme,
// nunca millones de filas (CLAUDE.md sección 8: evitar sobre-ingeniería
// para una escala que no existe). El resumen se calcula sobre TODO lo
// filtrado, no sobre la página.
const getCashMovementsList = async (filter: CashMovementListFilter): Promise<CashMovementListResult> => {
  const merged = (await loadCashFlowRows(filter)).sort((a, b) => {
    if (a.occurred_at !== b.occurred_at) return a.occurred_at < b.occurred_at ? 1 : -1;
    return a.created_at < b.created_at ? 1 : -1;
  });

  const total = merged.length;
  const offset = (filter.page - 1) * filter.limit;
  const page = merged.slice(offset, offset + filter.limit);

  const companyIds = [...new Set([...page.map((row) => row.company_id), ...(filter.companyId === null ? [] : [filter.companyId])])];
  const maps = await loadPeriodMaps(companyIds);
  const cashPeriod =
    filter.companyId === null
      ? null
      : buildCashPeriodStatus(maps.get(filter.companyId) ?? EMPTY_PERIOD_MAP, todayInBusinessTz());

  return {
    data: withPeriodStatus(page, maps),
    meta: buildPaginationMeta(total, filter.page, filter.limit),
    summary: buildSummary(merged),
    cash_period: cashPeriod,
  };
};

const getCashMovementById = async (id: number) => {
  return DataBase.instance.cash_movement.findOne({ where: { id } });
};

export { getCashMovementsList, getCashMovementById, getCashFlowSummary };
