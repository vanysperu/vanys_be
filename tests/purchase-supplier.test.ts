import { authedRequest, login, wordStamp } from "./helpers/apiClient";
import { queryRows } from "./helpers/db";
import {
  createCashClosingTestCompany,
  createPurchaseOrderFixture,
  createQuotationFixture,
  type CashClosingTestCompany,
} from "./helpers/fixtures";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };

interface SupplierOption {
  id: number;
  name: string;
  trade_name: string | null;
  document_number: string | null;
}

interface PurchaseRow {
  id: number;
  supplier_id: number | null;
  supplier_name: string | null;
  invoice_id: number | null;
}

/**
 * Proveedor de cada compra de una orden de compra (pedido del usuario, 02-dic:
 * "cuando tiene una orden de compra también debes poder seleccionar a qué
 * proveedor le compraste"). Quien registra compras (Gestor) elige entre los
 * proveedores activos de la empresa de la orden sin ver el módulo Proveedores.
 * Empresas desechables.
 */
describe("Proveedor de las compras de una orden de compra", () => {
  let superToken: string;
  let ctx: CashClosingTestCompany;
  let other: CashClosingTestCompany;
  let itemId: number;
  let purchaseOrderId: number;
  const suppliers: Record<"main" | "second" | "disabled" | "foreign", number> = { main: 0, second: 0, disabled: 0, foreign: 0 };
  const stamp = wordStamp().slice(0, 8);

  const admin = () => authedRequest(ctx.admin.token);
  const gestor = () => authedRequest(ctx.gestor.token);

  const createSupplier = async (company: CashClosingTestCompany, name: string): Promise<number> => {
    const res = await authedRequest(company.admin.token).post("/supplier/create", { company_id: company.companyId, name });
    expect(res.status).toBe(201);
    return res.body.data.id as number;
  };

  const purchasesOfItem = async (): Promise<PurchaseRow[]> => {
    const detail = await admin().get(`/purchase-order/find/${purchaseOrderId}`);
    expect(detail.status).toBe(200);
    const item = (detail.body.data.items as { id: number; purchases: PurchaseRow[] }[]).find((row) => row.id === itemId);
    return item?.purchases ?? [];
  };

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);
    other = await createCashClosingTestCompany(superToken);

    suppliers.main = await createSupplier(ctx, `Distribuidora Uno ${stamp}`);
    suppliers.second = await createSupplier(ctx, `Importadora Dos ${stamp}`);
    suppliers.disabled = await createSupplier(ctx, `Proveedor Viejo ${stamp}`);
    expect((await admin().put(`/supplier/disable/${suppliers.disabled}`, {})).status).toBe(200);
    suppliers.foreign = await createSupplier(other, `Ajeno ${stamp}`);

    const { quotationId, quotationItemId } = await createQuotationFixture(ctx.admin.token, ctx.companyId);
    // La compra la registra el Gestor: la orden se le asigna a él.
    const order = await createPurchaseOrderFixture(ctx.admin.token, ctx.companyId, ctx.gestor.userId, quotationId, quotationItemId, 10);
    itemId = order.itemId;
    purchaseOrderId = order.purchaseOrderId;
  }, 180_000);

  it("el Gestor ve los proveedores activos de la empresa (sin datos de contacto) y no el módulo Proveedores", async () => {
    const res = await gestor().get(`/purchase-order/item/${itemId}/supplier-options?page=1&limit=100`);
    expect(res.status).toBe(200);
    const options = res.body.data.data as SupplierOption[];
    const ids = options.map((option) => option.id);
    expect(ids).toEqual(expect.arrayContaining([suppliers.main, suppliers.second]));
    expect(ids).not.toContain(suppliers.disabled);
    expect(ids).not.toContain(suppliers.foreign);
    expect(Object.keys(options[0] ?? {}).sort()).toEqual(["document_number", "id", "name", "trade_name"]);
    expect(res.body.data.meta).toMatchObject({ page: 1, limit: 100 });

    const search = await gestor().get(`/purchase-order/item/${itemId}/supplier-options?search=${encodeURIComponent("Importadora")}`);
    expect((search.body.data.data as SupplierOption[]).map((option) => option.id)).toEqual([suppliers.second]);

    // El catálogo de Proveedores sigue siendo de los administradores.
    expect((await gestor().get(`/supplier/list?page=1&limit=10`)).status).toBe(403);
    // Otra empresa no puede pedir los proveedores de esta orden.
    expect((await authedRequest(other.admin.token).get(`/purchase-order/item/${itemId}/supplier-options`)).status).toBe(403);
  });

  it("la compra guarda el proveedor y la factura nueva nace con él", async () => {
    const res = await gestor().post(`/purchase-order/item/${itemId}/purchases`, {
      quantity: 2,
      amount: 30,
      funding_source: "company",
      supplier_id: suppliers.main,
      has_invoice: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.supplier_id).toBe(suppliers.main);

    const purchase = (await purchasesOfItem()).find((row) => row.id === res.body.data.id);
    expect(purchase).toMatchObject({ supplier_id: suppliers.main, supplier_name: `Distribuidora Uno ${stamp}` });
    const [invoice] = await queryRows<{ supplier_id: number | null }>("SELECT supplier_id FROM invoice WHERE id = ?", [res.body.data.invoice_id]);
    expect(Number(invoice?.supplier_id)).toBe(suppliers.main);

    // Sin proveedor sigue funcionando como antes.
    const withoutSupplier = await gestor().post(`/purchase-order/item/${itemId}/purchases`, { quantity: 1, amount: 10, funding_source: "company" });
    expect(withoutSupplier.status).toBe(201);
    expect(withoutSupplier.body.data.supplier_id).toBeNull();
  }, 60_000);

  it("rechaza un proveedor de otra empresa o deshabilitado", async () => {
    for (const supplierId of [suppliers.foreign, suppliers.disabled]) {
      const res = await gestor().post(`/purchase-order/item/${itemId}/purchases`, {
        quantity: 1,
        amount: 5,
        funding_source: "company",
        supplier_id: supplierId,
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("SUPPLIER_NOT_FOUND");
    }
    const invalid = await gestor().post(`/purchase-order/item/${itemId}/purchases`, { quantity: 1, amount: 5, funding_source: "company", supplier_id: "abc" });
    expect(invalid.status).toBe(400);
  }, 60_000);

  it("el proveedor se corrige con historial y se puede quitar", async () => {
    const purchase = (await purchasesOfItem()).find((row) => row.supplier_id === suppliers.main);
    expect(purchase).toBeDefined();
    const purchaseId = Number(purchase?.id);

    const changed = await admin().put(`/purchase-order/purchase/update/${purchaseId}`, { supplier_id: suppliers.second, reason: "Era de la otra tienda" });
    expect(changed.status).toBe(200);
    expect(changed.body.data.changed_fields).toEqual(["supplier_id"]);
    expect(changed.body.data.kind).toBe("correction");

    const history = await admin().get(`/purchase-order/purchase/${purchaseId}/corrections?page=1&limit=10`);
    const [latest] = history.body.data.data as { previous_values: Record<string, unknown>; new_values: Record<string, unknown> }[];
    expect(latest?.previous_values).toEqual({ supplier_id: suppliers.main, supplier_name: `Distribuidora Uno ${stamp}` });
    expect(latest?.new_values).toEqual({ supplier_id: suppliers.second, supplier_name: `Importadora Dos ${stamp}` });

    const foreign = await admin().put(`/purchase-order/purchase/update/${purchaseId}`, { supplier_id: suppliers.foreign, reason: "Prueba" });
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe("SUPPLIER_NOT_FOUND");

    const cleared = await admin().put(`/purchase-order/purchase/update/${purchaseId}`, { supplier_id: null, reason: "No se sabe" });
    expect(cleared.status).toBe(200);
    expect((await purchasesOfItem()).find((row) => row.id === purchaseId)).toMatchObject({ supplier_id: null, supplier_name: null });

    // Mandar el mismo proveedor que ya tiene no es un cambio.
    const same = await admin().put(`/purchase-order/purchase/update/${purchaseId}`, { supplier_id: null, reason: "Otra vez sin proveedor" });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe("NO_CHANGES");
  }, 60_000);
});
