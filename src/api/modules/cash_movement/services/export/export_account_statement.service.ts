import { QueryTypes } from "sequelize";
import { DataBase } from "../../../../../database";
import { AppError } from "../../../../../core/errors/AppError";
import { assertExportSize, EXPORT_MAX_ROWS } from "../../../../../core/excel/excel_export";
import { ExcelSheet } from "../../../../../core/excel/excel_export.types";
import { excelDate, quotationCodeOf, excelMoneyDecimalsFor } from "../../../../../core/excel/excel_format";
import { addDaysToDateOnly } from "../../../../../utils/dateUtils";
import { fromMoneyUnits, toMoneyUnits } from "../../../../../core/utils/money";
import { flowNetCents, loadDeclaredOpenings, loadFlowsByAccount } from "../../../cash_closing/services/shared/balances.service";
import { loadPeriodMap } from "../../../cash_closing/services/shared/period_state.service";
import { CASH_ACCOUNT_KEY, CASH_ACCOUNT_NAME } from "../../../cash_closing/types/cash_closing.types";
import { CashMovementListItem, getCashMovementsList } from "../find/cash_movement.service";
import { SOURCE_LABEL } from "./export_cash_movements.service";

export interface AccountStatementFilter {
  companyId: number;
  // Cuenta de pago (banco, Yape, Plin) o "cash" = Efectivo.
  paymentAccountId: number | "cash";
  dateFrom: string;
  dateTo: string;
}

export interface AccountStatement {
  accountName: string;
  sheets: ExcelSheet[];
}

// Efecto de una fila en el saldo de su cuenta: mismo criterio que el resumen de
// Caja (buildSummary). Una fila pagada por un trabajador no mueve la caja.
const effectCents = (row: CashMovementListItem): number => {
  if (!row.moves_cash) return 0;
  const cents = toMoneyUnits(row.amount);
  return row.direction === "income" ? cents : -cents;
};

// La cuenta tiene que ser de la empresa (nunca se confía en el id del query).
const accountNameOf = async (companyId: number, paymentAccountId: number | "cash"): Promise<string> => {
  if (paymentAccountId === "cash") return CASH_ACCOUNT_NAME;
  const [row] = await DataBase.instance.sequelize.query<{ name: string | null }>(
    "SELECT name FROM general_variable WHERE id = :id AND company_id = :companyId AND category = 'payment_account' LIMIT 1",
    { type: QueryTypes.SELECT, replacements: { id: paymentAccountId, companyId } }
  );
  if (!row) throw new AppError(404, "La cuenta no existe", undefined, "ACCOUNT_NOT_FOUND");
  return row.name ?? "Cuenta";
};

/**
 * Saldo de la cuenta al empezar `dateFrom`. Se arma desde el saldo inicial que
 * se declaró en Caja (al día de inicio del libro) sumando, o restando si el
 * rango empieza antes, los movimientos entre ese día y `dateFrom`. Sin saldo
 * inicial configurado, parte de 0 y suma todo lo anterior.
 */
const openingCentsAt = async (
  companyId: number,
  accountKey: number,
  dateFrom: string
): Promise<{ cents: number; note: string | null }> => {
  const map = await loadPeriodMap(companyId);
  const dayBefore = addDaysToDateOnly(dateFrom, -1);
  if (!map.ledger) {
    const flows = await loadFlowsByAccount(companyId, { dateTo: dayBefore });
    return {
      cents: flowNetCents(flows.get(accountKey)),
      note: "La caja no tiene saldo inicial configurado: el saldo parte de 0 al inicio de los registros.",
    };
  }
  const declared = (await loadDeclaredOpenings(map.ledger.id)).get(accountKey)?.cents ?? 0;
  const start = map.ledger.startDate;
  if (dateFrom >= start) {
    const flows = await loadFlowsByAccount(companyId, { dateFrom: start, dateTo: dayBefore });
    return { cents: declared + flowNetCents(flows.get(accountKey)), note: null };
  }
  // El rango empieza antes del saldo inicial: se descuenta lo que pasó entre medio.
  const flows = await loadFlowsByAccount(companyId, { dateFrom, dateTo: addDaysToDateOnly(start, -1) });
  return { cents: declared - flowNetCents(flows.get(accountKey)), note: null };
};

// Texto de una fila: su descripción y, en transferencias, a/desde qué cuenta.
const describe = (row: CashMovementListItem): string => {
  const transferText = row.transfer
    ? row.direction === "income"
      ? `Transferencia desde ${row.transfer.from_account_name}`
      : `Transferencia a ${row.transfer.to_account_name}`
    : "";
  const notMoving = row.moves_cash ? "" : " (lo pagó un trabajador: no mueve la cuenta)";
  return [transferText, row.description ?? ""].filter(Boolean).join(" · ") + notMoving;
};

/**
 * Estado de cuenta de una cuenta (banco, Yape, Plin o Efectivo) en un rango de
 * fechas (pedido del usuario, 30-nov: "ver los movimientos de esa cuenta a la
 * hora que se necesite"). Saldo al inicio, cada movimiento con el saldo después
 * de él, y saldo final. De toda la empresa (el saldo de una cuenta no es de una
 * tienda), con los mismos números que Caja y los cierres.
 */
export async function exportAccountStatementService(filter: AccountStatementFilter): Promise<AccountStatement> {
  // Decimales del dinero de la empresa del reporte (02-dic, "Montos con 4 decimales").
  const moneyDecimals = await excelMoneyDecimalsFor(filter.companyId);
  if (filter.dateFrom > filter.dateTo) throw new AppError(400, "La fecha 'desde' no puede ser después de 'hasta'", undefined, "INVALID_RANGE");
  const accountName = await accountNameOf(filter.companyId, filter.paymentAccountId);
  const accountKey = filter.paymentAccountId === "cash" ? CASH_ACCOUNT_KEY : filter.paymentAccountId;

  const [opening, list] = await Promise.all([
    openingCentsAt(filter.companyId, accountKey, filter.dateFrom),
    getCashMovementsList({
      companyId: filter.companyId,
      paymentAccountId: filter.paymentAccountId,
      dateFrom: filter.dateFrom,
      dateTo: filter.dateTo,
      page: 1,
      limit: EXPORT_MAX_ROWS,
    }),
  ]);
  assertExportSize(list.meta.total);

  // El listado viene del más nuevo al más viejo: el estado de cuenta va en orden de fecha.
  const rows = [...list.data].reverse();
  let balanceCents = opening.cents;
  let inCents = 0;
  let outCents = 0;
  const movementRows = rows.map((row) => {
    const effect = effectCents(row);
    balanceCents += effect;
    if (effect > 0) inCents += effect;
    if (effect < 0) outCents -= effect;
    return [
      excelDate(row.occurred_at),
      describe(row),
      SOURCE_LABEL[row.source] ?? row.source,
      row.quotation_id ? quotationCodeOf(row.quotation_id) : "",
      row.operation_number ?? "",
      effect > 0 ? fromMoneyUnits(effect) : null,
      effect < 0 ? fromMoneyUnits(-effect) : null,
      fromMoneyUnits(balanceCents),
    ];
  });

  const period = `${excelDate(filter.dateFrom)} al ${excelDate(filter.dateTo)}`;
  return {
    accountName,
    sheets: [
      {
        name: "Estado de cuenta",
        moneyDecimals,
        columns: [
          { header: "Fecha", width: 12 },
          { header: "Descripción", width: 48 },
          { header: "Origen", width: 26 },
          { header: "Cotización", width: 12 },
          { header: "N° operación", width: 14 },
          { header: "Entrada", type: "money" },
          { header: "Salida", type: "money" },
          { header: "Saldo", type: "money" },
        ],
        rows: [[excelDate(filter.dateFrom), "Saldo inicial", "", "", "", null, null, fromMoneyUnits(opening.cents)], ...movementRows],
        footer: [["", "Totales del periodo y saldo final", "", "", "", fromMoneyUnits(inCents), fromMoneyUnits(outCents), fromMoneyUnits(balanceCents)]],
      },
      {
        name: "Resumen",
        moneyDecimals,
        columns: [
          { header: "Concepto", width: 44 },
          { header: "Monto", type: "money" },
        ],
        rows: [
          [`Cuenta: ${accountName}`, null],
          [`Periodo: ${period}`, null],
          ["Saldo inicial", fromMoneyUnits(opening.cents)],
          ["Entradas", fromMoneyUnits(inCents)],
          ["Salidas", fromMoneyUnits(outCents)],
          ["Saldo final", fromMoneyUnits(balanceCents)],
          [`Movimientos: ${rows.length}`, null],
          ...(opening.note ? [[opening.note, null]] : []),
        ],
      },
    ],
  };
}
