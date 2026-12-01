import request from "supertest";
import { authedRequest, BASE_URL, login, wordStamp } from "./helpers/apiClient";
import { queryRows } from "./helpers/db";
import { createCashClosingTestCompany, createPurchaseOrderFixture, type CashClosingTestCompany } from "./helpers/fixtures";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

interface InvoiceRow {
  id: number;
  quotation_code: string | null;
  counts_for_igv: boolean;
  has_file: boolean;
  general_expense: { source: string; id: number; description: string | null; amount: number; worker_name: string | null } | null;
}

/**
 * Facturas de gastos generales (pedido del usuario, 30-nov): "ingresé una
 * deuda de personal (una cena con inversionistas, se pidió factura) y no me
 * dio opción de colocarle factura". Una deuda manual a un trabajador o un
 * egreso manual de Caja llevan su factura de compra, sin cotización, y se
 * elige en cada una si su IGV cuenta para el IGV de compras de Caja.
 * Empresa desechable: nunca usa las cuentas QA del equipo.
 */
describe("Facturas de gastos generales", () => {
  let superToken: string;
  let ctx: CashClosingTestCompany;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
  const period = today.slice(0, 7);

  const admin = () => authedRequest(ctx.admin.token);
  const gestor = () => authedRequest(ctx.gestor.token);

  const igvPurchases = async (): Promise<number> =>
    Number((await admin().get(`/cash-movement/month-summary?period=${period}`)).body.data.igv_purchases);

  const manualDebt = async (amount: number, description: string): Promise<number> => {
    const res = await admin().post("/employee-debt/create", {
      user_id: ctx.gestor.userId,
      description,
      category: "pago_servicios",
      amount,
      incurred_at: today,
      business_unit_id: ctx.storeId,
    });
    expect(res.status).toBe(201);
    return res.body.data.id as number;
  };

  const cashMovement = async (direction: "income" | "expense", amount: number): Promise<number> => {
    const res = await admin().post("/cash-movement/create", {
      direction,
      category: direction === "expense" ? "otro_egreso" : "otro_ingreso",
      amount,
      description: `Gasto general ${wordStamp().slice(0, 6)}`,
      occurred_at: today,
    });
    expect(res.status).toBe(201);
    return res.body.data.id as number;
  };

  const registerInvoice = (body: Record<string, unknown>, api = admin()) => api.post("/invoice/general-expense", body);

  const invoiceById = async (id: number): Promise<InvoiceRow | undefined> => {
    const list = await admin().get("/invoice/list?type=purchase&page=1&limit=100");
    expect(list.status).toBe(200);
    return (list.body.data.data as InvoiceRow[]).find((row) => row.id === id);
  };

  const debtInvoiceOf = async (debtId: number): Promise<{ id: number; has_file: boolean } | null | undefined> => {
    const detail = await admin().get(`/employee-debt/detail?userId=${ctx.gestor.userId}&status=all&page=1&limit=100`);
    expect(detail.status).toBe(200);
    return (detail.body.data.data as { id: number; invoice: { id: number; has_file: boolean } | null }[]).find((row) => row.id === debtId)?.invoice;
  };

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);
  }, 300_000);

  afterAll(async () => {
    if (ctx?.companyId) await authedRequest(superToken).put(`/company/disable/${ctx.companyId}`);
  });

  it("deuda manual (la cena): su factura cuenta para el IGV, sale en Facturas y en la deuda", async () => {
    const before = await igvPurchases();
    const debtId = await manualDebt(118, "Cena con inversionistas");

    const res = await registerInvoice({ source: "employee_debt", source_id: debtId, series_number: "f001 - 77", total: 118 });
    expect(res.status).toBe(201);
    const invoiceId: number = res.body.data.invoice_id;

    // 118 con 18 % de IGV adentro: 18.
    expect(await igvPurchases()).toBe(before + 18);
    const breakdown = await admin().get(`/cash-movement/igv-breakdown?period=${period}`);
    const line = (breakdown.body.data.purchases.lines as { invoice_id: number; general_expense: boolean; products: string[]; igv: number }[]).find(
      (item) => item.invoice_id === invoiceId
    );
    expect(line).toMatchObject({ general_expense: true, products: ["Cena con inversionistas"], igv: 18 });

    const invoice = await invoiceById(invoiceId);
    expect(invoice).toMatchObject({ quotation_code: null, counts_for_igv: true, has_file: false });
    expect(invoice?.general_expense).toMatchObject({ source: "employee_debt", id: debtId, description: "Cena con inversionistas", amount: 118 });
    expect(invoice?.general_expense?.worker_name).toBeTruthy();
    expect(await debtInvoiceOf(debtId)).toEqual({ id: invoiceId, has_file: false, series_number: "F001-77" });

    // Un gasto, una factura.
    const again = await registerInvoice({ source: "employee_debt", source_id: debtId });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("EXPENSE_ALREADY_INVOICED");
  }, 120_000);

  it("egreso de Caja: la factura puede no contar para el IGV y cambiarse después", async () => {
    const movementId = await cashMovement("expense", 59);
    const before = await igvPurchases();

    const res = await registerInvoice({ source: "cash_movement", source_id: movementId, counts_for_igv: false });
    expect(res.status).toBe(201);
    const invoiceId: number = res.body.data.invoice_id;
    expect(await igvPurchases()).toBe(before);

    const toggled = await admin().put(`/invoice/${invoiceId}/details`, { counts_for_igv: true });
    expect(toggled.status).toBe(200);
    expect(await igvPurchases()).toBe(before + 9);
    expect((await invoiceById(invoiceId))?.counts_for_igv).toBe(true);

    // Caja muestra la factura en la fila del egreso.
    const cash = await admin().get(`/cash-movement/list?page=1&limit=100&dateFrom=${today}&dateTo=${today}`);
    const row = (cash.body.data.data as { source: string; source_id: number; general_invoice: { id: number } | null }[]).find(
      (item) => item.source === "manual" && item.source_id === movementId
    );
    expect(row?.general_invoice?.id).toBe(invoiceId);

    // El Gestor (atado a su tienda) no toca un egreso sin tienda: como si no existiera.
    const otherMovement = await cashMovement("expense", 20);
    const fromGestor = await registerInvoice({ source: "cash_movement", source_id: otherMovement }, gestor());
    expect(fromGestor.status).toBe(404);
  }, 120_000);

  it("solo gastos generales vigentes; el IGV de una factura de compra no se elige", async () => {
    const income = await cashMovement("income", 30);
    const notExpense = await registerInvoice({ source: "cash_movement", source_id: income });
    expect(notExpense.status).toBe(409);
    expect(notExpense.body.code).toBe("EXPENSE_NOT_GENERAL");

    const cancelledDebt = await manualDebt(40, "Taxi anulado");
    expect((await admin().put(`/employee-debt/disable/${cancelledDebt}`)).status).toBe(200);
    const cancelled = await registerInvoice({ source: "employee_debt", source_id: cancelledDebt });
    expect(cancelled.status).toBe(409);
    expect(cancelled.body.code).toBe("EXPENSE_CANCELLED");

    expect((await registerInvoice({ source: "employee_debt", source_id: 999999999 })).status).toBe(404);
    expect((await registerInvoice({ source: "otra_cosa", source_id: 1 })).status).toBe(400);

    // Una factura de compra de una orden: siempre cuenta, y no acepta el flag.
    const stamp = wordStamp();
    const client = await admin().post("/client/create", { company_id: ctx.companyId, name: `ClienteGasto${stamp}` });
    const product = await admin().post("/product/create", { company_id: ctx.companyId, name: `ProductoGasto${stamp}`, price_unit: 20 });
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
    const purchase = await gestor().post(`/purchase-order/item/${itemId}/purchases`, { quantity: 2, amount: 59, funding_source: "company", has_invoice: true });
    expect(purchase.status).toBe(201);
    const purchaseInvoiceId: number = purchase.body.data.invoice_id;
    const flag = await admin().put(`/invoice/${purchaseInvoiceId}/details`, { counts_for_igv: false });
    expect(flag.status).toBe(400);
    expect(flag.body.code).toBe("IGV_FLAG_ONLY_GENERAL");

    // Una factura de gasto general no recibe compras ni sale como candidata.
    const debtId = await manualDebt(30, "Almuerzo de trabajo");
    const general = await registerInvoice({ source: "employee_debt", source_id: debtId });
    expect(general.status).toBe(201);
    const candidates = await gestor().get(`/invoice/purchase-candidates?itemId=${itemId}`);
    expect(candidates.status).toBe(200);
    expect((candidates.body.data as { id: number }[]).some((row) => row.id === general.body.data.invoice_id)).toBe(false);
    const linked = await gestor().post(`/purchase-order/item/${itemId}/purchases`, {
      quantity: 1,
      amount: 10,
      funding_source: "company",
      has_invoice: true,
      invoice_id: general.body.data.invoice_id,
    });
    expect(linked.status).toBe(400);
    expect(linked.body.code).toBe("INVOICE_NOT_LINKABLE");
  }, 180_000);

  it("'No se consiguió la factura' la borra y el gasto queda sin factura", async () => {
    const debtId = await manualDebt(59, "Movilidad sin factura");
    const before = await igvPurchases();
    const invoiceId: number = (await registerInvoice({ source: "employee_debt", source_id: debtId })).body.data.invoice_id;
    expect(await igvPurchases()).toBe(before + 9);

    const res = await admin().put(`/invoice/${invoiceId}/not-obtained`);
    expect(res.status).toBe(200);
    expect(await queryRows("SELECT id FROM invoice WHERE id = ?", [invoiceId])).toHaveLength(0);
    expect(await debtInvoiceOf(debtId)).toBeNull();
    expect(await igvPurchases()).toBe(before);
  }, 120_000);

  it("al anular el gasto: sin archivo la factura se borra; con archivo se queda y deja de contar", async () => {
    const withoutFile = await cashMovement("expense", 118);
    const invoiceWithoutFile: number = (await registerInvoice({ source: "cash_movement", source_id: withoutFile })).body.data.invoice_id;
    expect((await admin().put(`/cash-movement/disable/${withoutFile}`)).status).toBe(200);
    expect(await queryRows("SELECT id FROM invoice WHERE id = ?", [invoiceWithoutFile])).toHaveLength(0);

    const debtId = await manualDebt(236, "Cena con proveedor");
    const before = await igvPurchases();
    const upload = await request(BASE_URL)
      .post("/api/invoice/general-expense")
      .set("Authorization", `Bearer ${ctx.admin.token}`)
      .field("source", "employee_debt")
      .field("source_id", String(debtId))
      .field("series_number", "E001-9")
      .attach("file", PNG_1X1, { filename: "factura.png", contentType: "image/png" });
    expect(upload.status).toBe(201);
    expect(upload.body.data.file_uploaded).toBe(true);
    const invoiceId: number = upload.body.data.invoice_id;
    expect(await igvPurchases()).toBe(before + 36);

    expect((await admin().put(`/employee-debt/disable/${debtId}`)).status).toBe(200);
    const kept = await invoiceById(invoiceId);
    expect(kept).toMatchObject({ has_file: true });
    expect(kept?.general_expense).toMatchObject({ cancelled: true });
    expect(await igvPurchases()).toBe(before);
  }, 120_000);
});
