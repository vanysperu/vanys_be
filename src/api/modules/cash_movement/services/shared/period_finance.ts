import { getTrendService } from "../../../statistics/services/find/trend.service";
import { MONEY_SCOPE_SQL, selectRows, toMoney } from "../../../statistics/services/shared/scope";
import { StatisticsScope } from "../../../statistics/types/statistics.types";
import { getIgvRate } from "../../../quotation/services/shared/tax_config";
import { periodBounds } from "../../../../../utils/dateUtils";
import { EXPENSE_ACTIVE_SQL } from "./cash_flow.sql";
import { excludePracticeCompaniesSql } from "../../../../../core/rbac/practiceScope";
import { getCompanyMoneyScale } from "../../../../../core/money/company_money_scale";
import { MAX_MONEY_SCALE, MoneyScale, roundMoney } from "../../../../../utils/numbers";

// Resultado de un mes de Caja y el IGV que corresponde pagarle a SUNAT
// (pedido explícito del usuario: "ver la ganancia que va del mes, lo que quedó
// neto en cada cierre y cuánto IGV hay que pagar, así saber cuánto nos queda").
export interface PeriodFinance {
  period: string; // YYYY-MM
  // Mismos números que Caja y Estadísticas (getTrendService): cobros + otros
  // ingresos, egresos y ajustes de meses cerrados, por fecha del movimiento.
  income: number;
  expenses: number;
  // Desglose de expenses y ventas ganadas del mes por fecha de emisión (02-dic,
  // gráfica de crecimiento de Estadísticas).
  quotation_expenses: number;
  other_expenses: number;
  won: number;
  adjustments: number;
  // income − expenses + adjustments = lo que cambió la caja en el mes.
  result: number;
  // IGV contenido en los cobros del mes de cotizaciones con IGV (débito).
  igv_sales: number;
  // IGV de las compras con factura del mes (crédito fiscal).
  igv_purchases: number;
  // igv_sales − igv_purchases: positivo = a pagar; negativo = saldo a favor.
  igv_balance: number;
  igv_payable: number; // max(igv_balance, 0)
  // Lo que queda después de pagar el IGV: result − igv_payable.
  net_after_igv: number;
}

interface BucketRow {
  bucket: string;
  amount: unknown;
}

interface PurchaseBucketRow extends BucketRow {
  company_id: number;
}

const MONTH_FORMAT = "%Y-%m";

// IGV contenido en un monto que ya lo incluye: 118 con 18% -> 18.
export const igvInsideAmount = (amount: number, rate: number): number => (rate > 0 ? (amount * rate) / (1 + rate) : 0);

// Decimales con que se redondea el IGV estimado: los de la empresa del filtro;
// sin empresa (Super Administrador mirando todas), 4.
export const igvScaleOf = async (scope: StatisticsScope): Promise<MoneyScale> =>
  scope.companyId ? getCompanyMoneyScale(scope.companyId) : MAX_MONEY_SCALE;

// Fragmentos fijos del cálculo del IGV (texto del código, nunca valores del
// usuario). Los usan el resumen del mes y el detalle "¿cómo se calculó?"
// (igv_breakdown.service.ts), para que los dos números nunca se separen.
// Cuentas de OTRA empresa (pedido del usuario, 30-nov; general_variable.is_third_party):
// Grulla Azul cobró un tiempo en la cuenta de BEQ; eso lo facturó BEQ y ese IGV
// lo pagó BEQ. Lo que entra o sale por una cuenta así no es IGV de esta empresa.
// Pago o gasto por una cuenta PROPIA (o en efectivo, sin cuenta).
export const ownAccountSql = (accountColumn: string) => `NOT EXISTS (SELECT 1 FROM general_variable tpa
           WHERE tpa.id = ${accountColumn} AND tpa.is_third_party = true)`;
// Cotización cobrada SOLO en cuentas de otra empresa (la facturó esa empresa):
// tiene algún pago vivo en una cuenta de otra empresa y ninguno en una propia.
// Sin pagos, o con pagos mixtos, sus compras siguen contando.
export const QUOTATION_ONLY_THIRD_PARTY_SQL = `(EXISTS (SELECT 1 FROM quotation_payment tqp
           INNER JOIN general_variable tga ON tga.id = tqp.payment_account_id
           WHERE tqp.quotation_id = q.id AND tqp.is_deleted = false AND tga.is_third_party = true)
         AND NOT EXISTS (SELECT 1 FROM quotation_payment oqp
           LEFT JOIN general_variable oga ON oga.id = oqp.payment_account_id
           WHERE oqp.quotation_id = q.id AND oqp.is_deleted = false AND COALESCE(oga.is_third_party, false) = false))`;

// Débito: cada pago lleva la misma proporción de IGV que su cotización.
export const IGV_SALES_FROM_SQL = "quotation_payment qp INNER JOIN quotation q ON q.id = qp.quotation_id";
// Todos los cobros con IGV del mes, sin mirar la cuenta (base de los dos de abajo).
export const IGV_SALES_BASE_WHERE_SQL = `qp.is_deleted = false AND q.includes_igv = true AND q.total > 0
         AND ${MONEY_SCOPE_SQL} AND qp.paid_at BETWEEN :from AND :to`;
// Los que cuentan: cobrados en una cuenta propia.
export const IGV_SALES_WHERE_SQL = `${IGV_SALES_BASE_WHERE_SQL} AND ${ownAccountSql("qp.payment_account_id")}`;
// Los que NO cuentan: cobrados en una cuenta de otra empresa (solo para mostrarlos aparte).
export const IGV_SALES_THIRD_PARTY_WHERE_SQL = `${IGV_SALES_BASE_WHERE_SQL} AND NOT ${ownAccountSql("qp.payment_account_id")}`;
export const IGV_SALES_AMOUNT_SQL = "qp.amount * (q.total - q.subtotal) / q.total";
// Crédito: compras con factura (una factura puede cubrir varias), su gasto
// vivo por fecha de compra; el monto pagado ya incluye el IGV.
export const IGV_PURCHASES_FROM_SQL = `invoice_purchase ip
       INNER JOIN purchase_order_item_purchase pop ON pop.id = ip.purchase_id
       INNER JOIN quotation_expense qe ON qe.id = pop.quotation_expense_id
       INNER JOIN quotation q ON q.id = qe.quotation_id`;
const IGV_PURCHASES_BASE_WHERE_SQL = `${EXPENSE_ACTIVE_SQL} AND ${MONEY_SCOPE_SQL} AND qe.spent_at BETWEEN :from AND :to`;
// Una compra NO es crédito de esta empresa si su cotización se cobró solo en
// cuentas de otra empresa, o si se pagó desde una cuenta de otra empresa.
const PURCHASE_THIRD_PARTY_SQL = `(${QUOTATION_ONLY_THIRD_PARTY_SQL} OR NOT ${ownAccountSql("qe.payment_account_id")})`;
export const IGV_PURCHASES_WHERE_SQL = `${IGV_PURCHASES_BASE_WHERE_SQL} AND NOT ${PURCHASE_THIRD_PARTY_SQL}`;
export const IGV_PURCHASES_THIRD_PARTY_WHERE_SQL = `${IGV_PURCHASES_BASE_WHERE_SQL} AND ${PURCHASE_THIRD_PARTY_SQL}`;
// Crédito también de los gastos generales con factura (30-nov): deudas
// manuales a trabajadores y egresos manuales de Caja, solo si su factura está
// marcada "cuenta para el IGV" y el gasto sigue vigente. Por fecha del gasto y
// con su monto (que ya incluye el IGV), igual que una compra. Una fila por
// gasto: se usa como subconsulta `(...) ge`.
const generalExpenseScopeSql = (alias: string) => `(:companyId IS NULL OR ${alias}.company_id = :companyId)
         AND ${excludePracticeCompaniesSql(`${alias}.company_id`)}
         AND (:businessUnitId IS NULL OR ${alias}.business_unit_id = :businessUnitId)`;
// `third_party` = 1 si el gasto salió de una cuenta de otra empresa (solo un
// egreso de Caja puede: una deuda a un trabajador no tiene cuenta): ese no cuenta.
export const IGV_GENERAL_EXPENSES_SQL = `SELECT ie.invoice_id, ged.company_id, ged.incurred_at AS spent_at, ged.amount, ged.description,
              'employee_debt' AS source, 0 AS third_party
       FROM invoice_expense ie
       INNER JOIN invoice gi ON gi.id = ie.invoice_id AND gi.counts_for_igv = true
       INNER JOIN employee_debt ged ON ged.id = ie.employee_debt_id
       WHERE ged.status <> 'cancelled' AND ${generalExpenseScopeSql("ged")} AND ged.incurred_at BETWEEN :from AND :to
       UNION ALL
       SELECT ie.invoice_id, gcm.company_id, gcm.occurred_at AS spent_at, gcm.amount, gcm.description,
              'cash_movement' AS source, IF(${ownAccountSql("gcm.payment_account_id")}, 0, 1) AS third_party
       FROM invoice_expense ie
       INNER JOIN invoice gi ON gi.id = ie.invoice_id AND gi.counts_for_igv = true
       INNER JOIN cash_movement gcm ON gcm.id = ie.cash_movement_id
       WHERE gcm.is_deleted = false AND gcm.direction = 'expense' AND ${generalExpenseScopeSql("gcm")}
         AND gcm.occurred_at BETWEEN :from AND :to`;

/**
 * Resultado e IGV de varios meses de una vez (Caja pide uno; Cierres, una
 * página). Todo agrupado por mes en SQL: nunca una consulta por mes.
 *
 * IGV estimado con criterio de caja: el IGV de lo COBRADO en el mes (cada pago
 * lleva la misma proporción de IGV que su cotización) menos el IGV de las
 * compras registradas "con factura" en el mes (el monto pagado ya incluye el
 * IGV, con la tasa vigente de la empresa). El monto oficial lo determina el
 * contador con los comprobantes; esto es para saber cuánto apartar.
 * No cuenta lo que pasó por cuentas de otra empresa (ver ownAccountSql).
 */
export async function getPeriodFinances(scope: StatisticsScope, periods: string[]): Promise<Map<string, PeriodFinance>> {
  if (periods.length === 0) return new Map();
  const sorted = [...periods].sort();
  const from = periodBounds(sorted[0] as string).start;
  const to = periodBounds(sorted[sorted.length - 1] as string).end;
  const replacements = { companyId: scope.companyId, businessUnitId: scope.businessUnitId, from, to, fmt: MONTH_FORMAT };

  const [trend, igvSalesRows, orderPurchaseRows, generalExpenseRows] = await Promise.all([
    getTrendService(scope, { date_from: from, date_to: to, previous_from: from, previous_to: to, granularity: "month" }),
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(qp.paid_at, :fmt) AS bucket,
              COALESCE(SUM(${IGV_SALES_AMOUNT_SQL}), 0) AS amount
       FROM ${IGV_SALES_FROM_SQL}
       WHERE ${IGV_SALES_WHERE_SQL}
       GROUP BY bucket`,
      replacements
    ),
    // Compras con factura (módulo invoice; una factura puede cubrir varias):
    // su gasto vivo, por fecha de compra.
    selectRows<PurchaseBucketRow>(
      `SELECT DATE_FORMAT(qe.spent_at, :fmt) AS bucket, q.company_id, COALESCE(SUM(qe.amount), 0) AS amount
       FROM ${IGV_PURCHASES_FROM_SQL}
       WHERE ${IGV_PURCHASES_WHERE_SQL}
       GROUP BY bucket, q.company_id`,
      replacements
    ),
    // Gastos generales con factura que cuenta para el IGV (30-nov).
    selectRows<PurchaseBucketRow>(
      `SELECT DATE_FORMAT(ge.spent_at, :fmt) AS bucket, ge.company_id, COALESCE(SUM(ge.amount), 0) AS amount
       FROM (${IGV_GENERAL_EXPENSES_SQL}) ge
       WHERE ge.third_party = 0
       GROUP BY bucket, ge.company_id`,
      replacements
    ),
  ]);
  const purchaseRows = [...orderPurchaseRows, ...generalExpenseRows];

  // Tasa de IGV de cada empresa involucrada (una sola salvo el Super
  // Administrador mirando todas).
  const companyIds = [...new Set(purchaseRows.map((row) => Number(row.company_id)))];
  const rates = new Map(await Promise.all(companyIds.map(async (id) => [id, await getIgvRate(id)] as const)));

  // El IGV (una división) se redondea a los decimales de la empresa (02-dic,
  // "Montos con 4 decimales"); el Super Administrador mirando todas, a 4.
  const scale = await igvScaleOf(scope);
  const igvSales = new Map(igvSalesRows.map((row) => [row.bucket, roundMoney(Number(row.amount ?? 0), scale)]));
  const igvPurchases = new Map<string, number>();
  for (const row of purchaseRows) {
    const igv = igvInsideAmount(toMoney(row.amount), rates.get(Number(row.company_id)) ?? 0);
    igvPurchases.set(row.bucket, (igvPurchases.get(row.bucket) ?? 0) + igv);
  }
  const trendByMonth = new Map(trend.map((point) => [point.bucket, point]));

  return new Map(
    periods.map((period) => {
      const point = trendByMonth.get(period);
      const income = point?.income ?? 0;
      const expenses = point?.expenses ?? 0;
      const adjustments = point?.adjustments ?? 0;
      const result = toMoney(income - expenses + adjustments);
      const sales = roundMoney(igvSales.get(period) ?? 0, scale);
      const purchases = roundMoney(igvPurchases.get(period) ?? 0, scale);
      const balance = roundMoney(sales - purchases, scale);
      const payable = Math.max(balance, 0);
      return [
        period,
        {
          period,
          income,
          expenses,
          quotation_expenses: point?.quotation_expenses ?? 0,
          other_expenses: point?.other_expenses ?? 0,
          won: point?.won ?? 0,
          adjustments,
          result,
          igv_sales: sales,
          igv_purchases: purchases,
          igv_balance: balance,
          igv_payable: payable,
          net_after_igv: toMoney(result - payable),
        },
      ];
    })
  );
}
