import { Request, Response } from "express";
import { IToken } from "../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../core/utils/asyncHandler";
import { ok } from "../../../../core/utils/response";
import { markInvoiceNotObtainedService } from "../services/invoice_not_obtained.service";
import { invoiceActorOf } from "./actor";

// PUT /invoice/:id/not-obtained
export const markInvoiceNotObtainedController = asyncHandler(async (req: Request, res: Response) => {
  const result = await markInvoiceNotObtainedService(Number(req.params.id), invoiceActorOf(req.user as IToken));
  ok(res, 200, result, "Listo: la factura se quitó y sus compras ya no cuentan para el IGV");
});
