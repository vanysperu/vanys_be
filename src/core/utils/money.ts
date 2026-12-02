import { MAX_MONEY_SCALE } from "../../utils/numbers";

// Dinero en unidades enteras. Sumar o restar montos como números de punto
// flotante arrastra errores (0.1 + 0.2 = 0.30000000000000004): en un
// reparto de abonos eso bastaba para dejar una deuda "pendiente" por
// 0.00000001 o rechazar un pago exacto. Todo cálculo que compara o reparte
// montos se hace en unidades enteras y se vuelve a soles recién al
// guardar/mostrar.
//
// Desde el 02-dic ("Montos con 4 decimales") la unidad es S/ 0.0001 para TODAS
// las empresas (antes, céntimos). Un monto de 2 decimales da exactamente el
// mismo resultado (12.34 → 123400 → 12.34), así que las empresas de 2
// decimales no cambian, y estos cálculos no necesitan saber de qué empresa son.
const UNITS_PER_SOL = 10 ** MAX_MONEY_SCALE;

export const toMoneyUnits = (amount: number | string): number => Math.round(Number(amount) * UNITS_PER_SOL);

export const fromMoneyUnits = (units: number): number => units / UNITS_PER_SOL;

// "S/ 12.50" para textos (historial, mensajes de error, correos internos): 2
// decimales, o hasta 4 si el monto los tiene (empresas con 4 decimales). Con un
// monto de 2 decimales queda igual que el toFixed(2) de siempre.
export const formatSoles = (amount: number | string): string => {
  const fixed = Number(amount).toFixed(MAX_MONEY_SCALE);
  return `S/ ${fixed.replace(/(\.\d{2}\d*?)0+$/, "$1")}`;
};
