import request from "supertest";
import * as XLSX from "xlsx";
import { authedRequest, BASE_URL, login, wordStamp } from "./helpers/apiClient";
import { createCashClosingTestCompany, type CashClosingTestCompany } from "./helpers/fixtures";

const QA_SUPERADMIN = { email: "qa.superadmin@grulla.test", password: "Test1234" };
const SETUP_TIMEOUT = 300_000;

// Fechas (día calendario de Lima). Inicio de la caja = mes anterior (P2);
// P0 = dos meses antes (antes del saldo inicial).
const limaToday = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
const shiftPeriod = (period: string, months: number): string => {
  const [year = 0, month = 1] = period.split("-").map(Number);
  const index = year * 12 + (month - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
};
const lastDayOf = (period: string): string => {
  const [year = 0, month = 1] = period.split("-").map(Number);
  return `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
};
const day = (period: string, value: number): string => `${period}-${String(value).padStart(2, "0")}`;

const TODAY = limaToday();
const CUR = TODAY.slice(0, 7);
const P2 = shiftPeriod(CUR, -1);
const P0 = shiftPeriod(CUR, -2);

type Cell = string | number | null;

/**
 * Pedido del usuario (30-nov): "por una cuenta de banco un export en un rango de
 * fechas para poder ver los movimientos de esa cuenta". El Excel trae el saldo
 * al inicio del rango (desde el saldo inicial declarado en Caja), cada
 * movimiento con el saldo después de él y el saldo final, que tiene que ser el
 * mismo que muestra "Saldos de caja".
 */
describe("Estado de cuenta en Excel", () => {
  let superToken: string;
  let ctx: CashClosingTestCompany;
  const admin = () => authedRequest(ctx.admin.token);

  const createMovement = async (body: Record<string, unknown>): Promise<void> => {
    const res = await admin().post("/cash-movement/create", {
      direction: "income",
      category: "otro_ingreso",
      amount: 10,
      description: `Estado ${wordStamp().slice(0, 6)}`,
      occurred_at: TODAY,
      ...body,
    });
    expect(res.status).toBe(201);
  };

  // Baja el Excel y devuelve sus hojas como filas (la primera, los títulos).
  const download = async (query: string, token = ctx.admin.token) => {
    const res = await request(BASE_URL)
      .get(`/api/cash-movement/account-statement/export?${query}`)
      .set("Authorization", `Bearer ${token}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => done(null, Buffer.concat(chunks)));
      });
    const sheets: Record<string, Cell[][]> = {};
    if (res.status === 200) {
      const workbook = XLSX.read(res.body as Buffer, { type: "buffer" });
      workbook.SheetNames.forEach((name) => {
        sheets[name] = XLSX.utils.sheet_to_json<Cell[]>(workbook.Sheets[name]!, { header: 1, raw: true, defval: null });
      });
    }
    const body = res.status === 200 ? null : (JSON.parse((res.body as Buffer).toString("utf8")) as { code?: string });
    return { status: res.status, disposition: String(res.headers["content-disposition"] ?? ""), sheets, code: body?.code };
  };

  // Filas del estado de cuenta: [descripción, entrada, salida, saldo] sin títulos.
  const statementOf = async (query: string) => {
    const file = await download(query);
    expect(file.status).toBe(200);
    const rows = file.sheets["Estado de cuenta"]!.slice(1);
    return { file, rows: rows.map((cells) => [cells[1], cells[5], cells[6], cells[7]]) };
  };

  beforeAll(async () => {
    superToken = (await login(QA_SUPERADMIN.email, QA_SUPERADMIN.password)).token;
    ctx = await createCashClosingTestCompany(superToken);

    // Historia antes del saldo inicial (P0): entra 100 al banco.
    await createMovement({ amount: 100, occurred_at: day(P0, 15), payment_account_id: ctx.bankAccountId });

    // Saldo inicial al 1 de P2: Efectivo 500, banco 1000.
    const opening = await admin().put("/cash-closing/opening", {
      start_period: P2,
      openings: [
        { payment_account_id: null, amount: 500 },
        { payment_account_id: ctx.bankAccountId, amount: 1000 },
      ],
    });
    expect(opening.status).toBe(200);

    await createMovement({ amount: 200, occurred_at: day(P2, 10), payment_account_id: ctx.bankAccountId });
    await createMovement({ direction: "expense", category: "otro_egreso", amount: 50, occurred_at: day(P2, 20), payment_account_id: ctx.bankAccountId });
    await createMovement({ amount: 30, occurred_at: TODAY, payment_account_id: ctx.bankAccountId });
    await createMovement({ direction: "expense", category: "otro_egreso", amount: 40, occurred_at: day(P2, 5) });
    // Otra cuenta: no aparece en el estado del banco.
    await createMovement({ amount: 70, occurred_at: day(P2, 12), payment_account_id: ctx.yapeAccountId });
  }, SETUP_TIMEOUT);

  afterAll(async () => {
    if (ctx?.companyId) await authedRequest(superToken).put(`/company/disable/${ctx.companyId}`);
  });

  it("banco desde el saldo inicial: saldo después de cada movimiento y final igual a Saldos de caja", async () => {
    const { file, rows } = await statementOf(`paymentAccountId=${ctx.bankAccountId}&dateFrom=${P2}-01&dateTo=${TODAY}`);
    expect(file.disposition).toContain(`estado-de-cuenta-`);
    expect(file.disposition).toContain(`-${P2}-01-a-${TODAY}.xlsx`);
    expect(rows).toEqual([
      ["Saldo inicial", null, null, 1000],
      [expect.any(String), 200, null, 1200],
      [expect.any(String), null, 50, 1150],
      [expect.any(String), 30, null, 1180],
      ["Totales del periodo y saldo final", 230, 50, 1180],
    ]);

    const balances = await admin().get("/cash-closing/balances");
    expect(balances.status).toBe(200);
    const bank = (balances.body.data.accounts as { payment_account_id: number | null; current_balance: number }[]).find(
      (row) => row.payment_account_id === ctx.bankAccountId
    );
    expect(bank?.current_balance).toBe(1180);

    const summary = file.sheets["Resumen"]!;
    expect(summary.find((cells) => cells[0] === "Saldo final")?.[1]).toBe(1180);
    expect(summary.some((cells) => cells[0] === "Movimientos: 3")).toBe(true);
  });

  it("un rango a mitad de mes arranca con el saldo acumulado hasta el día anterior", async () => {
    const { rows } = await statementOf(`paymentAccountId=${ctx.bankAccountId}&dateFrom=${day(P2, 15)}&dateTo=${lastDayOf(P2)}`);
    expect(rows).toEqual([
      ["Saldo inicial", null, null, 1200],
      [expect.any(String), null, 50, 1150],
      ["Totales del periodo y saldo final", 0, 50, 1150],
    ]);
  });

  it("antes del saldo inicial, descuenta lo que pasó hasta el inicio", async () => {
    // El saldo declarado al 1 de P2 (1000) ya incluye el ingreso de 100 de P0.
    const { rows } = await statementOf(`paymentAccountId=${ctx.bankAccountId}&dateFrom=${P0}-01&dateTo=${lastDayOf(P0)}`);
    expect(rows).toEqual([
      ["Saldo inicial", null, null, 900],
      [expect.any(String), 100, null, 1000],
      ["Totales del periodo y saldo final", 100, 0, 1000],
    ]);
  });

  it("Efectivo también tiene su estado de cuenta", async () => {
    const { rows } = await statementOf(`paymentAccountId=cash&dateFrom=${P2}-01&dateTo=${TODAY}`);
    expect(rows).toEqual([
      ["Saldo inicial", null, null, 500],
      [expect.any(String), null, 40, 460],
      ["Totales del periodo y saldo final", 0, 40, 460],
    ]);
  });

  it("valida el rango, la cuenta y la empresa", async () => {
    const inverted = await download(`paymentAccountId=${ctx.bankAccountId}&dateFrom=${TODAY}&dateTo=${P2}-01`);
    expect(inverted).toMatchObject({ status: 400, code: "INVALID_RANGE" });
    expect((await download(`paymentAccountId=${ctx.bankAccountId}&dateTo=${TODAY}`)).status).toBe(400);
    expect((await download(`dateFrom=${P2}-01&dateTo=${TODAY}`)).status).toBe(400);
    // Cuenta que no es de la empresa.
    const foreign = await download(`paymentAccountId=999999999&dateFrom=${P2}-01&dateTo=${TODAY}`);
    expect(foreign).toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" });
    // El Super Administrador tiene que elegir la empresa.
    const noCompany = await download(`paymentAccountId=cash&dateFrom=${P2}-01&dateTo=${TODAY}`, superToken);
    expect(noCompany).toMatchObject({ status: 400, code: "COMPANY_REQUIRED" });
    const withCompany = await download(`paymentAccountId=cash&dateFrom=${P2}-01&dateTo=${TODAY}&companyId=${ctx.companyId}`, superToken);
    expect(withCompany.status).toBe(200);
  });

  it("el Gestor no lo puede bajar (no ve los saldos de toda la empresa)", async () => {
    const file = await download(`paymentAccountId=cash&dateFrom=${P2}-01&dateTo=${TODAY}`, ctx.gestor.token);
    expect(file.status).toBe(403);
  });
});
