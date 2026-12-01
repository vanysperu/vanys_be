import { DataBase } from "../../../../database";
import { AppError } from "../../../../core/errors/AppError";
import { nowUtc } from "../../../../utils/dateUtils";
import { logQuotationEvent } from "../../quotation/services/timeline/quotation_event.service";
import { InvoiceActor } from "../types/invoice.types";
import { loadInvoiceForActor } from "./shared/invoice_scope";
import { LockedPurchase, lockPurchasesForActor } from "./shared/purchase_scope";
import { isGeneralExpenseInvoice } from "./shared/register_invoice";

/**
 * "No se consiguió la factura" de una factura de compra que quedó con "Falta
 * subir" (pedido del usuario, 29-nov). Una factura registrada cuenta en el IGV
 * de compras aunque no tenga archivo; si nunca se consiguió, no debe contar.
 * Sus compras pasan a "No lleva factura" y la factura se borra (no hay
 * documento real). Con archivo no se permite: el documento existe.
 * Todo en una transacción; queda una línea por cotización en su historial.
 */
export async function markInvoiceNotObtainedService(invoiceId: number, actor: InvoiceActor): Promise<{ purchases: number }> {
  return DataBase.instance.sequelize.transaction(async (transaction) => {
    const invoice = await loadInvoiceForActor(invoiceId, actor, transaction);
    if (invoice.type !== "purchase") {
      throw new AppError(409, "Solo se puede con una factura de compra", undefined, "NOT_PURCHASE_INVOICE");
    }
    if (invoice.file_name !== null) {
      throw new AppError(409, "Esta factura ya tiene su archivo: el documento existe", undefined, "INVOICE_HAS_FILE");
    }
    // Factura de un gasto general (30-nov): se borra y el gasto queda sin
    // factura (el vínculo se va solo por ON DELETE CASCADE). No hay cotización
    // en cuyo historial anotarlo.
    if (isGeneralExpenseInvoice(invoice)) {
      await invoice.destroy({ transaction });
      return { purchases: 0 };
    }

    const links = await DataBase.instance.invoice_purchase.findAll({ where: { invoice_id: invoiceId }, transaction });
    const purchaseIds = links.map((link) => Number(link.purchase_id));
    const purchases = purchaseIds.length > 0 ? await lockPurchasesForActor(purchaseIds, actor, transaction) : [];
    const live = purchases.filter((purchase) => !purchase.is_deleted);

    await DataBase.instance.invoice_purchase.destroy({ where: { invoice_id: invoiceId }, transaction });
    if (live.length > 0) {
      await DataBase.instance.purchase_order_item_purchase.update(
        { invoice_status: "not_required", updated_by: actor.userId, updated_at: nowUtc() },
        { where: { id: live.map((purchase) => purchase.id) }, transaction }
      );
    }

    // Una línea por cotización (una factura puede cubrir compras de varias).
    const label = invoice.series_number ? `la factura ${invoice.series_number}` : `la factura #${invoice.id}`;
    const byQuotation = new Map<number, LockedPurchase[]>();
    live.forEach((purchase) => byQuotation.set(purchase.quotation_id, [...(byQuotation.get(purchase.quotation_id) ?? []), purchase]));
    for (const [quotationId, quotationPurchases] of byQuotation) {
      await logQuotationEvent({
        quotationId,
        action: "purchase_invoice_not_obtained",
        description: `No se consiguió ${label}: ${quotationPurchases.map((purchase) => `${purchase.product_name} × ${purchase.quantity}`).join(", ")}`,
        actorId: actor.userId,
        transaction,
      });
    }

    await invoice.destroy({ transaction });
    return { purchases: live.length };
  });
}
