import { BuildOptions, DataTypes, Model, Sequelize } from "sequelize";

// Acciones registradas en el timeline de una cotización. Inmutable — nunca
// se edita ni se borra un evento ya escrito.
export type QuotationEventAction =
  | "created"
  | "status_changed"
  | "item_stage_changed"
  | "payment_added"
  | "payment_updated"
  | "payment_disabled"
  | "expense_added"
  // Corrección / anulación / restauración de un gasto manual.
  | "expense_updated"
  | "expense_disabled"
  | "expense_restored"
  // Corrección / anulación (de una sola vía) de una compra de orden de compra.
  | "purchase_updated"
  | "purchase_disabled"
  // Reset de la cotización por el Super Administrador.
  | "quotation_reset"
  | "updated"
  // Compartir con el cliente (Sprint 2, ítem 7): envío por WhatsApp o correo,
  // cambios del enlace público (prender/apagar, enlace nuevo) y la primera vez
  // que el cliente la abre.
  | "shared_whatsapp"
  | "shared_email"
  | "public_link_changed"
  | "viewed_by_client"
  // Factura de una compra vinculada o quitada sin pasar por "Corregir compra"
  // (Sprint 2, ítem 3): no mueve dinero, no es una corrección.
  | "purchase_invoice_linked"
  | "purchase_invoice_unlinked"
  // "No se consiguió la factura" de una compra o de una factura sin archivo (29-nov).
  | "purchase_invoice_not_obtained"
  // Guía de remisión de la cotización registrada o anulada (Sprint 2, ítem 1).
  | "dispatch_guide_registered"
  | "dispatch_guide_voided"
  // Producto no aceptado por el cliente o reactivado (Sprint 2, 14-nov).
  | "item_excluded"
  | "item_included"
  // Estado cambiado a mano por un administrador, saltando el flujo normal
  // (pedido del usuario, 21-nov).
  | "status_forced"
  // Mockups (diseños) subidos o quitados de la cotización (21-nov).
  | "mockup_added"
  | "mockup_removed"
  // Vigencia corrida porque la empresa cambió sus días de vigencia, y aviso
  // "hoy es el último día" enviado al equipo (pedido del usuario, 30-nov).
  | "validity_changed"
  | "expiry_alert_sent";

export interface QuotationEventAttributes {
  id: number;
  quotation_id: number;
  action: QuotationEventAction;
  description: string;
  created_by: number | null;
  created_at: Date;
}

export interface QuotationEventModel extends Model<QuotationEventAttributes>, QuotationEventAttributes {}

export class QuotationEvent extends Model<QuotationEventAttributes, QuotationEventModel> {}

export type QuotationEventStatic = typeof Model & {
  new (values?: object, options?: BuildOptions): QuotationEventModel;
};

export function QuotationEventFactory(sequelize: Sequelize): QuotationEventStatic {
  return <QuotationEventStatic>sequelize.define(
    "quotation_event",
    {
      id: { type: DataTypes.BIGINT, allowNull: false, primaryKey: true, autoIncrement: true },
      quotation_id: { type: DataTypes.BIGINT, allowNull: false },
      action: { type: DataTypes.STRING(50), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: false },
      created_by: { type: DataTypes.BIGINT, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      tableName: "quotation_event",
      timestamps: false,
    }
  );
}
