import { authedRequest, login } from "./helpers/apiClient";
import { createCashClosingTestCompany, createQuotationFixture, type CashClosingTestCompany } from "./helpers/fixtures";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };

interface GrowthMonth {
  period: string;
  income: number;
  expenses: number;
  quotation_expenses: number;
  other_expenses: number;
  result: number;
  igv_payable: number;
  net_after_igv: number;
  won: number;
}

const shiftMonth = (period: string, months: number): string => {
  const [year = 0, month = 1] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
};

/**
 * Gráfica de crecimiento de Estadísticas (pedido del usuario, 02-dic): entradas,
 * egresos (y su desglose), resultado, ganancia neta y ventas ganadas mes a mes,
 * con los MISMOS números que el resumen del mes de Caja. Empresa desechable.
 */
describe("Estadísticas: crecimiento mes a mes", () => {
  let ctx: CashClosingTestCompany;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
  const period = today.slice(0, 7);

  const admin = () => authedRequest(ctx.admin.token);

  beforeAll(async () => {
    const superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);

    const { quotationId } = await createQuotationFixture(ctx.admin.token, ctx.companyId);
    expect((await admin().post(`/quotation/${quotationId}/payments`, { amount: 150, method: "cash", paid_at: today })).status).toBe(201);
    const expense = await admin().post(`/quotation/${quotationId}/expenses`, { description: "Tinta", amount: 40, spent_at: today });
    expect([200, 201]).toContain(expense.status);
    const movement = await admin().post("/cash-movement/create", {
      direction: "expense",
      category: "otro_egreso",
      amount: 25,
      description: "Luz del local",
      occurred_at: today,
    });
    expect(movement.status).toBe(201);
  }, 180_000);

  it("por defecto trae los últimos 12 meses y el actual cuadra con el resumen de Caja", async () => {
    const res = await admin().get("/statistics/growth");
    expect(res.status).toBe(200);
    const months = res.body.data.months as GrowthMonth[];
    expect(months).toHaveLength(12);
    expect(months[0]?.period).toBe(shiftMonth(period, -11));
    const current = months[11] as GrowthMonth;
    expect(current.period).toBe(period);
    expect(current).toMatchObject({ income: 150, expenses: 65, quotation_expenses: 40, other_expenses: 25, result: 85 });
    expect(current.won).toBeGreaterThan(0);
    // Los meses sin movimiento vienen en cero (la línea no salta).
    expect(months[0]).toMatchObject({ income: 0, expenses: 0, result: 0, net_after_igv: 0 });

    const summary = (await admin().get(`/cash-movement/month-summary?period=${period}`)).body.data as Record<string, number>;
    expect(current.income).toBe(summary.income);
    expect(current.expenses).toBe(summary.expenses);
    expect(current.result).toBe(summary.result);
    expect(current.net_after_igv).toBe(summary.net_after_igv);
  });

  it("acepta un rango propio de hasta 5 años y valida el formato", async () => {
    const custom = await admin().get(`/statistics/growth?from=${shiftMonth(period, -59)}&to=${period}`);
    expect(custom.status).toBe(200);
    expect(custom.body.data.months).toHaveLength(60);

    for (const query of [
      `from=${shiftMonth(period, -60)}&to=${period}`,
      `from=${period}&to=${shiftMonth(period, -1)}`,
      `from=2026-13&to=${period}`,
      `from=${period}`,
    ]) {
      expect((await admin().get(`/statistics/growth?${query}`)).status).toBe(400);
    }
  });

  it("es de quien ve Estadísticas: el Gestor no entra", async () => {
    expect((await authedRequest(ctx.gestor.token).get("/statistics/growth")).status).toBe(403);
  });
});
