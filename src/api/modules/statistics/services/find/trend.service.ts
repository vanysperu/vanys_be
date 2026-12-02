import { StatisticsPeriod, StatisticsScope, TrendPoint } from "../../types/statistics.types";
import { BUCKET_SQL_FORMAT, buildBuckets } from "../shared/period";
import {
  CASH_SCOPE_SQL,
  EMISSION_DATE_SQL,
  MONEY_SCOPE_SQL,
  QUOTATION_SCOPE_SQL,
  scopeReplacements,
  selectRows,
  toMoney,
} from "../shared/scope";
import {
  ADJUSTMENT_ENTRY_SCOPE_SQL,
  EXPENSE_ACTIVE_SQL,
  EXPENSE_FUNDING_JOIN_SQL,
  EXPENSE_PAID_BY_COMPANY_SQL,
  REIMBURSEMENT_ALLOCATIONS_FROM_SQL,
  REIMBURSEMENT_SCOPE_SQL,
  LOAN_PAYMENT_FROM_SQL,
  LOAN_PAYMENT_SCOPE_SQL,
} from "../../../cash_movement/services/shared/cash_flow.sql";

interface BucketRow {
  bucket: string;
  [measure: string]: unknown;
}

// Tendencia del periodo, tramo por tramo (día o mes): cotizado vs ganado
// (por fecha de emisión) e ingresos vs egresos de caja (por fecha del
// movimiento). Cada consulta agrupa en SQL — nunca una consulta por tramo.
export async function getTrendService(scope: StatisticsScope, period: StatisticsPeriod): Promise<TrendPoint[]> {
  const replacements = {
    ...scopeReplacements(scope),
    from: period.date_from,
    to: period.date_to,
    fmt: BUCKET_SQL_FORMAT[period.granularity],
  };

  const [quotations, payments, quotationExpenses, reimbursements, manualCash, legs, loanInterest] = await Promise.all([
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(${EMISSION_DATE_SQL}, :fmt) AS bucket,
              COALESCE(SUM(q.total), 0) AS quoted,
              COALESCE(SUM(CASE WHEN q.status IN (:won) THEN q.total ELSE 0 END), 0) AS won
       FROM quotation q
       WHERE ${QUOTATION_SCOPE_SQL} AND ${EMISSION_DATE_SQL} BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(qp.paid_at, :fmt) AS bucket, COALESCE(SUM(qp.amount), 0) AS amount
       FROM quotation_payment qp
       INNER JOIN quotation q ON q.id = qp.quotation_id
       WHERE qp.is_deleted = false AND ${MONEY_SCOPE_SQL} AND qp.paid_at BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(qe.spent_at, :fmt) AS bucket, COALESCE(SUM(qe.amount), 0) AS amount
       FROM quotation_expense qe
       INNER JOIN quotation q ON q.id = qe.quotation_id
       ${EXPENSE_FUNDING_JOIN_SQL}
       WHERE ${MONEY_SCOPE_SQL} AND ${EXPENSE_ACTIVE_SQL} AND ${EXPENSE_PAID_BY_COMPANY_SQL} AND qe.spent_at BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(p.paid_at, :fmt) AS bucket, COALESCE(SUM(a.amount), 0) AS amount
       FROM ${REIMBURSEMENT_ALLOCATIONS_FROM_SQL}
       WHERE ${REIMBURSEMENT_SCOPE_SQL} AND p.paid_at BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(cm.occurred_at, :fmt) AS bucket,
              COALESCE(SUM(CASE WHEN cm.direction = 'income' THEN cm.amount ELSE 0 END), 0) AS income,
              COALESCE(SUM(CASE WHEN cm.direction = 'expense' THEN cm.amount ELSE 0 END), 0) AS expense
       FROM cash_movement cm
       WHERE ${CASH_SCOPE_SQL} AND cm.occurred_at BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
    // Cierre de caja: "Valor al cierre" (hold) suma a ingresos/egresos con
    // signo; "Ajuste" (posting) va aparte con su efecto en el saldo.
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(e.entry_date, :fmt) AS bucket,
              COALESCE(SUM(CASE WHEN e.leg = 'hold' AND e.direction = 'income' THEN e.amount ELSE 0 END), 0) AS income,
              COALESCE(SUM(CASE WHEN e.leg = 'hold' AND e.direction = 'expense' THEN e.amount ELSE 0 END), 0) AS expense,
              COALESCE(SUM(CASE WHEN e.leg = 'posting' AND e.direction = 'income' THEN e.amount
                                WHEN e.leg = 'posting' THEN -e.amount ELSE 0 END), 0) AS adjustments
       FROM cash_adjustment_entry e
       WHERE ${ADJUSTMENT_ENTRY_SCOPE_SQL} AND e.entry_date BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
    // Préstamos (21-nov): solo el INTERÉS cobrado es ingreso (el capital no).
    selectRows<BucketRow>(
      `SELECT DATE_FORMAT(lp.paid_at, :fmt) AS bucket, COALESCE(SUM(lp.interest_part), 0) AS amount
       FROM ${LOAN_PAYMENT_FROM_SQL}
       WHERE ${LOAN_PAYMENT_SCOPE_SQL} AND lp.paid_at BETWEEN :from AND :to
       GROUP BY bucket`,
      replacements
    ),
  ]);

  const byBucket = (rows: BucketRow[]) => new Map(rows.map((row) => [row.bucket, row]));
  const quotationMap = byBucket(quotations);
  const paymentMap = byBucket(payments);
  const expenseMap = byBucket(quotationExpenses);
  const reimbursementMap = byBucket(reimbursements);
  const manualMap = byBucket(manualCash);
  const legMap = byBucket(legs);
  const loanInterestMap = byBucket(loanInterest);

  return buildBuckets(period).map((bucket) => {
    // Desglose de los egresos (02-dic, gráfica de crecimiento).
    const quotationExpenses = toMoney(expenseMap.get(bucket)?.amount);
    const otherExpenses = toMoney(
      toMoney(reimbursementMap.get(bucket)?.amount) +
        toMoney(manualMap.get(bucket)?.expense) +
        toMoney(legMap.get(bucket)?.expense)
    );
    return {
      bucket,
      quoted: toMoney(quotationMap.get(bucket)?.quoted),
      won: toMoney(quotationMap.get(bucket)?.won),
      income: toMoney(
        toMoney(paymentMap.get(bucket)?.amount) +
          toMoney(manualMap.get(bucket)?.income) +
          toMoney(legMap.get(bucket)?.income) +
          toMoney(loanInterestMap.get(bucket)?.amount)
      ),
      expenses: toMoney(quotationExpenses + otherExpenses),
      quotation_expenses: quotationExpenses,
      other_expenses: otherExpenses,
      adjustments: toMoney(legMap.get(bucket)?.adjustments),
    };
  });
}
