import { body, ValidationChain } from "express-validator";

import { normalizePeruvianPhone, PERU_PHONE_MESSAGE, PERU_PHONE_REGEX } from "../utils/peruPhone";

// Celular opcional de una persona (cliente, usuario, proveedor, préstamo): se
// limpia lo que venga pegado ("+51 987 654 321", "987-654-321") y se exige
// exactamente 9 dígitos. Vacío o null = sin celular. Espejo del frontend
// (lib/inputRestrictions.ts: peruPhoneFilter / PERU_PHONE_REGEX).
export const optionalPeruPhoneRule = (field: string): ValidationChain =>
  body(field)
    .optional({ values: "falsy" })
    .customSanitizer(normalizePeruvianPhone)
    .matches(PERU_PHONE_REGEX)
    .withMessage(PERU_PHONE_MESSAGE);
