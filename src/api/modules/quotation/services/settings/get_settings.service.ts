import { getQuotationSettings } from "../shared/quotation_validity";
import type { QuotationSettings } from "../../types/quotation_settings.types";

// GET /quotation/settings: días de vigencia que rigen para la empresa (los
// suyos o el estándar) y si el aviso "hoy es el último día" está prendido.
export const getQuotationSettingsService = (companyId: number): Promise<QuotationSettings> => getQuotationSettings(companyId);
