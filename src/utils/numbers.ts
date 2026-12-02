/**
 * Redondea un importe a 2 decimales (la precisión real de las columnas
 * DECIMAL(10,2) de la base de datos), con medio céntimo hacia arriba, como
 * se redondea a mano y como redondea SUNAT el IGV.
 *
 * Sin esto, un cálculo como 19.99 * 3 devuelve 59.97000000000001 en punto
 * flotante: MySQL lo guarda bien (59.97), pero el objeto que el service
 * devuelve al controller conserva el valor sucio, así que la respuesta
 * inmediata de "crear" mostraba decimales basura que desaparecían al
 * recargar. Se redondea en el service para que lo guardado y lo devuelto
 * sean siempre el mismo número.
 *
 * El medio céntimo exacto es el caso delicado: 374.25 × 1.18 es 441.615,
 * pero en binario llega como 441.61499999999995 y Math.round lo bajaba a
 * 441.61 (el +Number.EPSILON que se usaba antes solo alcanza para números
 * menores a 2). Por eso primero se limpia ese ruido con 15 cifras
 * significativas, y la coma se corre como TEXTO ("e2"): multiplicar por 100
 * vuelve a meter el ruido (1.005 × 100 = 100.49999999999999).
 *
 * Espejo exacto en el frontend: grulla_fe lib/money.ts.
 *
 * `scale`: decimales de la empresa (02-dic): 2 por defecto, 4 si la empresa
 * tiene la funcionalidad "Montos con 4 decimales" (ver
 * core/money/company_money_scale.ts). El default 2 conserva el comportamiento
 * de siempre en todo lo que todavía no sabe de qué empresa es.
 */
export type MoneyScale = 2 | 4;

export const DEFAULT_MONEY_SCALE: MoneyScale = 2;
// El máximo que guardan las columnas de dinero (DECIMAL(…, 4)).
export const MAX_MONEY_SCALE: MoneyScale = 4;

export function roundMoney(value: number, scale: MoneyScale = DEFAULT_MONEY_SCALE): number {
  const digits = Math.abs(value).toPrecision(15);
  // Notación exponencial: ruido de una resta (ej. 5.55e-17) o un número
  // fuera de rango; ahí no hay medio céntimo que cuidar.
  if (digits.includes("e")) {
    const factor = 10 ** scale;
    return Math.round(value * factor) / factor;
  }

  const units = Math.round(Number(`${digits}e${scale}`));
  return Math.sign(value) * Number(`${units}e-${scale}`);
}

// Precio opcional redondeado a los decimales de la empresa, respetando
// undefined (no se mandó) y null (se vació). Lo usan los precios del catálogo:
// antes MySQL redondeaba a 2 al guardar; con columnas de 4 decimales, el
// redondeo lo hace el service según la empresa.
export function roundOptionalMoney(value: number | string | null | undefined, scale: MoneyScale): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  return roundMoney(Number(value), scale);
}

// La unidad más chica de la empresa: S/ 0.01 (2 decimales) o S/ 0.0001 (4).
// Reemplaza los "0.01" fijos de saldos y comparaciones.
export const moneyUnit = (scale: MoneyScale = DEFAULT_MONEY_SCALE): number => 10 ** -scale;

// ¿El número tiene como máximo `scale` decimales? Se mira el TEXTO (como lo
// escribió la persona): 10.10 vale, 10.123 no vale con 2.
export const hasAtMostDecimals = (value: unknown, scale: number): boolean =>
  new RegExp(`^-?\\d+(\\.\\d{1,${scale}})?$`).test(String(value).trim());

// "1,234.50" / "1,234.5000" (sin "S/"): para PDFs, Excel y textos.
export const formatMoneyAmount = (value: number | string, scale: MoneyScale = DEFAULT_MONEY_SCALE): string =>
  Number(value).toLocaleString("es-PE", { minimumFractionDigits: scale, maximumFractionDigits: scale });

// "S/ 1,234.50" / "S/ 1,234.5000" (con separador de miles): lo que ve el cliente
// (correo de la cotización). Para textos internos está core/utils/money formatSoles.
export const formatSolesGrouped = (value: number | string, scale: MoneyScale = DEFAULT_MONEY_SCALE): string =>
  `S/ ${formatMoneyAmount(value, scale)}`;

// "S/ 1234.50" / "S/ 1234.5000" (sin separador de miles): el formato de siempre
// de los mensajes de error y del historial. Con 2 decimales queda idéntico a lo
// que se escribía con toFixed(2).
export const solesText = (value: number | string, scale: MoneyScale = DEFAULT_MONEY_SCALE): string =>
  `S/ ${Number(value).toFixed(scale)}`;

/**
 * Devuelve un número aleatorio entre min (inclusive) y max (exclusivo).
 * @param {number} min - El valor mínimo (inclusive).
 * @param {number} max - El valor máximo (exclusivo).
 * @returns {number} Un número aleatorio entre min y max.
 */
export function getRandomArbitrary(min: number, max: number): number {
  return Math.random() * (max - min) + min;
}

/**
 * Devuelve un entero aleatorio entre min (inclusive) y max (inclusive).
 * El valor no es menor que min (o el siguiente entero mayor que min
 * si min no es un entero) y no es mayor que max (o el siguiente entero
 * menor que max si max no es un entero).
 * ¡Usar Math.round() te dará una distribución no uniforme!
 * @param {number} min - El valor mínimo (inclusive).
 * @param {number} max - El valor máximo (inclusive).
 * @returns {number} Un entero aleatorio entre min y max.
 */
export function getRandomInt(min: number, max: number): number {
  min = Math.ceil(min);
  max = Math.floor(max);
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
