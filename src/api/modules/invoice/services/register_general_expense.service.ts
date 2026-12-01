import { DataBase } from "../../../../database";
import { AppError } from "../../../../core/errors/AppError";
import { nowUtc } from "../../../../utils/dateUtils";
import { GeneralExpenseInvoiceInput, InvoiceActor } from "../types/invoice.types";
import { generalExpenseColumn, lockGeneralExpenseForActor } from "./shared/general_expense";
import { assertNotDuplicateInvoice, resolveInvoiceDetails } from "./shared/invoice_details";
import { registerInvoice } from "./shared/register_invoice";

/**
 * Registra la factura de un gasto general (pedido del usuario, 30-nov): una
 * cena con inversionistas que pagó un trabajador (deuda manual) o un egreso
 * manual de Caja. Queda como factura de compra SIN cotización, en Facturas →
 * De compra, con "Falta subir" hasta que tenga su archivo.
 *
 * `countsForIgv` decide si su IGV se resta del IGV a pagar que estima Caja
 * (algunos gastos de representación no son crédito fiscal: lo define el
 * contador). Todo en una transacción: la factura y su vínculo al gasto.
 */
export async function registerGeneralExpenseInvoiceService(
  input: GeneralExpenseInvoiceInput,
  actor: InvoiceActor
): Promise<{ invoice_id: number }> {
  return DataBase.instance.sequelize.transaction(async (transaction) => {
    const expense = await lockGeneralExpenseForActor(input.source, input.sourceId, actor, transaction);
    const column = generalExpenseColumn(input.source);
    const existing = await DataBase.instance.invoice_expense.findOne({ where: { [column]: expense.id }, attributes: ["invoice_id"], transaction });
    if (existing) {
      throw new AppError(409, "Este gasto ya tiene su factura", { invoice_id: Number(existing.invoice_id) }, "EXPENSE_ALREADY_INVOICED");
    }

    const details = await resolveInvoiceDetails(input.details, expense.companyId, transaction);
    await assertNotDuplicateInvoice({
      companyId: expense.companyId,
      details,
      exceptInvoiceId: null,
      allowDuplicate: input.allowDuplicate,
      transaction,
    });
    const invoiceId = await registerInvoice({
      companyId: expense.companyId,
      businessUnitId: expense.businessUnitId,
      type: "purchase",
      quotationId: null,
      purchaseId: null,
      description: expense.description,
      details,
      countsForIgv: input.countsForIgv,
      actorId: actor.userId,
      transaction,
    });
    const now = nowUtc();
    await DataBase.instance.invoice_expense.create(
      {
        id: 0,
        invoice_id: invoiceId,
        company_id: expense.companyId,
        employee_debt_id: expense.source === "employee_debt" ? expense.id : null,
        cash_movement_id: expense.source === "cash_movement" ? expense.id : null,
        created_by: actor.userId,
        created_at: now,
        updated_by: actor.userId,
        updated_at: now,
      },
      { transaction }
    );
    return { invoice_id: invoiceId };
  });
}
