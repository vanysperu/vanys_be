import { Op, QueryTypes, Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import { AppError } from "../../../../../core/errors/AppError";
import { assertCashPeriodOpen } from "../../../../../core/money/cashPeriod";
import { nowUtc } from "../../../../../utils/dateUtils";
import { logQuotationEvent } from "../timeline/quotation_event.service";
import { resolvePaymentAccountId } from "../../../variable_general/services/shared/payment_account.service";
import { CASH_PAYMENT_METHOD } from "../../validators/quotation.validator";
import { assertQuotationIsActive } from "../shared/active_quotation";
import { formatSoles } from "../../../../../core/utils/money";
import { assertMoneyScale, getCompanyMoneyScale } from "../../../../../core/money/company_money_scale";
import { moneyUnit } from "../../../../../utils/numbers";

// Tolerancia de la unidad más chica de la empresa (S/ 0.01, o S/ 0.0001 con
// "Montos con 4 decimales") para absorber artefactos de redondeo decimal (ver
// computeQuotationTotal) — nunca para disfrazar un sobre-pago real.

// Sobre-pago: 400 con código estable (PAYMENT_EXCEEDS_BALANCE) para que el
// frontend lo distinga. Es un AppError: el errorHandler central lo responde
// solo, sin que cada controller tenga que re-envolverlo.
export class PaymentExceedsBalanceError extends AppError {
  constructor(remaining: number) {
    super(
      400,
      // La pista final evita el "parche" de partir el pago en uno más chico +
      // un ingreso manual en Caja (pasó con la cotización #37, 19-nov).
      `Con este monto la cotización queda sobre-pagada — el saldo pendiente es ${formatSoles(remaining)}. ` +
        "Si un pago ya registrado está mal, corrígelo o anúlalo en la pestaña Pagos de la cotización.",
      undefined,
      "PAYMENT_EXCEEDS_BALANCE"
    );
    this.name = "PaymentExceedsBalanceError";
  }
}

// Antes no existía NINGÚN tope: se podía registrar/editar un pago por
// cualquier monto, dejando `total_paid` por encima de `quotation.total` sin
// que el sistema avisara — típicamente un error de tipeo (ej. S/5,000 en vez
// de S/500) que nadie notaba hasta una auditoría manual. `excludePaymentId`
// es para editar un pago existente: su propio monto viejo no debe contar
// dos veces contra el tope. El `lock: FOR UPDATE` sobre `quotation` de paso
// sirve de defensa adicional contra la misma condición de carrera que
// recalculateTotalPaid ya resuelve con su UPDATE atómico.
const assertPaymentWithinBalance = async ({
  quotationId,
  amount,
  excludePaymentId,
  transaction,
}: {
  quotationId: number;
  amount: number;
  excludePaymentId?: number;
  transaction: Transaction;
}) => {
  // Cotización ya bloqueada (FOR UPDATE): se devuelve para que el caller
  // (empresa/tienda, período de caja) no la vuelva a leer.
  const quotation = await DataBase.instance.quotation.findOne({
    where: { id: quotationId },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!quotation) throw new Error("La cotización no existe");
  // Solo una cotización aceptada o en curso recibe dinero (regla única de
  // active_quotation.ts). Se lee con la MISMA transacción: el adelanto al
  // aceptar cambia el estado a "accepted" justo antes, dentro de ella.
  await assertQuotationIsActive(quotationId, "registrar un pago", transaction);

  const where: Record<string, unknown> = { quotation_id: quotationId, is_deleted: false };
  if (excludePaymentId) where.id = { [Op.ne]: excludePaymentId };

  // Decimales de la empresa: el pago no puede tener más (el Super Administrador
  // escribe con 4; acá se revisa la empresa de la cotización).
  const scale = await getCompanyMoneyScale(quotation.company_id, transaction);
  assertMoneyScale(scale, [{ value: amount, label: "El monto" }]);

  const existingTotal = Number((await DataBase.instance.quotation_payment.sum("amount", { where, transaction })) ?? 0);
  const projectedTotal = existingTotal + Number(amount);
  const total = Number(quotation.total);

  if (projectedTotal > total + moneyUnit(scale)) {
    const remaining = Math.max(total - existingTotal, 0);
    throw new PaymentExceedsBalanceError(remaining);
  }

  return quotation;
};

export interface CreateQuotationPaymentInput {
  amount: number;
  method?: string | null;
  // Cuenta de la empresa a la que entró el pago; vacío = efectivo.
  payment_account_id?: number | null;
  paid_at: string;
  notes?: string | null;
  operation_number?: string | null;
}

// total_paid vive en la cotización como campo cacheado (evita sumar los
// pagos en cada listado del panel/kanban) — se recalcula desde la fuente
// de verdad (la tabla de pagos) cada vez que se agrega uno, nunca se
// incrementa a mano para no arrastrar un desfase si algún pago se corrige.
//
// Una sola sentencia atómica (UPDATE ... SET x = (SELECT SUM...) WHERE id),
// NUNCA "leer el SUM con una query y escribirlo con otra" — con dos pasos
// separados, dos pagos creados/editados/anulados casi al mismo tiempo sobre
// la MISMA cotización pueden pisarse (lost update: la transacción B lee el
// total antes de que A confirme su INSERT, y la escritura de B sobre-escribe
// la de A con un total que no incluye el pago de A). Al ser una sola
// sentencia, el lock de fila de InnoDB sobre `quotation` serializa las
// transacciones concurrentes: la segunda espera a que la primera confirme y
// su propio SELECT interno ya ve el INSERT/UPDATE ya comprometido.
const recalculateTotalPaid = async (quotationId: number, transaction: Transaction) => {
  await DataBase.instance.sequelize.query(
    `UPDATE quotation
     SET total_paid = (
       SELECT COALESCE(SUM(amount), 0) FROM quotation_payment
       WHERE quotation_id = :quotationId AND is_deleted = false
     )
     WHERE id = :quotationId`,
    { type: QueryTypes.UPDATE, replacements: { quotationId }, transaction }
  );
};

// Cuenta a la que entró el pago, validada contra la empresa DUEÑA de la
// cotización. Obligatoria salvo en efectivo (si la empresa tiene cuentas
// configuradas) — ver resolvePaymentAccountId.
const resolvePaymentAccountForQuotation = async ({
  quotationId,
  accountId,
  method,
  transaction,
}: {
  quotationId: number;
  accountId: unknown;
  method: string | null | undefined;
  transaction: Transaction;
}): Promise<number | null> => {
  const quotation = await DataBase.instance.quotation.findOne({
    where: { id: quotationId },
    attributes: ["company_id"],
    transaction,
  });
  if (!quotation) throw new Error("La cotización no existe");

  // El efectivo no entra a ninguna cuenta: si llega una (el formulario la
  // oculta al elegir efectivo pero podía mandar la elegida antes), se
  // descarta. Caja la mostraría como dinero en el banco que nunca llegó.
  if (method === CASH_PAYMENT_METHOD) return null;

  return resolvePaymentAccountId({
    accountId,
    companyId: quotation.company_id,
    required: true,
    transaction,
  });
};

// Inserta el pago, recalcula total_paid y deja el evento en el historial,
// SIEMPRE dentro de una transacción que recibe de afuera — así lo reusan
// tanto "registrar pago" como "pasar a Aceptada con adelanto" (que además
// cambia el estado en la misma transacción: todo o nada).
const insertQuotationPayment = async ({
  quotationId,
  input,
  createdBy,
  transaction,
  isAdvance = false,
}: {
  quotationId: number;
  input: CreateQuotationPaymentInput;
  createdBy?: number;
  transaction: Transaction;
  // Adelanto al aceptar la cotización: solo cambia el texto del historial.
  isAdvance?: boolean;
}) => {
  const quotation = await assertPaymentWithinBalance({ quotationId, amount: input.amount, transaction });

  // Cierre mensual de caja (fase 2): un pago nuevo (o el adelanto al aceptar)
  // no entra en un mes cerrado. Va después de los locks de la cotización.
  await assertCashPeriodOpen({
    companyId: quotation.company_id,
    date: input.paid_at,
    source: "quotation_payment",
    movesCash: true,
    transaction,
  });

  const paymentAccountId = await resolvePaymentAccountForQuotation({
    quotationId,
    accountId: input.payment_account_id,
    method: input.method,
    transaction,
  });

  const payment = await DataBase.instance.quotation_payment.create(
    {
      id: 0,
      quotation_id: quotationId,
      amount: input.amount,
      method: input.method ?? null,
      paid_at: input.paid_at,
      notes: input.notes ?? null,
      operation_number: input.operation_number ?? null,
      payment_account_id: paymentAccountId,
      is_deleted: false,
      created_by: createdBy ?? null,
      created_at: nowUtc(),
      updated_by: null,
      updated_at: null,
    },
    { transaction }
  );

  await recalculateTotalPaid(quotationId, transaction);

  const label = isAdvance ? "Adelanto registrado" : "Pago registrado";
  await logQuotationEvent({
    quotationId,
    action: "payment_added",
    description: `${label} por ${formatSoles(Number(input.amount))}`,
    actorId: createdBy,
    transaction,
  });

  return payment;
};

// Escribe en 3 tablas (quotation_payment, quotation, quotation_event) — se
// envuelve en una transacción para que un fallo a mitad de camino no deje
// el total_paid cacheado desincronizado del pago real.
const createQuotationPayment = async ({
  quotationId,
  input,
  createdBy,
}: {
  quotationId: number;
  input: CreateQuotationPaymentInput;
  createdBy?: number;
}) =>
  DataBase.instance.sequelize.transaction((transaction) =>
    insertQuotationPayment({ quotationId, input, createdBy, transaction })
  );

export {
  createQuotationPayment,
  insertQuotationPayment,
  recalculateTotalPaid,
  assertPaymentWithinBalance,
  resolvePaymentAccountForQuotation,
};
