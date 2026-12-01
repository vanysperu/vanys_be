import { authedRequest, login } from "./helpers/apiClient";
import { createCashClosingTestCompany, createPurchaseOrderFixture, createQuotationFixture, type CashClosingTestCompany } from "./helpers/fixtures";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };

const todayLima = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());

interface ThirdParty {
  accounts: string[];
  sales_amount: number;
  sales_igv: number;
  purchases_amount: number;
  purchases_igv: number;
}

/**
 * Pedido del usuario (30-nov): Grulla Azul cobró un tiempo en la cuenta de BEQ
 * (otra empresa); eso lo facturó BEQ y ese IGV lo pagó BEQ. Una cuenta de pago
 * marcada "de otra empresa" (is_third_party) no cuenta para el IGV estimado.
 * Escenario (cotizaciones de 250 + IGV = 295):
 *  - A: cobrado 118 (IGV 18) SOLO en la cuenta de otra empresa + compra con factura 59 (IGV 9) → no cuenta nada.
 *  - B: cobrado 236 (IGV 36) en una cuenta propia + compra con factura 59 (IGV 9) → cuenta.
 * IGV a pagar = 36 − 9 = 27. Sin la marca, 54 − 18 = 36. Empresa desechable.
 */
describe("IGV: cuentas de otra empresa no cuentan", () => {
  let superToken: string;
  let ctx: CashClosingTestCompany;
  let thirdPartyId: number;
  const today = todayLima();
  const period = today.slice(0, 7);
  const admin = () => authedRequest(ctx.admin.token);

  const createAccount = async (name: string, ref1: string, extra: object = {}) => {
    const res = await admin().post("/variable_general/create", { category: "payment_account", title: "Cuenta de pago", prefix_id: "bank", name, ref1, ...extra });
    expect(res.status).toBe(200);
    return res.body.data as { id: number; is_third_party: boolean };
  };

  // Una cotización con IGV, un cobro en la cuenta dada y una compra con factura de 59.
  const quotationWithPaymentAndPurchase = async (amount: number, accountId: number) => {
    const fixture = await createQuotationFixture(ctx.admin.token, ctx.companyId);
    expect((await admin().put(`/quotation/update/${fixture.quotationId}`, { includes_igv: true })).status).toBe(200);
    const payment = await admin().post(`/quotation/${fixture.quotationId}/payments`, {
      amount,
      method: "transfer",
      paid_at: today,
      payment_account_id: accountId,
      operation_number: `OP${fixture.quotationId}`,
    });
    expect(payment.status).toBe(201);
    const { itemId } = await createPurchaseOrderFixture(ctx.admin.token, ctx.companyId, ctx.admin.userId, fixture.quotationId, fixture.quotationItemId, 10);
    const purchase = await admin().post(`/purchase-order/item/${itemId}/purchases`, {
      quantity: 10,
      amount: 59,
      funding_source: "company",
      has_invoice: true,
      spent_at: today,
    });
    expect(purchase.status).toBe(201);
  };

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);
    const thirdParty = await createAccount("Cuenta de BEQ (prueba)", "1917000970067", { is_third_party: true });
    expect(thirdParty.is_third_party).toBe(true);
    thirdPartyId = thirdParty.id;
    const own = await createAccount("Cuenta propia (prueba)", "1938029467025");
    expect(own.is_third_party).toBe(false);
    await quotationWithPaymentAndPurchase(118, thirdPartyId);
    await quotationWithPaymentAndPurchase(236, own.id);
  }, 120_000);

  afterAll(async () => {
    if (ctx?.companyId) await authedRequest(superToken).put(`/company/disable/${ctx.companyId}`);
  });

  it("el resumen del mes no cuenta lo cobrado ni lo comprado por la cuenta de otra empresa", async () => {
    const res = await admin().get(`/cash-movement/month-summary?period=${period}`);
    expect(res.status).toBe(200);
    expect(res.body.data.igv_sales).toBe(36);
    expect(res.body.data.igv_purchases).toBe(9);
    expect(res.body.data.igv_payable).toBe(27);
  });

  it("el detalle lo muestra aparte, con los mismos totales del resumen", async () => {
    const res = await admin().get(`/cash-movement/igv-breakdown?period=${period}`);
    expect(res.status).toBe(200);
    const data = res.body.data as { sales: { lines: unknown[]; total_igv: number }; purchases: { lines: unknown[]; total_igv: number }; igv_payable: number; third_party: ThirdParty };
    expect(data.sales.lines).toHaveLength(1);
    expect(data.sales.total_igv).toBe(36);
    expect(data.purchases.lines).toHaveLength(1);
    expect(data.purchases.total_igv).toBe(9);
    expect(data.igv_payable).toBe(27);
    expect(data.third_party).toEqual({
      accounts: ["Cuenta de BEQ (prueba)"],
      sales_amount: 118,
      sales_igv: 18,
      purchases_amount: 59,
      purchases_igv: 9,
    });
  });

  it("al quitar la marca (aunque la cuenta esté deshabilitada) todo vuelve a contar", async () => {
    // Deshabilitada como la cuenta de BEQ en producción: se puede seguir editando.
    expect((await admin().put(`/variable_general/disable/${thirdPartyId}`)).status).toBe(200);
    expect((await admin().put(`/variable_general/update/${thirdPartyId}`, { is_third_party: false })).status).toBe(200);
    const res = await admin().get(`/cash-movement/month-summary?period=${period}`);
    expect(res.body.data.igv_sales).toBe(54);
    expect(res.body.data.igv_purchases).toBe(18);
    expect(res.body.data.igv_payable).toBe(36);
    // Y se vuelve a marcar.
    expect((await admin().put(`/variable_general/update/${thirdPartyId}`, { is_third_party: true })).status).toBe(200);
    const again = await admin().get(`/cash-movement/month-summary?period=${period}`);
    expect(again.body.data.igv_payable).toBe(27);
  });

  it("la marca solo aplica a cuentas de pago", async () => {
    const res = await admin().post("/variable_general/create", {
      category: "product_category",
      title: "Categoría",
      prefix_id: "cat",
      name: `Categoría QA ${Date.now()}`,
      is_third_party: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.is_third_party).toBe(false);
  });
});
