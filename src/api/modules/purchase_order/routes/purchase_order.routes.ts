import { Router } from "express";
import { verifyAccess } from "../../../../middlewares/user-access";
import { allValidator } from "../../../../middlewares/error-validator";
import { paginationValidator } from "../../../validators/pagination.validator";
import {
  correctPurchaseValidator,
  createPurchaseOrderItemPurchaseValidator,
  createPurchaseOrderValidator,
  purchaseCorrectionsValidator,
  purchaseIdValidator,
  annulPurchaseValidator,
  purchaseOrderIdValidator,
  supplierOptionsValidator,
  updatePurchaseOrderItemStatusValidator,
  warehouseOptionsValidator,
} from "../validators/purchase_order.validator";
import {
  annulPurchaseController,
  correctPurchaseController,
  findPurchaseController,
  listPurchaseCorrectionsController,
  createPurchaseOrderController,
  createPurchaseOrderItemPurchaseController,
  getPurchaseWarehouseOptionsController,
  getPurchaseOrderController,
  listPurchaseOrdersController,
  updatePurchaseOrderItemStatusController,
} from "../controllers/purchase_order.controller";
import { exportPurchaseOrdersController } from "../controllers/export.controller";
import { purchaseOrderPdfController } from "../controllers/pdf.controller";
import { getPurchaseSupplierOptionsController } from "../controllers/supplier_options.controller";

export const router: Router = Router();

router.get("/list", verifyAccess, paginationValidator, allValidator, listPurchaseOrdersController);
// Órdenes de compra en Excel con los mismos filtros del listado (21-nov).
router.get("/export", verifyAccess, allValidator, exportPurchaseOrdersController);
// Compras: corregir / anular / historial. Rutas que empiezan con "purchase",
// así no las tapa ninguna "/:param/...".
router.get("/purchase/find/:id", verifyAccess, purchaseIdValidator, allValidator, findPurchaseController);
router.put("/purchase/update/:id", verifyAccess, correctPurchaseValidator, allValidator, correctPurchaseController);
router.put("/purchase/disable/:id", verifyAccess, annulPurchaseValidator, allValidator, annulPurchaseController);
router.get(
  "/purchase/:id/corrections",
  verifyAccess,
  purchaseCorrectionsValidator,
  allValidator,
  listPurchaseCorrectionsController
);
router.get("/find/:id", verifyAccess, purchaseOrderIdValidator, allValidator, getPurchaseOrderController);
// PDF de la orden: qué comprar, con foto del producto (21-nov).
router.get("/:id/pdf", verifyAccess, purchaseOrderIdValidator, allValidator, purchaseOrderPdfController);
router.post("/create", verifyAccess, createPurchaseOrderValidator, allValidator, createPurchaseOrderController);
router.put(
  "/item/:itemId/status",
  verifyAccess,
  updatePurchaseOrderItemStatusValidator,
  allValidator,
  updatePurchaseOrderItemStatusController
);
// Almacenes a los que puede ingresar la compra ("Ingresar al almacén").
router.get("/item/:itemId/warehouse-options", verifyAccess, warehouseOptionsValidator, allValidator, getPurchaseWarehouseOptionsController);
// Proveedores para elegir a quién se le compró (02-dic).
router.get(
  "/item/:itemId/supplier-options",
  verifyAccess,
  supplierOptionsValidator,
  paginationValidator,
  allValidator,
  getPurchaseSupplierOptionsController
);
router.post(
  "/item/:itemId/purchases",
  verifyAccess,
  createPurchaseOrderItemPurchaseValidator,
  allValidator,
  createPurchaseOrderItemPurchaseController
);
