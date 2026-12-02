import { Transaction } from "sequelize";
import { AppError } from "../errors/AppError";
import { hasCompanyFeature } from "../../api/modules/company_feature/services/shared/feature_store";
import { DEFAULT_MONEY_SCALE, MAX_MONEY_SCALE, MoneyScale, hasAtMostDecimals } from "../../utils/numbers";

// Decimales del dinero de cada empresa (pedido del usuario, 02-dic): 2 siempre,
// 4 si el Super Administrador le prendió "Montos con 4 decimales" en Empresas →
// Funcionalidades. Lo consultan todos los services que guardan o calculan
// dinero, así que se guarda unos segundos en memoria (cambiar la funcionalidad
// limpia la empresa al instante, ver set_features.service.ts).
const FOUR_DECIMALS_FEATURE = "four_decimals";
const CACHE_TTL_MS = 30_000;

const cache = new Map<number, { scale: MoneyScale; expiresAt: number }>();

export const getCompanyMoneyScale = async (
  companyId: number | string | null | undefined,
  transaction?: Transaction
): Promise<MoneyScale> => {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) return DEFAULT_MONEY_SCALE;

  const cached = cache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.scale;

  const scale: MoneyScale = (await hasCompanyFeature(id, FOUR_DECIMALS_FEATURE, transaction)) ? MAX_MONEY_SCALE : DEFAULT_MONEY_SCALE;
  cache.set(id, { scale, expiresAt: Date.now() + CACHE_TTL_MS });
  return scale;
};

export const forgetCompanyMoneyScale = (companyId: number): void => {
  cache.delete(companyId);
};

export interface MoneyField {
  value: unknown;
  // Cómo se llama el campo en el mensaje ("El monto", "El precio por ciento"...).
  label: string;
}

// Un monto con más decimales de los que trabaja la empresa se rechaza (antes
// MySQL lo redondeaba en silencio y lo guardado dejaba de coincidir con lo
// escrito). Los vacíos (null/undefined/"") no se revisan: eso lo ve el validator.
export const assertMoneyScale = (scale: MoneyScale, fields: MoneyField[]): void => {
  const invalid = fields.find(
    (field) => field.value !== null && field.value !== undefined && field.value !== "" && !hasAtMostDecimals(field.value, scale)
  );
  if (!invalid) return;
  throw new AppError(
    400,
    `${invalid.label} admite como máximo ${scale} decimales`,
    undefined,
    "MONEY_DECIMALS"
  );
};
