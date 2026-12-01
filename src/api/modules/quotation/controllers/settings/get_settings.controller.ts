import { Request, Response } from "express";
import { IToken } from "../../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../../core/utils/asyncHandler";
import { ok } from "../../../../../core/utils/response";
import { getQuotationSettingsService } from "../../services/settings/get_settings.service";
import { resolveSettingsCompanyId } from "../../services/settings/settings_company";

// GET /quotation/settings?companyId= (companyId solo lo usa el Super Administrador)
export const getQuotationSettingsController = asyncHandler(async (req: Request, res: Response) => {
  const companyId = await resolveSettingsCompanyId(req.user as IToken, req.query.companyId);
  const settings = await getQuotationSettingsService(companyId);
  ok(res, 200, settings, "Configuración de cotizaciones obtenida correctamente");
});
