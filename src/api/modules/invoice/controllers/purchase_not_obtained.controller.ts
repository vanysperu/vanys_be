import { Request, Response } from "express";
import { IToken } from "../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../core/utils/asyncHandler";
import { ok } from "../../../../core/utils/response";
import { markPurchaseInvoiceNotObtainedService } from "../services/purchase_not_obtained.service";
import { invoiceActorOf } from "./actor";

// PUT /invoice/pending-purchases/:purchaseId/not-obtained
export const markPurchaseInvoiceNotObtainedController = asyncHandler(async (req: Request, res: Response) => {
  const result = await markPurchaseInvoiceNotObtainedService(Number(req.params.purchaseId), invoiceActorOf(req.user as IToken));
  ok(res, 200, result, "Listo: la compra quedó sin factura y ya no se toma en cuenta");
});
