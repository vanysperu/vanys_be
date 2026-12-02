import request from "supertest";
import * as XLSX from "xlsx";
import { authedRequest, BASE_URL, login, wordStamp } from "./helpers/apiClient";
import { createCashClosingTestCompany, type CashClosingTestCompany } from "./helpers/fixtures";
import { allocateIgvByLine } from "../src/api/modules/quotation/services/shared/igv_breakdown";
import { roundMoney } from "../src/utils/numbers";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };

/**
 * Montos con 4 decimales por empresa (pedido del usuario, 02-dic: "que a las
 * empresas les podamos dejar ingresar y trabajar a 4 decimales, que sea algo que
 * se le habilite a la empresa"; alcance elegido: todo el dinero). La empresa con
 * la funcionalidad "four_decimals" escribe y calcula a 4 decimales; la que no la
 * tiene sigue exactamente como antes (2). Empresas desechables.
 */
describe("Montos con 4 decimales por empresa", () => {
  let superToken: string;
  let four: CashClosingTestCompany;
  let two: CashClosingTestCompany;
  let quotationId: number;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());

  const setFourDecimals = (companyId: number, enabled: boolean) =>
    authedRequest(superToken).put(`/company-feature/${companyId}`, { features: { four_decimals: enabled } });

  // Cliente, producto y técnica de una empresa.
  const catalogOf = async (company: CashClosingTestCompany, prices: { product: number; technique: number }) => {
    const api = authedRequest(company.admin.token);
    const stamp = wordStamp();
    const client = await api.post("/client/create", { company_id: company.companyId, name: `ClienteCuatroDec${stamp}` });
    const product = await api.post("/product/create", {
      company_id: company.companyId,
      name: `LapiceroCuatroDec${stamp}`,
      price_unit: prices.product,
      requires_customization: true,
    });
    const technique = await api.post("/customization-technique/create", {
      company_id: company.companyId,
      name: `TampografiaCuatroDec${stamp}`,
      price_unit: prices.technique,
    });
    return { client, product, technique };
  };

  // Baja un Excel y devuelve el formato de la primera celda con número de la columna pedida.
  const moneyFormatOf = async (token: string, path: string, header: string): Promise<string | undefined> => {
    const res = await request(BASE_URL)
      .get(`/api${path}`)
      .set("Authorization", `Bearer ${token}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const workbook = XLSX.read(res.body as Buffer, { type: "buffer", cellNF: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0] as string] as XLSX.WorkSheet;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null });
    const column = (rows[0] ?? []).indexOf(header);
    expect(column).toBeGreaterThanOrEqual(0);
    const cell = sheet[XLSX.utils.encode_cell({ r: 1, c: column })] as XLSX.CellObject | undefined;
    return cell?.z === undefined ? undefined : String(cell.z);
  };

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    four = await createCashClosingTestCompany(superToken);
    two = await createCashClosingTestCompany(superToken);
    expect((await setFourDecimals(four.companyId, true)).status).toBe(200);
  }, 120_000);

  it("redondea y reparte el IGV por línea a 4 decimales", () => {
    expect(roundMoney(0.12345, 4)).toBe(0.1235);
    expect(roundMoney(374.25 * 1.18, 2)).toBe(441.62);
    const lines = allocateIgvByLine([{ subtotal: 2291.5 }, { subtotal: 375 }, { subtotal: 0.4583 }], 480.0525, 4);
    expect(lines.map((line) => line.amounts.igv)).toEqual([412.47, 67.5, 0.0825]);
    expect(roundMoney(lines.reduce((sum, line) => sum + line.amounts.igv, 0), 4)).toBe(480.0525);
    // Montos grandes con 4 decimales: sin perder exactitud (BigInt).
    const big = allocateIgvByLine([{ subtotal: 5000000.1234 }, { subtotal: 3000000.4321 }], 1440000.1, 4);
    expect(roundMoney(big.reduce((sum, line) => sum + line.amounts.igv, 0), 4)).toBe(1440000.1);
  });

  it("catálogo y cotización: precio por unidad, subtotal, IGV y total a 4 decimales", async () => {
    const { client, product, technique } = await catalogOf(four, { product: 0.4583, technique: 0.1234 });
    expect(Number(product.body.data.price_unit)).toBe(0.4583);
    expect(Number(technique.body.data.price_unit)).toBe(0.1234);

    const api = authedRequest(four.admin.token);
    const created = await api.post("/quotation/create", {
      company_id: four.companyId,
      client_id: client.body.data.id,
      includes_igv: true,
      items: [
        { product_id: product.body.data.id, technique_id: technique.body.data.id, quantity: 333, pricing_mode: "unit" },
        {
          product_id: product.body.data.id,
          technique_id: technique.body.data.id,
          quantity: 7,
          pricing_mode: "custom",
          custom_price: 1.2345,
          custom_technique_price: 0.0005,
          discount_type: "final_price",
          discount_value: 1.2001,
        },
      ],
    });
    expect([200, 201]).toContain(created.status);
    quotationId = created.body.data.id;

    const detail = (await api.get(`/quotation/find/${quotationId}`)).body.data;
    const [first, second] = detail.items as { unit_price: string; subtotal: string; list_unit_price: string | null }[];
    expect(Number(first?.unit_price)).toBe(0.5817);
    expect(Number(first?.subtotal)).toBe(193.7061);
    expect(Number(second?.list_unit_price)).toBe(1.235);
    expect(Number(second?.unit_price)).toBe(1.2001);
    expect(Number(second?.subtotal)).toBe(8.4007);
    expect(Number(detail.subtotal)).toBe(202.1068);
    expect(Number(detail.total)).toBe(238.486);
  });

  it("pagos, Caja, préstamos y facturas aceptan 4 decimales; 5 no", async () => {
    const api = authedRequest(four.admin.token);
    expect((await api.put(`/quotation/status/${quotationId}`, { status: "accepted" })).status).toBe(200);

    const tooPrecise = await api.post(`/quotation/${quotationId}/payments`, { amount: 1.12345, method: "cash", paid_at: today });
    expect(tooPrecise.status).toBe(400);
    expect(JSON.stringify(tooPrecise.body)).toContain("4 decimales");

    const payment = await api.post(`/quotation/${quotationId}/payments`, { amount: 100.1234, method: "cash", paid_at: today });
    expect(payment.status).toBe(201);
    expect(Number((await api.get(`/quotation/find/${quotationId}`)).body.data.total_paid)).toBe(100.1234);

    const movement = await api.post("/cash-movement/create", {
      direction: "expense",
      category: "otro_egreso",
      amount: 10.1234,
      description: "Gasto con 4 decimales",
      occurred_at: today,
    });
    expect(movement.status).toBe(201);
    expect(Number(movement.body.data.amount)).toBe(10.1234);

    const loan = await api.post("/loan/create", { borrower_name: "Préstamo 4D", principal: 100.1234, interest_rate: 10, loaned_at: today });
    expect(loan.status).toBe(201);
    expect(loan.body.data).toMatchObject({ principal: 100.1234, interest_amount: 10.0123, total_due: 110.1357 });

    // El Super Administrador escribe en nombre de la empresa con 4 decimales.
    const bySuper = await authedRequest(superToken).post("/cash-movement/create", {
      company_id: four.companyId,
      business_unit_id: four.storeId,
      direction: "income",
      category: "otro_ingreso",
      amount: 5.0001,
      occurred_at: today,
    });
    expect(bySuper.status).toBe(201);
  });

  it("una empresa sin la funcionalidad sigue en 2 decimales (también si escribe el Super Administrador)", async () => {
    const api = authedRequest(two.admin.token);
    const movement = await api.post("/cash-movement/create", {
      direction: "expense",
      category: "otro_egreso",
      amount: 10.123,
      occurred_at: today,
    });
    expect(movement.status).toBe(400);
    expect(JSON.stringify(movement.body)).toContain("El monto admite como máximo 2 decimales");

    const { client, product, technique } = await catalogOf(two, { product: 20, technique: 5 });
    const price = await api.post("/product/create", { company_id: two.companyId, name: `ProductoCaro${wordStamp()}`, price_unit: 1.234, requires_customization: false });
    expect(price.status).toBe(400);
    expect(JSON.stringify(price.body)).toContain("2 decimales");

    const custom = await api.post("/quotation/create", {
      company_id: two.companyId,
      client_id: client.body.data.id,
      items: [{ product_id: product.body.data.id, technique_id: technique.body.data.id, quantity: 3, pricing_mode: "custom", custom_price: 1.234 }],
    });
    expect(custom.status).toBe(400);
    expect(JSON.stringify(custom.body)).toContain("2 decimales");

    const bySuper = await authedRequest(superToken).post("/cash-movement/create", {
      company_id: two.companyId,
      business_unit_id: two.storeId,
      direction: "income",
      category: "otro_ingreso",
      amount: 5.001,
      occurred_at: today,
    });
    expect(bySuper.status).toBe(400);
    expect(bySuper.body.code).toBe("MONEY_DECIMALS");

    // Con 2 decimales todo sigue igual.
    const ok = await api.post("/cash-movement/create", { direction: "income", category: "otro_ingreso", amount: 10.5, occurred_at: today });
    expect(ok.status).toBe(201);
  });

  it("el Excel usa los decimales de la empresa", async () => {
    expect(await moneyFormatOf(four.admin.token, "/quotation/export", "Total")).toBe("#,##0.0000");
    // En la empresa de 2 decimales, su único movimiento es el ingreso de S/ 10.50.
    expect(await moneyFormatOf(two.admin.token, "/cash-movement/export", "Entrada")).toBe("#,##0.00");
  });

  it("apagar la funcionalidad vuelve a 2 decimales al instante", async () => {
    expect((await setFourDecimals(four.companyId, false)).status).toBe(200);
    const movement = await authedRequest(four.admin.token).post("/cash-movement/create", {
      direction: "expense",
      category: "otro_egreso",
      amount: 1.2345,
      occurred_at: today,
    });
    expect(movement.status).toBe(400);
    expect(JSON.stringify(movement.body)).toContain("2 decimales");
  });

  /**
   * "Montos a 2 decimales (precios a 4)" (pedido del usuario, 02-dic: "trabajamos
   * con precios de 4 decimales pero las cotizaciones nos gustan que salgan a 2
   * decimales el total"; alcance elegido: todo menos el precio unitario).
   */
  describe("precios a 4 y montos a 2", () => {
    let mixed: CashClosingTestCompany;
    let mixedQuotationId: number;

    beforeAll(async () => {
      mixed = await createCashClosingTestCompany(superToken);
      const enabled = await authedRequest(superToken).put(`/company-feature/${mixed.companyId}`, {
        features: { four_decimals: true, two_decimal_amounts: true },
      });
      expect(enabled.status).toBe(200);
    }, 120_000);

    it("el precio por unidad lleva 4 decimales; el subtotal, el IGV y el total, 2", async () => {
      const { client, product, technique } = await catalogOf(mixed, { product: 0.4583, technique: 0.1234 });
      expect(Number(product.body.data.price_unit)).toBe(0.4583);

      const api = authedRequest(mixed.admin.token);
      const tooPrecisePrice = await api.post("/product/create", {
        company_id: mixed.companyId,
        name: `ProductoFino${wordStamp()}`,
        price_unit: 0.12345,
        requires_customization: false,
      });
      expect(tooPrecisePrice.status).toBe(400);
      expect(JSON.stringify(tooPrecisePrice.body)).toContain("4 decimales");

      const created = await api.post("/quotation/create", {
        company_id: mixed.companyId,
        client_id: client.body.data.id,
        includes_igv: true,
        items: [
          { product_id: product.body.data.id, technique_id: technique.body.data.id, quantity: 333, pricing_mode: "unit" },
          {
            product_id: product.body.data.id,
            technique_id: technique.body.data.id,
            quantity: 7,
            pricing_mode: "custom",
            custom_price: 1.2345,
            custom_technique_price: 0.0005,
            discount_type: "final_price",
            discount_value: 1.2001,
          },
        ],
      });
      expect([200, 201]).toContain(created.status);
      mixedQuotationId = created.body.data.id;

      const detail = (await api.get(`/quotation/find/${mixedQuotationId}`)).body.data;
      const [first, second] = detail.items as { unit_price: string; subtotal: string; list_unit_price: string | null }[];
      expect(Number(first?.unit_price)).toBe(0.5817);
      expect(Number(first?.subtotal)).toBe(193.71);
      expect(Number(second?.list_unit_price)).toBe(1.235);
      expect(Number(second?.unit_price)).toBe(1.2001);
      expect(Number(second?.subtotal)).toBe(8.4);
      expect(Number(detail.subtotal)).toBe(202.11);
      expect(Number(detail.total)).toBe(238.49);
    });

    it("los pagos y Caja van con 2 decimales y el Excel también", async () => {
      const api = authedRequest(mixed.admin.token);
      expect((await api.put(`/quotation/status/${mixedQuotationId}`, { status: "accepted" })).status).toBe(200);

      const fourDecimals = await api.post(`/quotation/${mixedQuotationId}/payments`, { amount: 100.1234, method: "cash", paid_at: today });
      expect(fourDecimals.status).toBe(400);
      expect(JSON.stringify(fourDecimals.body)).toContain("2 decimales");
      // El total exacto (2 decimales) se cobra completo, sin fracciones de céntimo.
      const fullPayment = await api.post(`/quotation/${mixedQuotationId}/payments`, { amount: 238.49, method: "cash", paid_at: today });
      expect(fullPayment.status).toBe(201);
      expect(Number((await api.get(`/quotation/find/${mixedQuotationId}`)).body.data.total_paid)).toBe(238.49);

      const movement = await api.post("/cash-movement/create", {
        direction: "expense",
        category: "otro_egreso",
        amount: 10.1234,
        occurred_at: today,
      });
      expect(movement.status).toBe(400);
      expect(JSON.stringify(movement.body)).toContain("2 decimales");

      expect(await moneyFormatOf(mixed.admin.token, "/quotation/export", "Total")).toBe("#,##0.00");
    });
  });
});
