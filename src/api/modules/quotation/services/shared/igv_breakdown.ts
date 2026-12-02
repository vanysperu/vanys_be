/// <reference lib="es2020.bigint" />
import { DEFAULT_MONEY_SCALE, MoneyScale } from "../../../../../utils/numbers";

// IGV por producto para el PDF y el detalle en pantalla (pedido explícito
// del usuario: ver cuánto se paga por cada producto y su IGV).
//
// El IGV real se cobra UNA vez sobre el subtotal de toda la cotización (ver
// computeQuotationIgv) y acá solo se reparte entre las líneas. Antes cada
// pantalla lo calculaba a su manera (el PDF ni siquiera redondeaba cada
// fila) y no cuadraba: en ~6% de las cotizaciones con varios productos la
// suma de los IGV por fila no daba el IGV del resumen, y a veces una misma
// fila mostraba Subtotal + IGV distinto de su Total.
//
// Reparto por mayor residuo, en unidades enteras (céntimos, o diezmilésimos
// con "Montos con 4 decimales"): cada línea recibe su parte proporcional
// truncada y las unidades que faltan van a las líneas con mayor fracción. Así
// cada fila cuadra (subtotal + IGV = total), la suma de las filas es
// exactamente el resumen, y si el redondeo línea por línea ya cuadraba, el
// resultado es ese mismo.
//
// Espejo exacto en el frontend: grulla_fe modules/quotations/utils/quotationAmounts.ts.

export interface LineIgvAmounts {
  subtotal: number;
  igv: number;
  total: number;
}

export const allocateIgvByLine = <T extends { subtotal: number | string }>(
  lines: T[],
  igvTotal: number,
  scale: MoneyScale = DEFAULT_MONEY_SCALE
): Array<{ line: T; amounts: LineIgvAmounts }> => {
  const factor = 10 ** scale;
  const toUnits = (amount: number | string): number => Math.round(Number(amount) * factor);

  const lineUnits = lines.map((line) => toUnits(line.subtotal));
  const baseUnits = lineUnits.reduce((sum, units) => sum + units, 0);
  const igvUnits = baseUnits > 0 ? Math.max(toUnits(igvTotal), 0) : 0;

  // Parte entera y residuo con BigInt: con 4 decimales, unidades × IGV pasa de
  // 2^53 en cotizaciones grandes y un Number perdería exactitud.
  const base = BigInt(baseUnits);
  const igv = BigInt(igvUnits);
  const zero = BigInt(0);
  const shares = lineUnits.map((units, index) => {
    if (baseUnits <= 0) return { index, floor: 0, remainder: zero };
    const product = BigInt(units) * igv;
    const remainder = product % base;
    return { index, floor: Number((product - remainder) / base), remainder };
  });

  const assigned = shares.reduce((sum, share) => sum + share.floor, 0);
  const extraUnits = new Set(
    [...shares]
      .sort((a, b) => (b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index))
      .slice(0, Math.max(igvUnits - assigned, 0))
      .map((share) => share.index)
  );

  return lines.map((line, index) => {
    const units = lineUnits[index] ?? 0;
    const lineIgvUnits = (shares[index]?.floor ?? 0) + (extraUnits.has(index) ? 1 : 0);
    return {
      line,
      amounts: { subtotal: units / factor, igv: lineIgvUnits / factor, total: (units + lineIgvUnits) / factor },
    };
  });
};
