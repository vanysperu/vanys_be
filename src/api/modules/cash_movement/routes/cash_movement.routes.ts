import { Router } from "express";
import { verifyAccess } from "../../../../middlewares/user-access";
import { allValidator } from "../../../../middlewares/error-validator";
import { paginationValidator } from "../../../validators/pagination.validator";
import {
  accountStatementValidator,
  createCashMovementValidator,
  disableCashMovementValidator,
  listCashMovementCorrectionsValidator,
  monthSummaryValidator,
  updateCashMovementValidator,
} from "../validators/cash_movement.validator";
import {
  createCashMovementController,
  disableCashMovementController,
  listCashMovementCorrectionsController,
  listCashMovementsController,
  updateCashMovementController,
} from "../controllers/cash_movement.controller";
import { monthSummaryController } from "../controllers/month_summary.controller";
import { igvBreakdownController } from "../controllers/igv_breakdown.controller";
import { exportCashMovementsController } from "../controllers/export.controller";
import { exportIgvBreakdownController } from "../controllers/export_igv_breakdown.controller";
import { exportAccountStatementController } from "../controllers/export_account_statement.controller";

export const router: Router = Router();

router.get("/list", verifyAccess, paginationValidator, allValidator, listCashMovementsController);
// Resultado del mes, IGV estimado y neto después del IGV.
router.get("/month-summary", verifyAccess, monthSummaryValidator, allValidator, monthSummaryController);
// Detalle del IGV del mes: qué cobros y qué compras lo forman (21-nov).
router.get("/igv-breakdown", verifyAccess, monthSummaryValidator, allValidator, igvBreakdownController);
router.get("/igv-breakdown/export", verifyAccess, monthSummaryValidator, allValidator, exportIgvBreakdownController);
// Caja en Excel con los mismos filtros del listado (21-nov).
router.get("/export", verifyAccess, allValidator, exportCashMovementsController);
// Estado de cuenta de una cuenta en un rango de fechas, en Excel (30-nov).
router.get("/account-statement/export", verifyAccess, accountStatementValidator, allValidator, exportAccountStatementController);
router.post("/create", verifyAccess, createCashMovementValidator, allValidator, createCashMovementController);
router.put("/disable/:id", verifyAccess, disableCashMovementValidator, allValidator, disableCashMovementController);
// Corrección de un movimiento manual + su historial inmutable.
router.put("/update/:id", verifyAccess, updateCashMovementValidator, allValidator, updateCashMovementController);
// Historial de CUALQUIER fila de Caja (?source=): ver controller.
router.get(
  "/:sourceId/corrections",
  verifyAccess,
  listCashMovementCorrectionsValidator,
  allValidator,
  listCashMovementCorrectionsController
);
