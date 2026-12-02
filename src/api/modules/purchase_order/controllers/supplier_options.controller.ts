import { Request, Response } from "express";
import { IToken } from "../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../core/utils/asyncHandler";
import { ok } from "../../../../core/utils/response";
import { parsePaginationParams } from "../../../../core/validators/pagination.validator";
import { assertCanTouchPurchaseOrderItem } from "./purchase_order.controller";
import { getPurchaseSupplierOptionsService } from "../services/find/supplier_options.service";

// GET /purchase-order/item/:itemId/supplier-options?page&limit&search (02-dic):
// proveedores para elegir al registrar o corregir la compra de ese item. Mismo
// alcance que registrar la compra (assertCanTouchPurchaseOrderItem).
export const getPurchaseSupplierOptionsController = asyncHandler(async (req: Request, res: Response) => {
  const itemId = Number(req.params.itemId);
  await assertCanTouchPurchaseOrderItem(itemId, req.user as IToken);
  const { page, limit } = parsePaginationParams(req.query);
  const search = typeof req.query.search === "string" && req.query.search.trim() ? req.query.search.trim() : undefined;

  const result = await getPurchaseSupplierOptionsService({ itemId, page, limit, search });
  ok(res, 200, result, result.data.length === 0 ? "No hay proveedores para elegir" : "Proveedores obtenidos correctamente");
});
