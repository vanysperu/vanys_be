import { Request, Response } from "express";
import { IToken } from "../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../core/utils/asyncHandler";
import { ok } from "../../../../core/utils/response";
import { resolveBusinessUnitFilter } from "../../../../core/rbac/businessUnitScope";
import { periodOf, shiftPeriod, todayInBusinessTz } from "../../../../utils/dateUtils";
import { getGrowthService } from "../services/find/growth.service";

// Por defecto: los últimos 12 meses, con el mes actual (hora de Lima).
const DEFAULT_MONTHS = 12;

const optionalId = (value: unknown): number | null => (Number(value) > 0 ? Number(value) : null);

// GET /statistics/growth?from=YYYY-MM&to=YYYY-MM&businessUnitId&companyId
// (02-dic). Empresa y tienda salen de la sesión, igual que el tablero.
export const statisticsGrowthController = asyncHandler(async (req: Request, res: Response) => {
  const user = req.user as IToken;
  const to = (req.query.to as string) || periodOf(todayInBusinessTz());
  const from = (req.query.from as string) || shiftPeriod(to, -(DEFAULT_MONTHS - 1));

  const growth = await getGrowthService(
    {
      companyId: user.isSystem ? optionalId(req.query.companyId) : user.companyId,
      businessUnitId: resolveBusinessUnitFilter(user) ?? optionalId(req.query.businessUnitId),
    },
    from,
    to
  );
  ok(res, 200, growth, "Crecimiento obtenido correctamente");
});
