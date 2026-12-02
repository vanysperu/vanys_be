import { DataBase } from "../../../../../database";
import { assertCashPeriodOpen } from "../../../../../core/money/cashPeriod";
import { nowUtc, toDateOnlyString } from "../../../../../utils/dateUtils";
import { CashMovementAttributes } from "../../model/cash_movement.model";
import { assertMoneyScale, getCompanyMoneyScale } from "../../../../../core/money/company_money_scale";

export type CreateCashMovementDto = Pick<
  CashMovementAttributes,
  | "company_id"
  | "business_unit_id"
  | "direction"
  | "category"
  | "amount"
  | "description"
  | "occurred_at"
  | "quotation_id"
  | "purchase_order_id"
  | "payment_account_id"
  | "operation_number"
>;

const createCashMovement = async ({
  movement,
  createdBy,
}: {
  movement: CreateCashMovementDto;
  createdBy?: number;
}) => {
  return DataBase.instance.sequelize.transaction(async (transaction) => {
    // Decimales de la empresa (02-dic, "Montos con 4 decimales"): el Super
    // Administrador escribe con 4; acá se revisa la empresa elegida.
    assertMoneyScale(await getCompanyMoneyScale(movement.company_id, transaction), [{ value: movement.amount, label: "El monto" }]);
    // Cierre mensual de caja (fase 2): un movimiento nuevo no entra en un mes
    // ya cerrado.
    await assertCashPeriodOpen({
      companyId: movement.company_id,
      date: toDateOnlyString(movement.occurred_at),
      source: "manual",
      movesCash: true,
      transaction,
    });

    // Lista blanca explícita (nunca `...movement`): el controller ya arma el
    // DTO campo por campo, pero así el service tampoco depende de eso.
    return DataBase.instance.cash_movement.create(
      {
        id: 0,
        company_id: movement.company_id,
        business_unit_id: movement.business_unit_id,
        direction: movement.direction,
        category: movement.category,
        amount: movement.amount,
        description: movement.description,
        occurred_at: movement.occurred_at,
        quotation_id: movement.quotation_id,
        purchase_order_id: movement.purchase_order_id,
        payment_account_id: movement.payment_account_id,
        operation_number: movement.operation_number,
        is_deleted: false,
        created_by: createdBy ?? null,
        created_at: nowUtc(),
        updated_by: null,
        updated_at: null,
      },
      { transaction }
    );
  });
};

export { createCashMovement };
