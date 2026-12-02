import { getPeriodFinances } from "../../../cash_movement/services/shared/period_finance";
import { shiftPeriod } from "../../../../../utils/dateUtils";
import { StatisticsScope } from "../../types/statistics.types";

// Un mes de la gráfica de crecimiento: los mismos números que Caja y Cierres
// (getPeriodFinances), así nunca se contradicen.
export interface GrowthMonth {
  period: string; // YYYY-MM
  // Lo que entró: cobros, otros ingresos e interés de préstamos.
  income: number;
  // Todo lo que salió, y su desglose.
  expenses: number;
  quotation_expenses: number;
  other_expenses: number;
  // income − expenses + ajustes de meses cerrados.
  result: number;
  igv_payable: number;
  // Ganancia neta: el resultado después de apartar el IGV a pagar.
  net_after_igv: number;
  // Ventas ganadas del mes (cotizaciones ganadas, por fecha de emisión).
  won: number;
}

export interface GrowthResult {
  from: string;
  to: string;
  months: GrowthMonth[];
}

// Meses de `from` a `to`, ambos incluidos (el rango ya viene validado: máx. 60).
export const monthsBetween = (from: string, to: string): string[] => {
  const months: string[] = [];
  for (let month = from; month <= to && months.length < MAX_GROWTH_MONTHS; month = shiftPeriod(month, 1)) {
    months.push(month);
  }
  return months;
};

// 5 años: alcanza para comparar un mes con el mismo mes de 4 años antes.
export const MAX_GROWTH_MONTHS = 60;

/**
 * Crecimiento de la empresa mes a mes (pedido del usuario, 02-dic: "un gráfico
 * de líneas que se vea cómo va creciendo la empresa comparado con el mes
 * anterior y con los años, con fechas que se puedan cambiar: gastos, entradas,
 * egresos y ganancia neta del mes"). Todos los meses del rango, con ceros si no
 * hubo movimiento; las comparaciones las arma la pantalla con estos mismos meses.
 */
export async function getGrowthService(scope: StatisticsScope, from: string, to: string): Promise<GrowthResult> {
  const periods = monthsBetween(from, to);
  const finances = await getPeriodFinances(scope, periods);
  const months = periods.map((period) => {
    const finance = finances.get(period);
    return {
      period,
      income: finance?.income ?? 0,
      expenses: finance?.expenses ?? 0,
      quotation_expenses: finance?.quotation_expenses ?? 0,
      other_expenses: finance?.other_expenses ?? 0,
      result: finance?.result ?? 0,
      igv_payable: finance?.igv_payable ?? 0,
      net_after_igv: finance?.net_after_igv ?? 0,
      won: finance?.won ?? 0,
    };
  });
  return { from, to, months };
}
