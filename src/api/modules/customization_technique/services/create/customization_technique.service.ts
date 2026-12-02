import { DataBase } from "../../../../../database";
import { nowUtc } from "../../../../../utils/dateUtils";
import { roundOptionalMoney } from "../../../../../utils/numbers";
import { getCompanyPriceScale } from "../../../../../core/money/company_money_scale";
import { CustomizationTechniqueAttributes } from "../../model/customization_technique.model";

export type CreateTechniqueDto = Pick<
  CustomizationTechniqueAttributes,
  "company_id" | "name" | "description" | "price_unit" | "price_hundred" | "price_half_thousand" | "price_thousand"
>;

const createTechnique = async ({
  technique,
  createdBy,
}: {
  technique: CreateTechniqueDto;
  createdBy?: number;
}) => {
  // Precios con los decimales de PRECIO de la empresa (02-dic, "Montos con 4 decimales").
  const scale = await getCompanyPriceScale(technique.company_id);
  // Lista blanca explícita: antes se hacía `{ id: 0, ...body }`, así que el
  // body podía forzar el `id` del registro (o cualquier otra columna).
  return DataBase.instance.customization_technique.create({
    id: 0,
    company_id: technique.company_id,
    name: technique.name,
    description: technique.description ?? null,
    price_unit: roundOptionalMoney(technique.price_unit, scale) ?? null,
    price_hundred: roundOptionalMoney(technique.price_hundred, scale) ?? null,
    price_half_thousand: roundOptionalMoney(technique.price_half_thousand, scale) ?? null,
    price_thousand: roundOptionalMoney(technique.price_thousand, scale) ?? null,
    is_deleted: false,
    created_by: createdBy ?? null,
    created_at: nowUtc(),
    updated_by: null,
    updated_at: null,
  });
};

export { createTechnique };
