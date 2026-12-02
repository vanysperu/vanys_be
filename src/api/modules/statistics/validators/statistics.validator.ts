import { query } from "express-validator";
import { daysInRange } from "../services/shared/period";
import { MAX_GROWTH_MONTHS } from "../services/find/growth.service";
import { isValidPeriod } from "../../../../utils/dateUtils";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Tope del rango: 3 años alcanzan para comparar temporadas y mantienen la
// tendencia mensual legible (≈37 meses).
export const MAX_RANGE_DAYS = 3 * 366;

const isRealDate = (value: string) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export const overviewValidator = [
  query("dateFrom")
    .optional({ values: "falsy" })
    .matches(ISO_DATE)
    .withMessage("La fecha inicial debe tener el formato AAAA-MM-DD")
    .bail()
    .custom(isRealDate)
    .withMessage("La fecha inicial no es válida"),
  query("dateTo")
    .optional({ values: "falsy" })
    .matches(ISO_DATE)
    .withMessage("La fecha final debe tener el formato AAAA-MM-DD")
    .bail()
    .custom(isRealDate)
    .withMessage("La fecha final no es válida"),
  // Las dos fechas van juntas (o ninguna: últimos 30 días), en orden y con un
  // largo razonable.
  query("dateTo").custom((dateTo: string | undefined, { req }) => {
    const dateFrom = req.query?.dateFrom as string | undefined;
    if (!dateFrom && !dateTo) return true;
    if (!dateFrom || !dateTo) throw new Error("Indica la fecha inicial y la final");
    if (dateFrom > dateTo) throw new Error("La fecha inicial no puede ser posterior a la final");
    if (daysInRange(dateFrom, dateTo) > MAX_RANGE_DAYS) throw new Error("El rango máximo es de 3 años");
    return true;
  }),
  query("businessUnitId").optional({ values: "falsy" }).isInt({ gt: 0 }).withMessage("La tienda no es válida"),
  query("companyId").optional({ values: "falsy" }).isInt({ gt: 0 }).withMessage("La empresa no es válida"),
];

// GET /statistics/growth (02-dic): meses AAAA-MM, los dos o ninguno (últimos
// 12 meses), en orden y hasta 5 años.
const monthIndex = (period: string): number => {
  const [year = 0, month = 1] = period.split("-").map(Number);
  return year * 12 + month - 1;
};

export const growthValidator = [
  query("from").optional({ values: "falsy" }).custom(isValidPeriod).withMessage("El mes inicial debe tener el formato AAAA-MM"),
  query("to").optional({ values: "falsy" }).custom(isValidPeriod).withMessage("El mes final debe tener el formato AAAA-MM"),
  query("to").custom((to: string | undefined, { req }) => {
    const from = req.query?.from as string | undefined;
    if (!from && !to) return true;
    if (!from || !to) throw new Error("Indica el mes inicial y el final");
    if (!isValidPeriod(from) || !isValidPeriod(to)) return true;
    if (from > to) throw new Error("El mes inicial no puede ser posterior al final");
    if (monthIndex(to) - monthIndex(from) + 1 > MAX_GROWTH_MONTHS) throw new Error("El rango máximo es de 5 años");
    return true;
  }),
  query("businessUnitId").optional({ values: "falsy" }).isInt({ gt: 0 }).withMessage("La tienda no es válida"),
  query("companyId").optional({ values: "falsy" }).isInt({ gt: 0 }).withMessage("La empresa no es válida"),
];
