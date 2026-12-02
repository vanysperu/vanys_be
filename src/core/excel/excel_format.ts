import { formatDateOnlyEsPe, utcToBusinessParts } from "../../utils/dateUtils";
import { MAX_MONEY_SCALE, roundMoney } from "../../utils/numbers";
import { getCompanyMoneyScale } from "../money/company_money_scale";
import { ExcelMoneyDecimals } from "./excel_export.types";

// Formatos de celda de los reportes (21-nov). Fechas en texto "dd/mm/aaaa" y
// hora "HH:mm" de Lima en columnas separadas (regla de fechas del proyecto).

// DATEONLY ("2026-11-21") -> "21/11/2026"; vacío si no hay.
export const excelDate = (value: Date | string | null | undefined): string => (value ? formatDateOnlyEsPe(value) : "");

// Instante UTC (created_at) -> ["21/11/2026", "13:05"] en hora de Lima.
export const excelDateTimeParts = (instant: Date | string | null | undefined): [string, string] => {
  if (!instant) return ["", ""];
  const { date, time } = utcToBusinessParts(instant);
  return [formatDateOnlyEsPe(date), time];
};

// Montos: MySQL devuelve DECIMAL como texto; en Excel va como número.
export const excelMoney = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  // Hasta 4 decimales (empresas con "Montos con 4 decimales"); un monto de 2
  // decimales queda igual. El formato de la celda decide cuántos se ven.
  return Number.isFinite(parsed) ? roundMoney(parsed, MAX_MONEY_SCALE) : null;
};

export const quotationCodeOf = (id: number | string): string => `COT-${String(id).padStart(4, "0")}`;

// Decimales del dinero de un reporte: los de la empresa filtrada; sin empresa
// (Super Administrador con varias), de 2 a 4 según el monto (02-dic).
export const excelMoneyDecimalsFor = async (companyId: number | null | undefined): Promise<ExcelMoneyDecimals> =>
  companyId ? getCompanyMoneyScale(companyId) : "auto";
