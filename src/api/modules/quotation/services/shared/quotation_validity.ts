import { Op, Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import { VariableGeneralModel } from "../../../variable_general/models/variable_general.model";

// Mismo patrón que tax_config.ts (getIgvRate): una fila más de "Variables
// Generales" en vez de una columna/módulo nuevo — una empresa puede
// sobreescribir el estándar global creando su propia fila con esta misma
// categoría+código. Pedido explícito del usuario: "toda cotización solo es
// vigente por 5 días... eso debe ser configurable por empresa... y el
// estándar global de 5 días se usa si la empresa no ha creado el suyo".
// Desde el 30-nov la empresa lo cambia en Documentos de la empresa
// (GET/PUT /quotation/settings), sin tener que ir a Variables Generales.
export const QUOTATION_CONFIG_CATEGORY = "quotation_config";
export const VALIDITY_DAYS_CODE = "validity_days";
// Aviso "mañana vence la cotización" (30-nov). Se guarda como "true"/"false"
// en `name`; sin fila de la empresa ni global = apagado.
export const EXPIRY_ALERT_CODE = "expiry_alert";

export const MIN_VALIDITY_DAYS = 1;
export const MAX_VALIDITY_DAYS = 365;

const FALLBACK_VALIDITY_DAYS = 5;

export interface QuotationSettings {
  company_id: number;
  // Días que rigen para la empresa (los suyos o el estándar).
  validity_days: number;
  // Estándar global (Variables Generales sin empresa, o 5 si no hay).
  default_validity_days: number;
  // true = la empresa no definió los suyos y usa el estándar.
  uses_default: boolean;
  expiry_alert_enabled: boolean;
}

// Filas vigentes (no deshabilitadas) de la empresa y globales de los códigos pedidos.
const loadConfigRows = (companyId: number | null, codes: string[], transaction?: Transaction) =>
  DataBase.instance.variable_general.findAll({
    where: {
      category: QUOTATION_CONFIG_CATEGORY,
      prefix_id: { [Op.in]: codes },
      // Igual que getIgvRate: una fila deshabilitada no cuenta.
      is_deleted: false,
      [Op.or]: [{ company_id: companyId }, { company_id: null }],
    },
    transaction,
  });

// Si hubiera varias filas del mismo código (cargadas a mano en Variables
// Generales), cuenta la más nueva.
const latestRow = (
  rows: VariableGeneralModel[],
  code: string,
  belongs: (row: VariableGeneralModel) => boolean
): VariableGeneralModel | undefined => rows.filter((row) => row.prefix_id === code && belongs(row)).sort((a, b) => b.id - a.id)[0];

export const companyConfigRow = (rows: VariableGeneralModel[], code: string, companyId: number | null) =>
  latestRow(rows, code, (row) => companyId !== null && Number(row.company_id) === companyId);

const globalConfigRow = (rows: VariableGeneralModel[], code: string) => latestRow(rows, code, (row) => row.company_id === null);

// Un valor inválido (texto, 0, negativo) cargado a mano no rompe nada: cae al estándar.
const parseDays = (row: VariableGeneralModel | undefined): number | null => {
  if (!row) return null;
  const days = Number(row.name);
  if (!Number.isInteger(days) || days < MIN_VALIDITY_DAYS) return null;
  return Math.min(days, MAX_VALIDITY_DAYS);
};

// Lo que rige para la empresa, ya con las filas cargadas.
export const resolveQuotationSettings = (rows: VariableGeneralModel[], companyId: number): QuotationSettings => {
  const companyDays = parseDays(companyConfigRow(rows, VALIDITY_DAYS_CODE, companyId));
  const defaultDays = parseDays(globalConfigRow(rows, VALIDITY_DAYS_CODE)) ?? FALLBACK_VALIDITY_DAYS;
  const alertRow = companyConfigRow(rows, EXPIRY_ALERT_CODE, companyId) ?? globalConfigRow(rows, EXPIRY_ALERT_CODE);

  return {
    company_id: companyId,
    validity_days: companyDays ?? defaultDays,
    default_validity_days: defaultDays,
    uses_default: companyDays === null,
    expiry_alert_enabled: alertRow?.name === "true",
  };
};

export const loadQuotationConfigRows = (companyId: number, transaction?: Transaction) =>
  loadConfigRows(companyId, [VALIDITY_DAYS_CODE, EXPIRY_ALERT_CODE], transaction);

export const getQuotationSettings = async (companyId: number, transaction?: Transaction): Promise<QuotationSettings> =>
  resolveQuotationSettings(await loadQuotationConfigRows(companyId, transaction), companyId);

export const getQuotationValidityDays = async (companyId: number | null): Promise<number> => {
  if (companyId === null) {
    return parseDays(globalConfigRow(await loadConfigRows(null, [VALIDITY_DAYS_CODE]), VALIDITY_DAYS_CODE)) ?? FALLBACK_VALIDITY_DAYS;
  }
  return (await getQuotationSettings(companyId)).validity_days;
};
