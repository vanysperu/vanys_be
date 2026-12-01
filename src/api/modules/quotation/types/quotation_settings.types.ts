import type { QuotationSettings } from "../services/shared/quotation_validity";

export type { QuotationSettings };

// PUT /quotation/settings (pedido del usuario, 30-nov).
export interface UpdateQuotationSettingsInput {
  companyId: number;
  validityDays: number;
  expiryAlertEnabled: boolean;
  actorId: number;
}

export interface UpdateQuotationSettingsResult {
  settings: QuotationSettings;
  // Cotizaciones Pendientes sin pagos cuya vigencia se corrió por el cambio de días.
  recalculated: number;
  // De esas, cuántas quedaron con la vigencia ya pasada: el job las vence en
  // su siguiente vuelta (cada 10 minutos).
  now_overdue: number;
}

// Resultado del aviso "hoy es el último día" (job del tick).
export interface ExpiryAlertJobResult {
  quotations: number;
  notified: number;
  pushed: number;
  // true = todavía no son las 8 a. m. en Lima: no se avisó nada.
  skipped_before_hours: boolean;
}
