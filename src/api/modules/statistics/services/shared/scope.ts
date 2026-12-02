import { QueryTypes } from "sequelize";
import { DataBase } from "../../../../../database";
import { QuotationStatus } from "../../../quotation/model/quotation.model";
import { StatisticsScope } from "../../types/statistics.types";
import { excludePracticeCompaniesSql } from "../../../../../core/rbac/practiceScope";
import { MAX_MONEY_SCALE, roundMoney } from "../../../../../utils/numbers";

// "Ganada": el cliente aceptó y la cotización siguió su curso.
export const WON_STATUSES: QuotationStatus[] = [
  "accepted",
  "design_pending",
  "in_process",
  "ready",
  "delivered",
  "finished",
];

// "Perdida": no se concretó (rechazada, vencida sin respuesta, o cancelada
// después de aceptada).
export const LOST_STATUSES: QuotationStatus[] = ["rejected", "expired", "cancelled"];

// Fecha de emisión en hora de Lima (created_at se guarda en UTC).
export const EMISSION_DATE_SQL = "DATE(CONVERT_TZ(q.created_at, '+00:00', '-05:00'))";

// Alcance sobre la cotización `q`, para métricas de cotizaciones (mismo
// criterio que Por cobrar). Un pedido de la web que todavía está en
// "Pendiente de cotizar" no es una cotización emitida (no tiene precio final
// ni se le envió al cliente): no cuenta hasta que pasa a Pendiente.
export const QUOTATION_SCOPE_SQL = `q.is_deleted = false
  AND q.status <> 'quote_requested'
  AND (:companyId IS NULL OR q.company_id = :companyId)
  AND ${excludePracticeCompaniesSql("q.company_id")}
  AND (:businessUnitId IS NULL OR q.business_unit_id = :businessUnitId)`;

// Alcance para dinero (pagos y gastos vía su cotización `q`) — EXACTAMENTE el
// mismo filtro que usa Caja, para que los totales de ambos módulos cuadren.
export const MONEY_SCOPE_SQL = `(:companyId IS NULL OR q.company_id = :companyId)
  AND ${excludePracticeCompaniesSql("q.company_id")}
  AND (:businessUnitId IS NULL OR q.business_unit_id = :businessUnitId)`;

// Movimientos manuales de caja `cm` (mismo filtro que Caja).
export const CASH_SCOPE_SQL = `cm.is_deleted = false
  AND (:companyId IS NULL OR cm.company_id = :companyId)
  AND ${excludePracticeCompaniesSql("cm.company_id")}
  AND (:businessUnitId IS NULL OR cm.business_unit_id = :businessUnitId)`;

export const scopeReplacements = (scope: StatisticsScope) => ({
  companyId: scope.companyId,
  businessUnitId: scope.businessUnitId,
  won: WON_STATUSES,
  lost: LOST_STATUSES,
});

// Todas las consultas del módulo son agregados de solo lectura con valores
// bindeados (nunca interpolados): los fragmentos de SQL de arriba son texto
// fijo del código.
export const selectRows = async <T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> =>
  (await DataBase.instance.sequelize.query(sql, { type: QueryTypes.SELECT, replacements })) as T[];

// MySQL devuelve DECIMAL/SUM como texto: se pasa a número redondeado a 2.
// Montos de estadísticas (sumas y promedios): redondeo a S/ 0.0001, así sirven
// para empresas de 2 y de 4 decimales; la pantalla los muestra con los
// decimales de la empresa (02-dic, "Montos con 4 decimales").
export const toMoney = (value: unknown): number => roundMoney(Number(value ?? 0), MAX_MONEY_SCALE);
export const toCount = (value: unknown): number => Number(value ?? 0);

// a / b, o null si no hay base para calcular (evita "0 %" engañosos).
export const ratio = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? Math.round((numerator / denominator) * 10000) / 10000 : null;
