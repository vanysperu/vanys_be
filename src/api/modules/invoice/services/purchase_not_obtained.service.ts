import { DataBase } from "../../../../database";
import { AppError } from "../../../../core/errors/AppError";
import { nowUtc } from "../../../../utils/dateUtils";
import { logQuotationEvent } from "../../quotation/services/timeline/quotation_event.service";
import { InvoiceActor } from "../types/invoice.types";
import { lockPurchasesForActor } from "./shared/purchase_scope";

/**
 * "No se consiguió la factura" de una compra de la bandeja "Compras sin
 * factura" (pedido del usuario, 29-nov: "un botón que diga no se consiguió la
 * factura y no lo tome en cuenta"). La compra pasa a "No lleva factura": sale
 * de la bandeja y nunca suma al IGV de compras. Queda en el historial de la
 * cotización. Si después aparece la factura, se registra igual desde la bandeja
 * con "Ver también las que no llevan factura".
 */
export async function markPurchaseInvoiceNotObtainedService(purchaseId: number, actor: InvoiceActor): Promise<{ purchase_id: number }> {
  return DataBase.instance.sequelize.transaction(async (transaction) => {
    const [purchase] = await lockPurchasesForActor([purchaseId], actor, transaction);
    if (!purchase || purchase.is_deleted) throw new AppError(404, "La compra no existe", undefined, "PURCHASE_NOT_FOUND");
    if (purchase.invoice_status !== "pending" || purchase.linked_invoice_id !== null) {
      throw new AppError(409, "Esta compra no está esperando su factura", undefined, "PURCHASE_NOT_PENDING");
    }

    await DataBase.instance.purchase_order_item_purchase.update(
      { invoice_status: "not_required", updated_by: actor.userId, updated_at: nowUtc() },
      { where: { id: purchaseId }, transaction }
    );
    await logQuotationEvent({
      quotationId: purchase.quotation_id,
      action: "purchase_invoice_not_obtained",
      description: `No se consiguió la factura de la compra: ${purchase.product_name} × ${purchase.quantity}`,
      actorId: actor.userId,
      transaction,
    });
    return { purchase_id: purchaseId };
  });
}
