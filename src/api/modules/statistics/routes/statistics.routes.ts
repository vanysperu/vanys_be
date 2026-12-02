import { Router } from "express";
import { verifyAccess } from "../../../../middlewares/user-access";
import { allValidator } from "../../../../middlewares/error-validator";
import { growthValidator, overviewValidator } from "../validators/statistics.validator";
import { statisticsOverviewController } from "../controllers/overview.controller";
import { statisticsGrowthController } from "../controllers/growth.controller";

export const router: Router = Router();

router.get("/overview", verifyAccess, overviewValidator, allValidator, statisticsOverviewController);
// Crecimiento mes a mes (02-dic).
router.get("/growth", verifyAccess, growthValidator, allValidator, statisticsGrowthController);
