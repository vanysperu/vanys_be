import { QueryTypes } from "sequelize";
import { DataBase } from "../../../../../database";
import { nowUtc, utcToBusinessParts } from "../../../../../utils/dateUtils";
import { sendPushToUsers } from "../../../push_notification/services/shared/send_push";
import { EXPIRY_ALERT_CODE, QUOTATION_CONFIG_CATEGORY } from "../shared/quotation_validity";
import type { ExpiryAlertJobResult } from "../../types/quotation_settings.types";

// Aviso "hoy es el último día de la cotización" (pedido del usuario, 30-nov).
// Cada empresa lo prende en Documentos de la empresa. Una cotización Pendiente
// sin pagos que es "válida hasta hoy" pasa a Vencida mañana (job
// expireOverdueQuotations): hoy, desde las 8 a. m. de Lima, se avisa a todos
// los que manejan cotizaciones en su tienda (decisión del usuario) — a la
// campana (recordatorio) y al teléfono (push) de quien lo activó.
// Lo llama /internal/jobs/tick cada 10 minutos; cada cotización se avisa una
// sola vez por fecha de vigencia (quotation.expiry_alert_sent_for).

// Antes de esta hora no se avisa: el tick corre toda la noche y nadie quiere
// una notificación a las 12 de la noche.
const ALERT_FROM_TIME = "08:00";
// Botón con el que se edita una cotización: quién "maneja cotizaciones".
const RECIPIENT_BUTTON_CODE = "cotizacion.update.button";
const MAX_QUOTATIONS_PER_RUN = 500;
const MAX_CODES_IN_MESSAGE = 5;

interface DueQuotationRow {
  id: number;
  company_id: number;
  business_unit_id: number | null;
  client_name: string;
}

interface RecipientRow {
  id: number;
  company_id: number;
  business_unit_id: number | null;
}

interface RecipientDigest {
  userId: number;
  companyId: number;
  quotations: DueQuotationRow[];
}

const quotationCode = (id: number) => `COT-${String(id).padStart(4, "0")}`;

// El aviso de la empresa (su fila; si no tiene, la global) está en "true".
const ALERT_ENABLED_SQL = `COALESCE(
    (SELECT gv.name = 'true' FROM general_variable gv
      WHERE gv.category = :category AND gv.prefix_id = :alertCode AND gv.is_deleted = false AND gv.company_id = q.company_id
      ORDER BY gv.id DESC LIMIT 1),
    (SELECT gv.name = 'true' FROM general_variable gv
      WHERE gv.category = :category AND gv.prefix_id = :alertCode AND gv.is_deleted = false AND gv.company_id IS NULL
      ORDER BY gv.id DESC LIMIT 1),
    false) = true`;

// Quién recibe el aviso de una cotización: usuarios activos de su empresa que
// pueden editar cotizaciones, de su tienda o sin tienda propia (como el
// administrador de la empresa). Una cotización sin tienda la ve toda la empresa.
const reachesQuotation = (recipient: RecipientRow, quotation: DueQuotationRow): boolean =>
  Number(recipient.company_id) === Number(quotation.company_id) &&
  (quotation.business_unit_id === null ||
    recipient.business_unit_id === null ||
    Number(recipient.business_unit_id) === Number(quotation.business_unit_id));

// Un solo mensaje por persona aunque venzan varias el mismo día.
const buildDigests = (quotations: DueQuotationRow[], recipients: RecipientRow[]): RecipientDigest[] =>
  recipients
    .map((recipient) => ({
      userId: Number(recipient.id),
      companyId: Number(recipient.company_id),
      quotations: quotations.filter((quotation) => reachesQuotation(recipient, quotation)),
    }))
    .filter((digest) => digest.quotations.length > 0);

const describe = (quotation: DueQuotationRow) => `${quotationCode(quotation.id)} (${quotation.client_name})`;

const messageOf = (digest: RecipientDigest): { title: string; body: string; url: string } => {
  const [first] = digest.quotations;
  if (digest.quotations.length === 1 && first) {
    return {
      title: "Cotización por vencer",
      body: `${describe(first)}: hoy es su último día. Si no la aceptan hoy, mañana pasa a Vencida.`,
      url: `/cotizaciones?abrir=${first.id}`,
    };
  }
  const listed = digest.quotations.slice(0, MAX_CODES_IN_MESSAGE).map(describe).join(", ");
  const more = digest.quotations.length > MAX_CODES_IN_MESSAGE ? ` y ${digest.quotations.length - MAX_CODES_IN_MESSAGE} más` : "";
  return {
    title: `${digest.quotations.length} cotizaciones por vencer`,
    body: `Hoy es el último día de ${listed}${more}. Si no las aceptan hoy, mañana pasan a Vencidas.`,
    url: "/cotizaciones",
  };
};

export const notifyExpiringQuotations = async ({ now = new Date() }: { now?: Date } = {}): Promise<ExpiryAlertJobResult> => {
  const { date: today, time } = utcToBusinessParts(now);
  if (time < ALERT_FROM_TIME) return { quotations: 0, notified: 0, pushed: 0, skipped_before_hours: true };

  // Reminders y marca de "avisado" juntos: si algo falla, no queda una
  // cotización marcada sin su aviso (y el próximo tick lo reintenta).
  const { digests, dueCount } = await DataBase.instance.sequelize.transaction(async (transaction) => {
    // FOR UPDATE: si dos ticks se cruzan, el segundo espera y ya las ve avisadas.
    const due = (await DataBase.instance.sequelize.query(
      `SELECT q.id, q.company_id, q.business_unit_id, c.name AS client_name
       FROM quotation q
       INNER JOIN client c ON c.id = q.client_id
       WHERE q.status = 'pending' AND q.is_deleted = false AND q.total_paid = 0
         AND q.valid_until = :today
         AND (q.expiry_alert_sent_for IS NULL OR q.expiry_alert_sent_for <> q.valid_until)
         AND q.company_id NOT IN (SELECT pc.id FROM company pc WHERE pc.is_practice = true)
         AND ${ALERT_ENABLED_SQL}
       ORDER BY q.company_id, q.id
       LIMIT ${MAX_QUOTATIONS_PER_RUN}
       FOR UPDATE`,
      {
        type: QueryTypes.SELECT,
        replacements: { today, category: QUOTATION_CONFIG_CATEGORY, alertCode: EXPIRY_ALERT_CODE },
        transaction,
      }
    )) as DueQuotationRow[];
    if (due.length === 0) return { digests: [], dueCount: 0 };

    const recipients = (await DataBase.instance.sequelize.query(
      `SELECT DISTINCT u.id, u.company_id, u.business_unit_id
       FROM \`user\` u
       INNER JOIN user_role ur ON ur.user_id = u.id
       INNER JOIN role r ON r.id = ur.role_id AND r.status = true
       INNER JOIN roles_resources rr ON rr.role_id = r.id
       INNER JOIN resources res ON res.id = rr.resource_id AND res.active = true AND res.code = :code
       WHERE u.company_id IN (:companyIds) AND u.is_deleted = false AND u.status = true`,
      {
        type: QueryTypes.SELECT,
        replacements: { code: RECIPIENT_BUTTON_CODE, companyIds: [...new Set(due.map((row) => Number(row.company_id)))] },
        transaction,
      }
    )) as RecipientRow[];

    const built = buildDigests(due, recipients);
    const stamp = nowUtc();

    // Se marcan todas (aunque una tienda no tenga a nadie que avisar): no se
    // vuelve a buscar a quién avisar cada 10 minutos durante todo el día.
    await DataBase.instance.sequelize.query(
      "UPDATE quotation SET expiry_alert_sent_for = valid_until WHERE id IN (:ids)",
      { replacements: { ids: due.map((row) => Number(row.id)) }, transaction }
    );

    await DataBase.instance.reminder.bulkCreate(
      built.map((digest) => {
        const message = messageOf(digest);
        return {
          id: 0,
          company_id: digest.companyId,
          recipient_user_id: digest.userId,
          title: message.title,
          message: message.body.slice(0, 500),
          remind_at: stamp,
          read_at: null,
          is_deleted: false,
          created_by: digest.userId,
          created_at: stamp,
          updated_by: digest.userId,
          updated_at: stamp,
        };
      }),
      { transaction }
    );

    await DataBase.instance.quotation_event.bulkCreate(
      due.map((quotation) => {
        const reached = built.filter((digest) => digest.quotations.some((item) => item.id === quotation.id)).length;
        return {
          id: 0,
          quotation_id: Number(quotation.id),
          action: "expiry_alert_sent" as const,
          description:
            reached > 0
              ? `Aviso de último día de vigencia enviado a ${reached} persona(s) del equipo`
              : "Último día de vigencia: no hay nadie en la tienda que maneje cotizaciones para avisarle",
          created_by: null,
          created_at: stamp,
        };
      }),
      { transaction }
    );

    return { digests: built, dueCount: due.length };
  });

  // El teléfono va después de confirmar: si el envío falla, el aviso igual
  // quedó en la campana y no se repite.
  let pushed = 0;
  for (const digest of digests) {
    try {
      const result = await sendPushToUsers([digest.userId], { ...messageOf(digest), tag: `quote-expiry-${today}` });
      pushed += result.sent;
    } catch (error: unknown) {
      console.error("[push] No se pudo avisar el vencimiento de cotizaciones al usuario", digest.userId, error);
    }
  }

  return { quotations: dueCount, notified: digests.length, pushed, skipped_before_hours: false };
};
