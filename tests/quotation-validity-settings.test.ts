import { authedRequest, login, wordStamp } from "./helpers/apiClient";
import { queryRows } from "./helpers/db";
import { createCashClosingTestCompany, createQuotationFixture, type CashClosingTestCompany } from "./helpers/fixtures";
import { notifyExpiringQuotations } from "../src/api/modules/quotation/services/jobs/notifyExpiringQuotations.job";
import { expireOverdueQuotations } from "../src/api/modules/quotation/services/jobs/expireQuotations.job";
import { addDaysToDateOnly, businessLocalToUtc, todayInBusinessTz } from "../src/utils/dateUtils";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };
const GESTOR_ROLE_ID = 6;

interface SettingsBody {
  company_id: number;
  validity_days: number;
  default_validity_days: number;
  uses_default: boolean;
  expiry_alert_enabled: boolean;
}

/**
 * Vigencia de las cotizaciones por empresa y aviso del último día (pedido del
 * usuario, 30-nov): "mejor que sea una configuración por empresa de en cuánto
 * tiempo vence una cotización" y "que también puedan activar una alerta de que
 * falta un día para que venza". Decisiones del usuario: al cambiar los días se
 * recalculan las Pendientes sin pagos; el aviso llega a todos los que manejan
 * cotizaciones en esa tienda. Empresas desechables: nunca las cuentas QA.
 */
describe("Vigencia de cotizaciones por empresa y aviso del último día", () => {
  let superToken: string;
  let ctx: CashClosingTestCompany;
  let other: CashClosingTestCompany;
  const today = todayInBusinessTz();

  const admin = () => authedRequest(ctx.admin.token);

  const validUntilOf = async (quotationId: number): Promise<string | null> => {
    const rows = await queryRows<{ valid_until: string | null }>(
      "SELECT DATE_FORMAT(valid_until, '%Y-%m-%d') AS valid_until FROM quotation WHERE id = ?",
      [quotationId]
    );
    return rows[0]?.valid_until ?? null;
  };

  // Las crea el administrador (el Gestor no da de alta productos ni técnicas).
  const pendingQuotation = async (company: CashClosingTestCompany): Promise<number> =>
    (await createQuotationFixture(company.admin.token, company.companyId, { accepted: false })).quotationId;

  const remindersOf = async (userId: number): Promise<{ title: string; message: string }[]> =>
    queryRows<{ title: string; message: string }>(
      "SELECT title, message FROM reminder WHERE recipient_user_id = ? AND title LIKE '%otizaci%por vencer' ORDER BY id",
      [userId]
    );

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);
    other = await createCashClosingTestCompany(superToken);
  }, 120_000);

  it("arranca con el estándar y solo un administrador lo ve o lo cambia", async () => {
    const res = await admin().get("/quotation/settings");
    expect(res.status).toBe(200);
    const settings = res.body.data as SettingsBody;
    expect(settings).toMatchObject({ company_id: ctx.companyId, uses_default: true, expiry_alert_enabled: false });
    expect(settings.validity_days).toBe(settings.default_validity_days);

    const gestor = authedRequest(ctx.gestor.token);
    expect((await gestor.get("/quotation/settings")).status).toBe(403);
    expect((await gestor.put("/quotation/settings", { validity_days: 9, expiry_alert_enabled: true })).status).toBe(403);
  });

  it("valida los días (1 a 365) y el aviso", async () => {
    for (const body of [
      { validity_days: 0, expiry_alert_enabled: false },
      { validity_days: 366, expiry_alert_enabled: false },
      { validity_days: "abc", expiry_alert_enabled: false },
      { validity_days: 2.5, expiry_alert_enabled: false },
      { validity_days: 5 },
      { expiry_alert_enabled: true },
    ]) {
      const res = await admin().put("/quotation/settings", body);
      expect(res.status).toBe(400);
    }
  });

  it("cambiar los días recalcula las Pendientes sin pagos (y nada más) y las nuevas usan los días nuevos", async () => {
    const before = (await admin().get("/quotation/settings")).body.data as SettingsBody;
    const pendingId = await pendingQuotation(ctx);
    const paidId = await pendingQuotation(ctx);
    const acceptedId = (await createQuotationFixture(ctx.admin.token, ctx.companyId)).quotationId;
    const otherCompanyId = await pendingQuotation(other);
    // Una Pendiente con un adelanto no se vence sola: no se recalcula.
    await queryRows("UPDATE quotation SET total_paid = 10 WHERE id = ?", [paidId]);

    const pendingBefore = await validUntilOf(pendingId);
    expect(pendingBefore).toBe(addDaysToDateOnly(today, before.validity_days));
    const untouchedBefore = {
      paid: await validUntilOf(paidId),
      accepted: await validUntilOf(acceptedId),
      otherCompany: await validUntilOf(otherCompanyId),
    };

    const nextDays = before.validity_days + 5;
    const saved = await admin().put("/quotation/settings", { validity_days: nextDays, expiry_alert_enabled: false });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ recalculated: 1, now_overdue: 0 });
    expect(saved.body.data.settings).toMatchObject({ validity_days: nextDays, uses_default: false, expiry_alert_enabled: false });

    expect(await validUntilOf(pendingId)).toBe(addDaysToDateOnly(pendingBefore ?? today, 5));
    expect({
      paid: await validUntilOf(paidId),
      accepted: await validUntilOf(acceptedId),
      otherCompany: await validUntilOf(otherCompanyId),
    }).toEqual(untouchedBefore);

    const events = await queryRows<{ description: string }>(
      "SELECT description FROM quotation_event WHERE quotation_id = ? AND action = 'validity_changed'",
      [pendingId]
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.description).toContain(`de ${before.validity_days} a ${nextDays} días`);

    // La empresa de al lado sigue con el estándar.
    expect(((await authedRequest(other.admin.token).get("/quotation/settings")).body.data as SettingsBody).uses_default).toBe(true);

    const fresh = await pendingQuotation(ctx);
    expect(await validUntilOf(fresh)).toBe(addDaysToDateOnly(today, nextDays));

    // Guardar lo mismo otra vez no corre nada.
    const again = await admin().put("/quotation/settings", { validity_days: nextDays, expiry_alert_enabled: false });
    expect(again.body.data).toMatchObject({ recalculated: 0, now_overdue: 0 });
  });

  it("acortar los días puede dejar una vencida: se avisa en la respuesta y el job la vence", async () => {
    await admin().put("/quotation/settings", { validity_days: 3, expiry_alert_enabled: false });
    const quotationId = await pendingQuotation(ctx);
    await queryRows("UPDATE quotation SET valid_until = ? WHERE id = ?", [addDaysToDateOnly(today, 1), quotationId]);

    const shortened = await admin().put("/quotation/settings", { validity_days: 1, expiry_alert_enabled: false });
    expect(shortened.status).toBe(200);
    expect(shortened.body.data.now_overdue).toBeGreaterThanOrEqual(1);
    expect(await validUntilOf(quotationId)).toBe(addDaysToDateOnly(today, -1));

    await expireOverdueQuotations();
    const status = await queryRows<{ status: string }>("SELECT status FROM quotation WHERE id = ?", [quotationId]);
    expect(status[0]?.status).toBe("expired");
  });

  it("el Super Administrador elige la empresa; un administrador no toca la de otra", async () => {
    const superApi = authedRequest(superToken);
    expect((await superApi.put("/quotation/settings", { validity_days: 7, expiry_alert_enabled: false })).status).toBe(400);

    const saved = await superApi.put("/quotation/settings", { company_id: other.companyId, validity_days: 7, expiry_alert_enabled: true });
    expect(saved.status).toBe(200);
    const read = await superApi.get(`/quotation/settings?companyId=${other.companyId}`);
    expect(read.body.data).toMatchObject({ company_id: other.companyId, validity_days: 7, expiry_alert_enabled: true });

    const intrusion = await admin().put("/quotation/settings", { company_id: other.companyId, validity_days: 30, expiry_alert_enabled: false });
    expect(intrusion.status).toBe(403);

    // Se deja como estaba para el resto de la suite.
    await superApi.put("/quotation/settings", { company_id: other.companyId, validity_days: 7, expiry_alert_enabled: false });
  });

  it("el último día de vigencia avisa una sola vez a los de la tienda, desde las 8 a. m.", async () => {
    const superApi = authedRequest(superToken);
    // Otra tienda de la misma empresa con su gestor: no debe recibir el aviso.
    const stamp = wordStamp().slice(0, 6);
    const otherStore = await superApi.post("/business-unit/create", { company_id: ctx.companyId, business_code: `QV-${stamp}` });
    expect(otherStore.status).toBe(201);
    const outsiderEmail = `vigencia.otra.${wordStamp()}@acme.test`;
    const outsider = await superApi.post("/user/create", {
      name: "Vigencia",
      paternal_lastname: "OtraTienda",
      document_type: 1,
      document_number: `${Date.now()}`.slice(-8),
      date_of_birth: "01/01/1990",
      email: outsiderEmail,
      status: true,
      gender: 4,
      company_id: ctx.companyId,
      business_unit_id: otherStore.body.data.id,
      roleIds: GESTOR_ROLE_ID,
    });
    expect(outsider.status).toBe(200);
    const outsiderId = (await queryRows<{ id: number }>("SELECT id FROM `user` WHERE email = ?", [outsiderEmail]))[0]?.id;

    await admin().put("/quotation/settings", { validity_days: 5, expiry_alert_enabled: true });
    const lastDayId = await pendingQuotation(ctx);
    const paidId = await pendingQuotation(ctx);
    // Las dos en la tienda del Gestor, en su último día de vigencia.
    await queryRows("UPDATE quotation SET valid_until = ?, expiry_alert_sent_for = NULL, business_unit_id = ? WHERE id IN (?, ?)", [
      today,
      ctx.storeId,
      lastDayId,
      paidId,
    ]);
    await queryRows("UPDATE quotation SET total_paid = 10 WHERE id = ?", [paidId]);
    // En la empresa de al lado el aviso está apagado.
    const quietId = await pendingQuotation(other);
    await queryRows("UPDATE quotation SET valid_until = ? WHERE id = ?", [today, quietId]);

    const early = await notifyExpiringQuotations({ now: businessLocalToUtc(today, "07:30") });
    expect(early).toMatchObject({ skipped_before_hours: true, notified: 0 });
    expect(await remindersOf(ctx.gestor.userId)).toHaveLength(0);

    await notifyExpiringQuotations({ now: businessLocalToUtc(today, "10:00") });
    const code = `COT-${String(lastDayId).padStart(4, "0")}`;
    for (const userId of [ctx.gestor.userId, ctx.storeAdmin.userId, ctx.admin.userId]) {
      const reminders = await remindersOf(userId);
      expect(reminders).toHaveLength(1);
      expect(reminders[0]?.title).toBe("Cotización por vencer");
      expect(reminders[0]?.message).toContain(code);
      expect(reminders[0]?.message).not.toContain(`COT-${String(paidId).padStart(4, "0")}`);
    }
    expect(await remindersOf(Number(outsiderId))).toHaveLength(0);
    expect(await remindersOf(other.admin.userId)).toHaveLength(0);

    const marked = await queryRows<{ sent_for: string | null }>(
      "SELECT DATE_FORMAT(expiry_alert_sent_for, '%Y-%m-%d') AS sent_for FROM quotation WHERE id = ?",
      [lastDayId]
    );
    expect(marked[0]?.sent_for).toBe(today);
    const event = await queryRows<{ description: string }>(
      "SELECT description FROM quotation_event WHERE quotation_id = ? AND action = 'expiry_alert_sent'",
      [lastDayId]
    );
    expect(event[0]?.description).toContain("3 persona(s)");

    // El siguiente tick no repite el aviso.
    await notifyExpiringQuotations({ now: businessLocalToUtc(today, "10:10") });
    expect(await remindersOf(ctx.gestor.userId)).toHaveLength(1);

    // Apagado, no avisa aunque haya otra en su último día.
    await admin().put("/quotation/settings", { validity_days: 5, expiry_alert_enabled: false });
    const silentId = await pendingQuotation(ctx);
    await queryRows("UPDATE quotation SET valid_until = ?, business_unit_id = ? WHERE id = ?", [today, ctx.storeId, silentId]);
    await notifyExpiringQuotations({ now: businessLocalToUtc(today, "11:00") });
    expect(await remindersOf(ctx.gestor.userId)).toHaveLength(1);
  });
});
