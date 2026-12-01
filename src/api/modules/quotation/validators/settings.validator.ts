import { body, query } from "express-validator";
import { MAX_VALIDITY_DAYS, MIN_VALIDITY_DAYS } from "../services/shared/quotation_validity";

// La empresa que pide el Super Administrador (los demás usan siempre la suya).
const companyIdRule = (location: typeof body | typeof query, field: string) =>
  location(field).optional({ values: "falsy" }).isInt({ gt: 0 }).withMessage("La empresa no es válida").toInt();

// GET /quotation/settings
export const getQuotationSettingsValidator = [companyIdRule(query, "companyId")];

// PUT /quotation/settings
export const updateQuotationSettingsValidator = [
  companyIdRule(body, "company_id"),
  body("validity_days")
    .exists({ values: "null" })
    .withMessage("Indica los días de vigencia")
    .bail()
    .isInt({ min: MIN_VALIDITY_DAYS, max: MAX_VALIDITY_DAYS })
    .withMessage(`Los días de vigencia deben ser un número entero entre ${MIN_VALIDITY_DAYS} y ${MAX_VALIDITY_DAYS}`)
    .toInt(),
  body("expiry_alert_enabled")
    .exists({ values: "null" })
    .withMessage("Indica si se avisa el último día")
    .bail()
    .isBoolean({ strict: true })
    .withMessage("El aviso debe ser verdadero o falso")
    .toBoolean(),
];
