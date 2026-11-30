import request from "supertest";
import { authedRequest, BASE_URL, login, wordStamp } from "./helpers/apiClient";
import { queryRows } from "./helpers/db";
import { createCashClosingTestCompany, createPurchaseOrderFixture, type CashClosingTestCompany } from "./helpers/fixtures";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

/**
 * "No se consiguió la factura" (pedido del usuario, 29-nov): una compra de la
 * bandeja "Compras sin factura", o una factura de compra sin archivo ("Falta
 * subir"), pasan a "No lleva factura" y dejan de sumar al IGV de compras. Con
 * archivo no se puede. Alcance de empresa y tienda como el resto del módulo.
 * Empresas desechables: nunca usa las cuentas QA del equipo.
 */
describe("No se consiguió la factura", () => {
  let superToken: string;
  let ctx: CashClosingTestCompany;
  let otherCtx: CashClosingTestCompany;
  const period = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date()).slice(0, 7);

  const admin = () => authedRequest(ctx.admin.token);
  const gestor = () => authedRequest(ctx.gestor.token);

  // Cotización aceptada en la tienda de la empresa + orden de compra del gestor.
  const createOrder = async () => {
    const stamp = wordStamp();
    const client = await admin().post("/client/create", { company_id: ctx.companyId, name: `ClienteNoFac${stamp}` });
    const product = await admin().post("/product/create", { company_id: ctx.companyId, name: `ProductoNoFac${stamp}`, price_unit: 20 });
    const quotation = await admin().post("/quotation/create", {
      company_id: ctx.companyId,
      business_unit_id: ctx.storeId,
      client_id: client.body.data.id,
      items: [{ product_id: product.body.data.id, quantity: 10, pricing_mode: "unit" }],
    });
    const quotationId: number = quotation.body.data.id;
    expect((await admin().put(`/quotation/status/${quotationId}`, { status: "accepted" })).status).toBe(200);
    const detail = await admin().get(`/quotation/find/${quotationId}`);
    const { itemId } = await createPurchaseOrderFixture(ctx.admin.token, ctx.companyId, ctx.gestor.userId, quotationId, detail.body.data.items[0].id, 10);
    return { quotationId, itemId };
  };

  const buy = (itemId: number, body: object) =>
    gestor().post(`/purchase-order/item/${itemId}/purchases`, { quantity: 2, amount: 59, funding_source: "company", ...body });

  const statusOf = async (purchaseId: number) =>
    (await queryRows<{ invoice_status: string }>("SELECT invoice_status FROM purchase_order_item_purchase WHERE id = ?", [purchaseId]))[0]?.invoice_status;

  const igvPurchases = async (): Promise<number> =>
    Number((await admin().get(`/cash-movement/month-summary?period=${period}`)).body.data.igv_purchases);

  const eventsOf = async (quotationId: number): Promise<{ action: string; description: string }[]> =>
    (await admin().get(`/quotation/find/${quotationId}`)).body.data.events;

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);
    otherCtx = await createCashClosingTestCompany(superToken);
  }, 120_000);

  afterAll(async () => {
    for (const company of [ctx, otherCtx]) {
      if (company?.companyId) await authedRequest(superToken).put(`/company/disable/${company.companyId}`);
    }
  });

  it("una compra de la bandeja: sale de la lista, queda sin factura y en el historial", async () => {
    const order = await createOrder();
    const purchase = await buy(order.itemId, { invoice_pending: true });
    expect(purchase.status).toBe(201);
    const purchaseId: number = purchase.body.data.id;
    expect(await statusOf(purchaseId)).toBe("pending");

    // Otra empresa no la ve (como si no existiera).
    const foreign = await authedRequest(otherCtx.admin.token).put(`/invoice/pending-purchases/${purchaseId}/not-obtained`);
    expect(foreign.status).toBe(404);

    const res = await gestor().put(`/invoice/pending-purchases/${purchaseId}/not-obtained`);
    expect(res.status).toBe(200);
    expect(await statusOf(purchaseId)).toBe("not_required");
    const tray = await gestor().get("/invoice/pending-purchases?limit=100");
    expect(tray.body.data.data.some((row: { purchase_id: number }) => row.purchase_id === purchaseId)).toBe(false);

    // Ya no espera factura: no se puede repetir.
    const again = await gestor().put(`/invoice/pending-purchases/${purchaseId}/not-obtained`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("PURCHASE_NOT_PENDING");

    const events = await eventsOf(order.quotationId);
    expect(events.some((event) => event.action === "purchase_invoice_not_obtained")).toBe(true);
  }, 120_000);

  it("una factura sin archivo: se quita, su compra queda sin factura y deja de sumar al IGV", async () => {
    const order = await createOrder();
    const igvBefore = await igvPurchases();
    const purchase = await buy(order.itemId, { has_invoice: true });
    expect(purchase.status).toBe(201);
    const invoiceId: number = purchase.body.data.invoice_id;
    expect(invoiceId).toBeGreaterThan(0);
    // 59 con 18 % incluido = 9 de IGV de compras.
    expect(await igvPurchases()).toBe(igvBefore + 9);

    const res = await admin().put(`/invoice/${invoiceId}/not-obtained`);
    expect(res.status).toBe(200);
    expect(res.body.data.purchases).toBe(1);
    expect(await statusOf(purchase.body.data.id)).toBe("not_required");
    expect(await igvPurchases()).toBe(igvBefore);
    const left = await queryRows<{ id: number }>("SELECT id FROM invoice WHERE id = ?", [invoiceId]);
    expect(left).toHaveLength(0);
    const events = await eventsOf(order.quotationId);
    expect(events.some((event) => event.action === "purchase_invoice_not_obtained")).toBe(true);
  }, 120_000);

  it("una factura con archivo no se puede marcar: el documento existe", async () => {
    const order = await createOrder();
    const purchase = await buy(order.itemId, { has_invoice: true });
    const invoiceId: number = purchase.body.data.invoice_id;
    const upload = await request(BASE_URL)
      .post(`/api/invoice/${invoiceId}/file`)
      .set("Authorization", `Bearer ${ctx.admin.token}`)
      .attach("file", PNG_1X1, { filename: "factura.png", contentType: "image/png" });
    expect(upload.status).toBe(200);

    const res = await admin().put(`/invoice/${invoiceId}/not-obtained`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("INVOICE_HAS_FILE");
    expect(await statusOf(purchase.body.data.id)).toBe("linked");
  }, 120_000);
});
