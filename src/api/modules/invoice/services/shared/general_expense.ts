import { Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import { AppError } from "../../../../../core/errors/AppError";
import { isOutOfWriteScope, WriteScope } from "../../../../../core/rbac/writeScope";
import { filterDebtsInWriteScope } from "../../../employee_debt/services/shared/debt_scope.service";
import { GeneralExpenseSource, InvoiceActor } from "../../types/invoice.types";

// Gasto general (pedido del usuario, 30-nov): lo que la empresa gastó fuera de
// una cotización y que puede llevar factura de compra.
//   - employee_debt: deuda MANUAL a un trabajador (pagó con su plata, p. ej. una
//     cena con inversionistas). Las deudas de una compra o de un gasto de
//     cotización llevan su factura por la compra, no acá.
//   - cash_movement: EGRESO manual de Caja.
export interface LockedGeneralExpense {
  source: GeneralExpenseSource;
  id: number;
  companyId: number;
  businessUnitId: number | null;
  description: string;
}

const notFound = () => new AppError(404, "El gasto no existe", undefined, "EXPENSE_NOT_FOUND");

// Alcance de escritura del actor (mismo criterio que Caja y Deudas: un usuario
// atado a una tienda solo toca lo de su tienda).
const writeScopeOf = (actor: InvoiceActor): WriteScope => ({
  companyId: actor.isSystem ? null : actor.companyId,
  businessUnitId: actor.writeBusinessUnitId,
});

const lockManualDebt = async (id: number, actor: InvoiceActor, transaction: Transaction): Promise<LockedGeneralExpense> => {
  const debt = await DataBase.instance.employee_debt.findOne({ where: { id }, transaction, lock: transaction.LOCK.UPDATE });
  if (!debt) throw notFound();
  const inScope = await filterDebtsInWriteScope([{ id: Number(debt.id), company_id: Number(debt.company_id) }], writeScopeOf(actor), transaction);
  if (inScope.length === 0) throw notFound();
  if (debt.origin !== "manual") {
    throw new AppError(
      409,
      "Esta deuda viene de una compra o de un gasto de cotización: su factura se registra por la compra",
      undefined,
      "EXPENSE_NOT_GENERAL"
    );
  }
  if (debt.status === "cancelled") throw new AppError(409, "La deuda está anulada", undefined, "EXPENSE_CANCELLED");
  return {
    source: "employee_debt",
    id: Number(debt.id),
    companyId: Number(debt.company_id),
    businessUnitId: debt.business_unit_id === null ? null : Number(debt.business_unit_id),
    description: debt.description?.trim() || "Gasto pagado por un trabajador",
  };
};

const lockCashExpense = async (id: number, actor: InvoiceActor, transaction: Transaction): Promise<LockedGeneralExpense> => {
  const movement = await DataBase.instance.cash_movement.findOne({ where: { id }, transaction, lock: transaction.LOCK.UPDATE });
  if (!movement) throw notFound();
  const record = {
    company_id: Number(movement.company_id),
    business_unit_id: movement.business_unit_id === null ? null : Number(movement.business_unit_id),
  };
  if (isOutOfWriteScope(record, writeScopeOf(actor))) throw notFound();
  if (movement.direction !== "expense") {
    throw new AppError(409, "Solo un egreso lleva factura de compra", undefined, "EXPENSE_NOT_GENERAL");
  }
  if (movement.is_deleted) throw new AppError(409, "El movimiento está anulado", undefined, "EXPENSE_CANCELLED");
  return {
    source: "cash_movement",
    id: Number(movement.id),
    companyId: record.company_id,
    businessUnitId: record.business_unit_id,
    description: movement.description?.trim() || "Egreso de Caja",
  };
};

/**
 * Bloquea el gasto (fila FOR UPDATE: dos registros simultáneos de su factura
 * se ordenan) y valida que el usuario pueda tocarlo y que sea un gasto general
 * vigente. Fuera de su alcance responde como si no existiera (404).
 */
export const lockGeneralExpenseForActor = (
  source: GeneralExpenseSource,
  id: number,
  actor: InvoiceActor,
  transaction: Transaction
): Promise<LockedGeneralExpense> =>
  source === "employee_debt" ? lockManualDebt(id, actor, transaction) : lockCashExpense(id, actor, transaction);

export const generalExpenseColumn = (source: GeneralExpenseSource) =>
  source === "employee_debt" ? ("employee_debt_id" as const) : ("cash_movement_id" as const);

/**
 * Al anular un gasto general (deuda manual o egreso de Caja), su factura SIN
 * archivo se borra: no hay documento y no debe seguir en "Faltan subir". Con
 * archivo se conserva (el documento existe), pero deja de contar para el IGV
 * porque el gasto ya no está vigente. Va en la transacción de la anulación.
 */
export async function releaseGeneralExpenseInvoice(
  source: GeneralExpenseSource,
  expenseId: number,
  transaction: Transaction
): Promise<void> {
  const link = await DataBase.instance.invoice_expense.findOne({
    where: { [generalExpenseColumn(source)]: expenseId },
    transaction,
  });
  if (!link) return;
  const invoice = await DataBase.instance.invoice.findOne({
    where: { id: link.invoice_id },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!invoice || invoice.file_name !== null) return;
  // El vínculo se borra solo (ON DELETE CASCADE).
  await invoice.destroy({ transaction });
}
