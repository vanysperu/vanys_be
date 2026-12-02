import { Transaction } from "sequelize";
import { AppError } from "../errors/AppError";
import { listEnabledFeatures } from "../../api/modules/company_feature/services/shared/feature_store";
import { DEFAULT_MONEY_SCALE, MAX_MONEY_SCALE, MoneyScale, hasAtMostDecimals } from "../../utils/numbers";

// Decimales del dinero de cada empresa (pedido del usuario, 02-dic). Dos escalas:
//   - PRECIO (precio por unidad: catálogo, precio de cada producto en la
//     cotización, precio final con descuento): 4 con "Montos con 4 decimales"
//     (four_decimals), si no 2.
//   - MONTO (todo lo demás: subtotal de cada producto, IGV, total, pagos,
//     gastos, compras, Caja, préstamos, deudas...): igual que el precio, salvo
//     que la empresa también tenga "Montos a 2 decimales (precios a 4)"
//     (two_decimal_amounts): ahí los montos quedan en 2.
// Las prende el Super Administrador en Empresas → Funcionalidades. Las
// consultan todos los services que guardan o calculan dinero, así que se
// guardan unos segundos en memoria (cambiar una funcionalidad limpia la empresa
// al instante, ver set_features.service.ts).
const FOUR_DECIMALS_FEATURE = "four_decimals";
const TWO_DECIMAL_AMOUNTS_FEATURE = "two_decimal_amounts";
const CACHE_TTL_MS = 30_000;

export interface CompanyMoneyScales {
  amount: MoneyScale;
  price: MoneyScale;
}

const DEFAULT_SCALES: CompanyMoneyScales = { amount: DEFAULT_MONEY_SCALE, price: DEFAULT_MONEY_SCALE };

const cache = new Map<number, { scales: CompanyMoneyScales; expiresAt: number }>();

export const scalesFromFeatures = (features: readonly string[]): CompanyMoneyScales => {
  if (!features.includes(FOUR_DECIMALS_FEATURE)) return DEFAULT_SCALES;
  if (features.includes(TWO_DECIMAL_AMOUNTS_FEATURE)) return { amount: DEFAULT_MONEY_SCALE, price: MAX_MONEY_SCALE };
  return { amount: MAX_MONEY_SCALE, price: MAX_MONEY_SCALE };
};

export const getCompanyMoneyScales = async (
  companyId: number | string | null | undefined,
  transaction?: Transaction
): Promise<CompanyMoneyScales> => {
  const id = Number(companyId);
  if (!Number.isInteger(id) || id <= 0) return DEFAULT_SCALES;

  const cached = cache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.scales;

  const scales = scalesFromFeatures(await listEnabledFeatures(id, transaction));
  cache.set(id, { scales, expiresAt: Date.now() + CACHE_TTL_MS });
  return scales;
};

// Decimales de los MONTOS de la empresa (lo que usa casi todo el sistema).
export const getCompanyMoneyScale = async (
  companyId: number | string | null | undefined,
  transaction?: Transaction
): Promise<MoneyScale> => (await getCompanyMoneyScales(companyId, transaction)).amount;

// Decimales de los PRECIOS POR UNIDAD de la empresa.
export const getCompanyPriceScale = async (
  companyId: number | string | null | undefined,
  transaction?: Transaction
): Promise<MoneyScale> => (await getCompanyMoneyScales(companyId, transaction)).price;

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
