import { Request, Response } from "express";
import { IToken } from "../../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../../core/utils/asyncHandler";
import { ok } from "../../../../../core/utils/response";
import { updateQuotationSettingsService } from "../../services/settings/update_settings.service";
import { resolveSettingsCompanyId } from "../../services/settings/settings_company";

// PUT /quotation/settings { validity_days, expiry_alert_enabled, company_id? }
// company_id solo lo usa el Super Administrador (elige la empresa).
export const updateQuotationSettingsController = asyncHandler(async (req: Request, res: Response) => {
  const user = req.user as IToken;
  const companyId = await resolveSettingsCompanyId(user, req.body.company_id);
  const { validity_days, expiry_alert_enabled } = req.body as { validity_days: number; expiry_alert_enabled: boolean };

  const result = await updateQuotationSettingsService({
    companyId,
    validityDays: validity_days,
    expiryAlertEnabled: expiry_alert_enabled,
    actorId: user.userId,
  });
  ok(res, 200, result, "Configuración de cotizaciones guardada");
});
