import { BuildOptions, DataTypes, Model, Sequelize } from "sequelize";
import { DEFAULT_MONEY_SCALE, MoneyScale, roundMoney } from "../../../../utils/numbers";

export type QuotationStatus =
  // Pedido que llegó desde la web (POST /public/quotation-request): el
  // cliente eligió productos y cantidades; el equipo completa técnica y
  // precio y recién ahí la pasa a "pending" (ver web_quote_request/README.md).
  | "quote_requested"
  | "pending"
  | "accepted"
  | "rejected"
  | "expired"
  | "design_pending"
  | "in_process"
  | "cancelled"
  | "ready"
  | "delivered"
  | "finished";

export const QUOTATION_STATUSES: QuotationStatus[] = [
  "quote_requested",
  "pending",
  "accepted",
  "rejected",
  "expired",
  "design_pending",
  "in_process",
  "cancelled",
  "ready",
  "delivered",
  "finished",
];

// Espejo de QUOTATION_STATUS_LABEL en el frontend — usado en los mensajes
// del timeline (grulla_fe: modules/quotations/types/quotation.types.ts).
export const QUOTATION_STATUS_LABEL: Record<QuotationStatus, string> = {
  quote_requested: "Pendiente de cotizar",
  pending: "Pendiente",
  accepted: "Aceptada",
  rejected: "Rechazada",
  expired: "Vencida",
  design_pending: "Diseño en aprobación",
  in_process: "En proceso",
  cancelled: "Cancelada",
  ready: "Lista para entregar",
  delivered: "Entregada",
  finished: "Finalizada",
};

// El IGV ya NO es una constante fija: viene de una "Variable General"
// configurable por empresa (ver services/shared/tax_config.ts ->
// getIgvRate), pedido explícito del usuario. `igvRate` es la fracción ya
// resuelta (0.18 = 18%) para esa empresa en el momento del cálculo.
//
// El IGV se calcula UNA vez sobre el subtotal de toda la cotización y se
// redondea a céntimos (medio céntimo hacia arriba): 374.25 -> IGV 67.37,
// total 441.62. El reparto por producto que muestran el PDF y la pantalla
// sale de este mismo monto (ver services/shared/igv_breakdown.ts).
// `scale`: decimales de la empresa (4 con "Montos con 4 decimales", 02-dic).
export const computeQuotationIgv = (
  subtotal: number,
  includesIgv: boolean,
  igvRate: number,
  scale: MoneyScale = DEFAULT_MONEY_SCALE
): number => (includesIgv ? roundMoney(subtotal * igvRate, scale) : 0);

export const computeQuotationTotal = (
  subtotal: number,
  includesIgv: boolean,
  igvRate: number,
  scale: MoneyScale = DEFAULT_MONEY_SCALE
): number => roundMoney(subtotal + computeQuotationIgv(subtotal, includesIgv, igvRate, scale), scale);

export interface QuotationAttributes {
  id: number;
  company_id: number;
  business_unit_id: number | null;
  client_id: number;
  status: QuotationStatus;
  // `total` es SIEMPRE el monto final que el cliente debe (con IGV
  // aplicado si corresponde) — todo el sistema ya calcula saldo/pagos
  // contra este campo, por eso se mantiene así. `subtotal` es el monto
  // antes de impuesto, solo para mostrar el desglose en el PDF.
  subtotal: number;
  total: number;
  total_paid: number;
  includes_delivery: boolean;
  includes_design: boolean;
  includes_igv: boolean;
  notes: string | null;
  valid_until: string | null;
  // Para qué valid_until ya se mandó el aviso "hoy es el último día" (30-nov):
  // si la vigencia cambia se puede volver a avisar, nunca dos veces la misma fecha.
  expiry_alert_sent_for?: string | null;
  // El cliente vinculado (client_id) NUNCA cambia — es quien queda en el
  // historial/reportes del sistema. Estos dos campos son solo lo que se
  // IMPRIME en el PDF cuando el cliente pide que la cotización salga a
  // nombre de otra persona o empresa (ej. su propio cliente final); si
  // están vacíos, el PDF usa los datos del cliente vinculado como siempre
  // (pedido explícito del usuario).
  billing_name: string | null;
  billing_document_number: string | null;
  // Días hábiles (no corridos) que toma la producción una vez aprobado el
  // diseño — informativo, no dispara ninguna fecha automática, solo se
  // imprime en el PDF para que el cliente sepa qué esperar.
  production_days: number | null;
  is_deleted: boolean;
  // Cuándo llegó a su estado actual: el tablero muestra arriba lo último
  // que cambió de estado (pedido explícito del usuario).
  status_changed_at: Date;
  created_by: number | null;
  created_at: Date;
  updated_by: number | null;
  updated_at: Date | null;
}

export interface QuotationPartialAttributes extends Partial<QuotationAttributes> {}

export interface QuotationModel extends Model<QuotationAttributes>, QuotationAttributes {}

export class Quotation extends Model<QuotationAttributes, QuotationModel> {}

export type QuotationStatic = typeof Model & {
  new (values?: object, options?: BuildOptions): QuotationModel;
};

export function QuotationFactory(sequelize: Sequelize): QuotationStatic {
  return <QuotationStatic>sequelize.define(
    "quotation",
    {
      id: { type: DataTypes.BIGINT, allowNull: false, primaryKey: true, autoIncrement: true },
      company_id: { type: DataTypes.BIGINT, allowNull: false },
      business_unit_id: { type: DataTypes.BIGINT, allowNull: true },
      client_id: { type: DataTypes.BIGINT, allowNull: false },
      status: { type: DataTypes.ENUM(...QUOTATION_STATUSES), allowNull: false, defaultValue: "pending" },
      subtotal: { type: DataTypes.DECIMAL(12, 4), allowNull: false, defaultValue: 0 },
      total: { type: DataTypes.DECIMAL(12, 4), allowNull: false, defaultValue: 0 },
      total_paid: { type: DataTypes.DECIMAL(12, 4), allowNull: false, defaultValue: 0 },
      includes_delivery: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      includes_design: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      includes_igv: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      notes: { type: DataTypes.TEXT, allowNull: true },
      valid_until: { type: DataTypes.DATEONLY, allowNull: true },
      expiry_alert_sent_for: { type: DataTypes.DATEONLY, allowNull: true },
      billing_name: { type: DataTypes.STRING(255), allowNull: true },
      billing_document_number: { type: DataTypes.STRING(20), allowNull: true },
      production_days: { type: DataTypes.INTEGER, allowNull: true },
      is_deleted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      status_changed_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      created_by: { type: DataTypes.BIGINT, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_by: { type: DataTypes.BIGINT, allowNull: true },
      updated_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "quotation",
      timestamps: false,
    }
  );
}
