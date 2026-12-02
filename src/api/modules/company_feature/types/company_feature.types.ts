// Funcionalidades que se pueden contratar por empresa. Cada ítem del sprint que
// necesite una agrega su código acá (almacén, guías...).
// four_decimals (02-dic): todo el dinero de la empresa con 4 decimales.
export const FEATURE_CODES = ["supplier_stock", "inventory", "dispatch_guide", "four_decimals"] as const;
export type FeatureCode = (typeof FEATURE_CODES)[number];

export interface FeatureDefinition {
  code: FeatureCode;
  label: string;
  description: string;
}

export interface CompanyFeatureDto extends FeatureDefinition {
  enabled: boolean;
}
