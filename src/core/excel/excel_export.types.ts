// Reportes en Excel (pedido del usuario, 21-nov): cada listado se descarga
// con los mismos filtros que en pantalla. Tipos compartidos entre el hilo
// principal y el worker que arma el archivo.

export type ExcelCellValue = string | number | boolean | null;

// money = número con separador de miles y los decimales de la hoja (ver
// moneyDecimals); date/time ya llegan como texto ("21/11/2026", "13:05"),
// separados (regla de fechas del proyecto).
export type ExcelColumnType = "text" | "money" | "number";

export interface ExcelColumn {
  header: string;
  type?: ExcelColumnType;
  // Ancho en caracteres (opcional).
  width?: number;
}

// Decimales de las columnas de dinero (02-dic, "Montos con 4 decimales"): los
// de la empresa del reporte; "auto" (de 2 a 4 según el monto) cuando el Super
// Administrador descarga varias empresas juntas. Sin valor: 2, como siempre.
export type ExcelMoneyDecimals = 2 | 4 | "auto";

export interface ExcelSheet {
  name: string;
  moneyDecimals?: ExcelMoneyDecimals;
  columns: ExcelColumn[];
  rows: ExcelCellValue[][];
  // Filas extra al final (ej. "Total"), con el mismo formato de columnas.
  footer?: ExcelCellValue[][];
}
