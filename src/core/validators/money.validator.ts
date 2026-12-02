import { Request } from "express";
import { body, CustomValidator, Meta, ValidationChain } from "express-validator";
import { IToken } from "../../api/interfaces/IToken.interface";
import { todayInBusinessTz } from "../../utils/dateUtils";
import { MAX_MONEY_SCALE, MoneyScale, hasAtMostDecimals } from "../../utils/numbers";
import { getCompanyMoneyScale, getCompanyPriceScale } from "../money/company_money_scale";

// Reglas compartidas por todo lo que mueve dinero (pagos, gastos, compras,
// movimientos de caja y reposiciones a trabajadores), para que ninguna
// pantalla acepte algo que otra rechaza y Caja no reciba datos que no
// cuadran.

// Tope de las columnas de dinero: 8 cifras enteras (DECIMAL(12, 4) desde el
// 02-dic; antes DECIMAL(10, 2)).
export const MAX_MONEY_AMOUNT = 99999999.9999;

// Fechas anteriores a esto son casi seguro un error de tipeo (ej. 0202 en
// vez de 2026) que dejaría el movimiento perdido fuera de cualquier filtro.
const MIN_MONEY_DATE = "2000-01-01";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Ida y vuelta por Date: Date.parse acepta "2026-02-31" (lo corre al 3 de
// marzo), así que se exige que la fecha reconstruida sea la misma.
const isRealDateOnly = (value: string): boolean => {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

// Decimales que admite quien escribe (02-dic): los de SU empresa (2, o 4 con
// "Montos con 4 decimales"). El Super Administrador no tiene empresa: acá pasa
// con 4 y el service revisa la empresa sobre la que actúa (assertMoneyScale).
// Más decimales de los permitidos se rechazan: MySQL redondeaba en silencio al
// guardar, y lo guardado dejaba de coincidir con lo que la persona escribió.
export const actorMoneyScale = async (req: Request): Promise<MoneyScale> => {
  const user = req.user as IToken | undefined;
  if (!user || user.isSystem || !user.companyId) return MAX_MONEY_SCALE;
  return getCompanyMoneyScale(user.companyId);
};

// Lo mismo para los PRECIOS POR UNIDAD (catálogo, precio libre y precio final
// de la cotización): con "Montos a 2 decimales (precios a 4)" los precios
// siguen con 4 aunque los montos vayan con 2.
export const actorPriceScale = async (req: Request): Promise<MoneyScale> => {
  const user = req.user as IToken | undefined;
  if (!user || user.isSystem || !user.companyId) return MAX_MONEY_SCALE;
  return getCompanyPriceScale(user.companyId);
};

const decimalsValidator =
  (label: string, scaleOf: (req: Request) => Promise<MoneyScale>): CustomValidator =>
  async (value: unknown, { req }: Meta) => {
    if (value === null || value === undefined || value === "") return true;
    const scale = await scaleOf(req as Request);
    if (!hasAtMostDecimals(value, scale)) throw new Error(`${label} admite como máximo ${scale} decimales`);
    return true;
  };

// Revisión de decimales reutilizable para cualquier MONTO (pagos, totales de
// factura, saldos iniciales...). `label`: "El monto", "El total".
// Los vacíos pasan: si el campo es obligatorio, eso lo dice otra regla.
export const moneyDecimalsValidator = (label = "El monto"): CustomValidator => decimalsValidator(label, actorMoneyScale);

// Y para cualquier PRECIO POR UNIDAD.
export const priceDecimalsValidator = (label = "El precio"): CustomValidator => decimalsValidator(label, actorPriceScale);

// onlyIf: para campos de un objeto opcional (ej. el adelanto al aceptar): la
// regla solo corre si la condición se cumple.
interface RuleOptions {
  onlyIf?: ValidationChain | CustomValidator;
}

const startChain = (field: string, options: RuleOptions): ValidationChain =>
  options.onlyIf ? body(field).if(options.onlyIf) : body(field);

export const moneyAmountRule = (
  field: string,
  requiredMessage = "El monto debe ser mayor a 0",
  options: RuleOptions = {}
): ValidationChain =>
  startChain(field, options)
    .isFloat({ gt: 0, max: MAX_MONEY_AMOUNT })
    .withMessage(requiredMessage)
    .bail()
    .custom(moneyDecimalsValidator("El monto"));

// Precio por unidad que puede ser 0 (precios del catálogo): número de 0 al tope
// de la columna, con los decimales de PRECIO de la empresa de quien escribe
// (02-dic: 4 con "Montos con 4 decimales", aunque los montos vayan con 2).
export const moneyPriceRule = (field: string, invalidMessage: string, label = "El precio"): ValidationChain =>
  body(field)
    .optional({ values: "null" })
    .isFloat({ min: 0, max: MAX_MONEY_AMOUNT })
    .withMessage(invalidMessage)
    .bail()
    .custom(priceDecimalsValidator(label));

// Fecha de un movimiento de dinero: día calendario de Lima (YYYY-MM-DD),
// nunca futura — el dinero todavía no se movió — y nunca absurda. Se
// compara como texto contra "hoy en Lima": comparar instantes UTC dejaba
// pasar la fecha de mañana a partir de las 7 p. m. de Lima.
export const moneyDateRule = (field: string, requiredMessage: string, options: RuleOptions = {}): ValidationChain =>
  startChain(field, options)
    .isString()
    .withMessage(requiredMessage)
    .bail()
    .custom((value: string) => {
      if (!isRealDateOnly(value)) throw new Error("La fecha no es válida (formato AAAA-MM-DD)");
      if (value < MIN_MONEY_DATE) throw new Error("La fecha no es válida");
      if (value > todayInBusinessTz()) throw new Error("La fecha no puede ser una fecha futura");
      return true;
    });
