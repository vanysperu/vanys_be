import { QueryTypes, Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import {
  addDaysToDateOnly,
  formatDateOnlyEsPe,
  nowUtc,
  toDateOnlyString,
  todayInBusinessTz,
} from "../../../../../utils/dateUtils";
import { VariableGeneralModel } from "../../../variable_general/models/variable_general.model";
import {
  EXPIRY_ALERT_CODE,
  QUOTATION_CONFIG_CATEGORY,
  VALIDITY_DAYS_CODE,
  companyConfigRow,
  loadQuotationConfigRows,
  resolveQuotationSettings,
} from "../shared/quotation_validity";
import type { UpdateQuotationSettingsInput, UpdateQuotationSettingsResult } from "../../types/quotation_settings.types";

const CONFIG_TITLE = "Configuración de cotizaciones";
const DESCRIPTIONS: Record<string, string> = {
  [VALIDITY_DAYS_CODE]: "Días de vigencia de una cotización antes de vencer automáticamente si no fue aceptada",
  [EXPIRY_ALERT_CODE]: "Avisar el último día de vigencia de una cotización (true/false)",
};

interface PendingRow {
  id: number;
  valid_until: string | Date;
}

// Escribe el valor en la fila de la EMPRESA (nunca en la global). Si la
// empresa no tiene fila y el valor es igual al que ya rige (el estándar), no
// crea nada: así sigue al estándar si el Super Administrador lo cambia.
const saveCompanyValue = async (params: {
  rows: VariableGeneralModel[];
  code: string;
  value: string;
  currentValue: string;
  companyId: number;
  actorId: number;
  transaction: Transaction;
}): Promise<void> => {
  const { rows, code, value, currentValue, companyId, actorId, transaction } = params;
  const existing = companyConfigRow(rows, code, companyId);
  const now = nowUtc();

  if (existing) {
    if (existing.name === value) return;
    await DataBase.instance.variable_general.update(
      { name: value, updated_by: actorId, updated_at: now },
      { where: { id: existing.id }, transaction }
    );
    return;
  }
  if (value === currentValue) return;

  await DataBase.instance.variable_general.create(
    {
      category: QUOTATION_CONFIG_CATEGORY,
      title: CONFIG_TITLE,
      prefix_id: code,
      name: value,
      description: DESCRIPTIONS[code] ?? CONFIG_TITLE,
      ref1: "",
      ref2: "",
      company_id: companyId,
      created_by: actorId,
      updated_by: actorId,
    },
    { transaction }
  );
};

// Decisión del usuario (30-nov): al cambiar los días, las cotizaciones
// Pendientes sin pagos se recalculan. Se corre su vigencia la diferencia de
// días (de 5 a 10 → +5), así cada una conserva desde cuándo cuenta (su
// emisión, o el día en que volvió a Pendiente). Las que tienen pagos no se
// tocan: esas nunca se vencen solas. Cada una deja su línea en el historial.
const shiftPendingValidity = async (params: {
  companyId: number;
  previousDays: number;
  nextDays: number;
  actorId: number;
  transaction: Transaction;
}): Promise<{ recalculated: number; nowOverdue: number }> => {
  const { companyId, previousDays, nextDays, actorId, transaction } = params;
  const shift = nextDays - previousDays;

  const pending = (await DataBase.instance.sequelize.query(
    `SELECT id, valid_until FROM quotation
     WHERE company_id = :companyId AND status = 'pending' AND total_paid = 0
       AND is_deleted = false AND valid_until IS NOT NULL
     FOR UPDATE`,
    { type: QueryTypes.SELECT, replacements: { companyId }, transaction }
  )) as PendingRow[];
  if (pending.length === 0) return { recalculated: 0, nowOverdue: 0 };

  const now = nowUtc();
  await DataBase.instance.sequelize.query(
    `UPDATE quotation SET valid_until = DATE_ADD(valid_until, INTERVAL :shift DAY), updated_by = :actorId, updated_at = :now
     WHERE id IN (:ids)`,
    { replacements: { shift, actorId, now, ids: pending.map((row) => row.id) }, transaction }
  );

  const today = todayInBusinessTz();
  const changes = pending.map((row) => {
    const before = toDateOnlyString(row.valid_until);
    return { id: Number(row.id), before, after: addDaysToDateOnly(before, shift) };
  });
  await DataBase.instance.quotation_event.bulkCreate(
    changes.map((change) => ({
      id: 0,
      quotation_id: change.id,
      action: "validity_changed" as const,
      description:
        `Vigencia recalculada (la empresa cambió de ${previousDays} a ${nextDays} días): ` +
        `válida hasta el ${formatDateOnlyEsPe(change.after)}, antes el ${formatDateOnlyEsPe(change.before)}`,
      created_by: actorId,
      created_at: now,
    })),
    { transaction }
  );

  return { recalculated: changes.length, nowOverdue: changes.filter((change) => change.after < today).length };
};

// PUT /quotation/settings. Todo en una transacción: los valores de la empresa
// y el recálculo de sus pendientes quedan juntos o no queda nada.
export const updateQuotationSettingsService = async (input: UpdateQuotationSettingsInput): Promise<UpdateQuotationSettingsResult> => {
  const { companyId, validityDays, expiryAlertEnabled, actorId } = input;

  return DataBase.instance.sequelize.transaction(async (transaction) => {
    // Un guardado a la vez por empresa: dos guardados simultáneos podrían
    // crear dos filas o correr la vigencia dos veces.
    await DataBase.instance.sequelize.query("SELECT id FROM company WHERE id = :companyId FOR UPDATE", {
      replacements: { companyId },
      transaction,
    });

    const rows = await loadQuotationConfigRows(companyId, transaction);
    const before = resolveQuotationSettings(rows, companyId);

    await saveCompanyValue({
      rows,
      code: VALIDITY_DAYS_CODE,
      value: String(validityDays),
      currentValue: String(before.validity_days),
      companyId,
      actorId,
      transaction,
    });
    await saveCompanyValue({
      rows,
      code: EXPIRY_ALERT_CODE,
      value: String(expiryAlertEnabled),
      currentValue: String(before.expiry_alert_enabled),
      companyId,
      actorId,
      transaction,
    });

    const shifted =
      validityDays === before.validity_days
        ? { recalculated: 0, nowOverdue: 0 }
        : await shiftPendingValidity({ companyId, previousDays: before.validity_days, nextDays: validityDays, actorId, transaction });

    const settings = resolveQuotationSettings(await loadQuotationConfigRows(companyId, transaction), companyId);
    return { settings, recalculated: shifted.recalculated, now_overdue: shifted.nowOverdue };
  });
};
