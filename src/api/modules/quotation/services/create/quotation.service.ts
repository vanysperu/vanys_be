import { applyItemDiscount } from "../shared/item_discount";
import { Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import { addDaysToDateOnly, nowUtc, toBusinessDateOnly } from "../../../../../utils/dateUtils";
import { logQuotationEvent } from "../timeline/quotation_event.service";
import { getOrderedProductionStages } from "../shared/production_stages";
import { computeQuotationTotal } from "../../model/quotation.model";
import { QuotationItemDiscountType, QuotationItemPricingMode } from "../../model/quotation_item.model";
import { loadProductVariants, resolveItemVariant, variantsOf } from "../shared/item_variant";
import { ProductModel } from "../../../product/model/product.model";
import { CustomizationTechniqueModel } from "../../../customization_technique/model/customization_technique.model";
import { getIgvRate } from "../shared/tax_config";
import { getQuotationValidityDays } from "../shared/quotation_validity";
import { MoneyScale, roundMoney } from "../../../../../utils/numbers";
import { assertMoneyScale, getCompanyMoneyScales } from "../../../../../core/money/company_money_scale";

// Un admin de empresa no debe poder armar una cotización que referencie el
// cliente/producto/técnica de OTRA empresa, aunque conozca sus ids (CLAUDE.md
// sección 10) — el controller ya valida que company_id sea el suyo, pero eso
// solo, protege el dueño de la cotización en sí, no lo que referencia.
export class TenantMismatchError extends Error {}

// Deshabilitar un cliente/producto/técnica (soft-delete, is_deleted = true)
// significa "ya no se usa" — pero nada impedía seguir cotizándolo: el
// formulario ya no lo ofrece, pero la API aceptaba el id igual. Así un
// producto retirado (o con precio viejo) seguía entrando en cotizaciones
// nuevas por un formulario cacheado o una llamada directa. Las cotizaciones
// YA EXISTENTES que lo referencian no se tocan — se siguen viendo completas,
// solo se bloquea usarlo en una cotización nueva.
export class DisabledCatalogEntityError extends Error {}

// La técnica no coincide con lo que pide el producto: falta en uno que
// requiere personalización, o sobra en uno que no la lleva.
export class CustomizationMismatchError extends Error {}

export interface CreateQuotationItemInput {
  product_id: number;
  // Obligatoria solo si el producto requiere personalización
  // (product.requires_customization); prohibida si no la requiere.
  technique_id?: number | null;
  // Variante elegida. Opcionales: el color se valida contra el producto y el
  // código se resuelve según el color (ver resolveItemVariant).
  product_code?: string | null;
  color?: string | null;
  // Cantidad real de unidades pedidas — siempre obligatoria, en todos los
  // modos. El subtotal es precio_por_unidad × cantidad; pedir más que el
  // tamaño "típico" del modo (ej. 1100 en modo millar) sigue cobrando la
  // tarifa de ese modo para todas las unidades.
  quantity: number;
  // Qué precio de catálogo del producto usar (unidad/ciento/medio millar/
  // millar) o si lleva un precio personalizado propio de esta cotización —
  // ver QuotationItemPricingMode.
  pricing_mode: QuotationItemPricingMode;
  // Precio POR UNIDAD, obligatorio solo cuando pricing_mode="custom" — no
  // toca el catálogo del producto, es propio de este item.
  custom_price?: number | null;
  // Precio POR UNIDAD de la técnica, solo aplica cuando pricing_mode="custom".
  // Si no se manda, cae a technique.price_unit (pedido explícito del usuario:
  // "cuando se le da personalizado debe darte para colocar el precio del
  // producto y de la técnica").
  custom_technique_price?: number | null;
  // Descuento opcional (21-nov): "percent" (ej. 20) o "final_price" (precio
  // unitario final). Ver services/shared/item_discount.ts.
  discount_type?: QuotationItemDiscountType | null;
  discount_value?: number | null;
}

export interface CreateQuotationInput {
  company_id: number;
  business_unit_id?: number | null;
  client_id: number;
  notes?: string | null;
  valid_until?: string | null;
  // Opcional: si el cliente pide que la cotización salga a nombre de otra
  // persona/empresa, esto es SOLO lo que se imprime en el PDF — client_id
  // sigue siendo el cliente real vinculado (mismo historial/pagos).
  billing_name?: string | null;
  billing_document_number?: string | null;
  // Días hábiles que toma la producción una vez aprobado el diseño —
  // informativo, no dispara ninguna fecha automática.
  production_days?: number | null;
  items: CreateQuotationItemInput[];
  // Banderas de la cotización (pedido explícito del usuario): delivery/
  // diseño son solo informativas (evidencian si el precio ya los incluye),
  // IGV sí afecta el cálculo — ver computeQuotationTotal.
  includes_delivery?: boolean;
  includes_design?: boolean;
  includes_igv?: boolean;
}

// Nombre legible de cada modo, para los mensajes de error.
const PRICING_MODE_LABEL: Record<Exclude<QuotationItemPricingMode, "custom">, string> = {
  unit: "por unidad",
  hundred: "por ciento",
  half_thousand: "por medio millar",
  thousand: "por millar",
};

// Precio POR UNIDAD de la técnica en el modo elegido — mismo criterio que el
// producto (pedido explícito del usuario: "debe funcionar igual que
// productos"). Antes, si la técnica no tenía precio para ese modo, se sumaba
// 0 en silencio y la cotización salía más barata de lo real; ahora se avisa,
// igual que con el producto.
//
// En modo "custom" el producto lleva un precio libre; la técnica usa el
// custom_technique_price del item, o su precio por unidad si no se mandó.
const resolveTechniquePrice = (
  technique: CustomizationTechniqueModel,
  pricingMode: QuotationItemPricingMode,
  customTechniquePrice?: number | null
): number => {
  if (pricingMode === "custom") {
    if (customTechniquePrice !== null && customTechniquePrice !== undefined) return Number(customTechniquePrice);
    if (technique.price_unit !== null && technique.price_unit !== undefined) return Number(technique.price_unit);
    throw new MissingProductPriceError(`Indica el precio personalizado de la técnica "${technique.name}"`);
  }

  const value = technique[CATALOG_PRICE_FIELD[pricingMode]];
  if (value === null || value === undefined) {
    throw new MissingProductPriceError(
      `La técnica "${technique.name}" no tiene cargado un precio ${PRICING_MODE_LABEL[pricingMode]}`
    );
  }
  return Number(value);
};

// Precio por unidad del item = precio del producto + precio de la técnica,
// los dos en el MISMO modo. Ejemplo del usuario: jabón ciento S/0.90 +
// serigrafía ciento S/0.95 = S/1.85 por unidad; × 10 unidades = S/18.50.
//
// MySQL/Sequelize devuelve DECIMAL como string (evita perder precisión de
// punto flotante) — Number(...) es obligatorio antes de sumar, si no "+"
// hace concatenación de texto en vez de suma ("50" + "15.00" = "5015.00").
// Sin técnica (producto que no se personaliza) el precio es solo el del producto.
const resolveUnitPrice = (
  basePrice: number,
  technique: CustomizationTechniqueModel | null,
  pricingMode: QuotationItemPricingMode,
  customTechniquePrice?: number | null
) => basePrice + (technique ? resolveTechniquePrice(technique, pricingMode, customTechniquePrice) : 0);

// Técnica del item según el producto (pedido explícito del usuario: "muchos
// productos no requieren personalizado"):
//   - producto sin personalización -> no lleva técnica (si llega una, error:
//     así no se cobra una técnica que no corresponde).
//   - producto con personalización -> la técnica es obligatoria y debe ser
//     de la misma empresa y estar activa.
const resolveItemTechnique = (
  product: ProductModel,
  techniqueId: number | null | undefined,
  techniques: CustomizationTechniqueModel[],
  companyId: number
): CustomizationTechniqueModel | null => {
  if (!product.requires_customization) {
    if (techniqueId) {
      throw new CustomizationMismatchError(`El producto "${product.name}" no lleva personalización: quita la técnica`);
    }
    return null;
  }
  if (!techniqueId) {
    throw new CustomizationMismatchError(`El producto "${product.name}" requiere una técnica de personalización`);
  }

  const technique = techniques.find((row) => row.id === techniqueId);
  if (!technique) throw new Error(`La técnica ${techniqueId} no existe`);
  if (technique.company_id !== companyId) {
    throw new TenantMismatchError(`La técnica "${technique.name}" no pertenece a esta empresa`);
  }
  if (technique.is_deleted) {
    throw new DisabledCatalogEntityError(`La técnica "${technique.name}" está deshabilitada`);
  }
  return technique;
};

// La cantidad es siempre obligatoria — no hay "lote de respaldo": cada
// modo de precio (unidad/ciento/medio millar/millar/personalizado) es solo
// una tarifa POR UNIDAD, y quien cotiza siempre dice cuántas unidades
// pide.
class MissingQuantityError extends Error {}

const resolveQuantity = (quantity: number | null | undefined): number => {
  if (quantity && quantity > 0) return quantity;
  throw new MissingQuantityError("Cada item necesita una cantidad válida");
};

// El subtotal es siempre precio_por_unidad × cantidad, sin importar el
// modo — los 4 precios de catálogo son tarifas por volumen (mientras más
// grande el modo, más barato el precio unitario suele ser), no precios de
// un lote cerrado (pedido explícito del usuario, confirmado con ejemplos:
// millar S/700 × 850 = S/595,000; medio millar S/500 × 5 = S/2,500).
const computeItemSubtotal = (unitPrice: number, quantity: number) => unitPrice * quantity;

// Precio de catálogo del producto según el modo elegido para el item — el
// controller/validator ya garantizó que el producto tiene ese precio
// cargado (o que se mandó pricing_mode="custom" con un custom_price).
const CATALOG_PRICE_FIELD: Record<
  Exclude<QuotationItemPricingMode, "custom">,
  "price_unit" | "price_hundred" | "price_half_thousand" | "price_thousand"
> = {
  unit: "price_unit",
  hundred: "price_hundred",
  half_thousand: "price_half_thousand",
  thousand: "price_thousand",
};

class MissingProductPriceError extends Error {}

const resolveBasePrice = (
  product: ProductModel,
  pricingMode: CreateQuotationItemInput["pricing_mode"],
  customPrice: number | null | undefined
) => {
  if (pricingMode === "custom") {
    if (customPrice === null || customPrice === undefined) {
      throw new MissingProductPriceError(`El item de "${product.name}" necesita un precio personalizado`);
    }
    return Number(customPrice);
  }

  const field = CATALOG_PRICE_FIELD[pricingMode];
  const price = product[field];
  if (price === null || price === undefined) {
    throw new MissingProductPriceError(
      `El producto "${product.name}" no tiene cargado un precio ${PRICING_MODE_LABEL[pricingMode]}`
    );
  }
  return Number(price);
};

// `valid_until` es DATEONLY (solo fecha, sin hora) — se devuelve como
// "YYYY-MM-DD" para que coincida con el tipo que ya declara
// QuotationAttributes (string | null), igual que cuando lo manda el body.
// Se cuenta desde el día de emisión EN LIMA: antes se tomaba el día UTC, así
// que una cotización emitida después de las 7 p. m. arrancaba a contar desde
// "mañana" y quedaba vigente un día de más.
const computeDefaultValidUntil = async (createdAt: Date, companyId: number): Promise<string> => {
  const days = await getQuotationValidityDays(companyId);
  return addDaysToDateOnly(toBusinessDateOnly(createdAt), days);
};

export interface PricedQuotationItem extends Omit<CreateQuotationItemInput, "discount_type" | "discount_value"> {
  quantity: number;
  unit_price: number;
  subtotal: number;
  discount_type: QuotationItemDiscountType | null;
  discount_value: number | null;
  list_unit_price: number | null;
}

// Valida y cotiza los items de una cotización con las reglas completas
// (producto/técnica de la empresa y activos, técnica según el producto,
// precio cargado en el modo elegido). Lo usan crear y "completar" una
// cotización que llegó desde la web (services/update/quotation_items.service.ts):
// así las dos rutas cobran exactamente igual.
const priceQuotationItems = async ({
  items,
  companyId,
  transaction,
}: {
  items: CreateQuotationItemInput[];
  companyId: number;
  transaction: Transaction;
}): Promise<{ items: PricedQuotationItem[]; subtotal: number; scale: MoneyScale }> => {
  // Decimales de la empresa (02-dic): el precio por unidad con los de PRECIO (4
  // con "Montos con 4 decimales") y el subtotal y los totales con los de MONTO
  // (2 si además tiene "Montos a 2 decimales (precios a 4)"). Los precios
  // escritos a mano no pueden tener más; los calculados se redondean así.
  const { amount: scale, price: priceScale } = await getCompanyMoneyScales(companyId, transaction);
  assertMoneyScale(
    priceScale,
    items.flatMap((item) => [
      { value: item.custom_price, label: "El precio personalizado" },
      { value: item.custom_technique_price, label: "El precio personalizado de la técnica" },
      { value: item.discount_type === "final_price" ? item.discount_value : null, label: "El precio final con descuento" },
    ])
  );
  const productIds = items.map((item) => item.product_id);
  const techniqueIds = items.map((item) => item.technique_id).filter((id): id is number => Boolean(id));

  const [products, techniques, variantsByProduct] = await Promise.all([
    DataBase.instance.product.findAll({ where: { id: productIds }, transaction }),
    techniqueIds.length > 0
      ? DataBase.instance.customization_technique.findAll({ where: { id: techniqueIds }, transaction })
      : Promise.resolve([]),
    loadProductVariants(productIds),
  ]);

  const pricedItems = items.map((item) => {
    const product = products.find((row: ProductModel) => row.id === item.product_id);
    if (!product) throw new Error(`El producto ${item.product_id} no existe`);
    if (product.company_id !== companyId) {
      throw new TenantMismatchError(`El producto "${product.name}" no pertenece a esta empresa`);
    }
    if (product.is_deleted) {
      throw new DisabledCatalogEntityError(`El producto "${product.name}" está deshabilitado`);
    }

    const technique = resolveItemTechnique(product, item.technique_id, techniques, companyId);

    const quantity = resolveQuantity(item.quantity);
    const basePrice = resolveBasePrice(product, item.pricing_mode, item.custom_price);
    // Se redondea el precio unitario ANTES de multiplicar para que
    // "precio unitario × cantidad = subtotal" cuadre exactamente con lo
    // que ve el cliente en el PDF — si se redondeara solo al final, un
    // precio con técnica porcentual (ej. 12.345) mostraría 12.35 pero
    // multiplicaría por 12.345 y el total no cerraría a mano.
    const listUnitPrice = roundMoney(resolveUnitPrice(basePrice, technique, item.pricing_mode, item.custom_technique_price), priceScale);
    // Descuento opcional (21-nov) sobre el precio unitario ya redondeado.
    const discounted = applyItemDiscount(listUnitPrice, item, product.name, priceScale);
    const unitPrice = discounted.unit_price;
    const subtotal = roundMoney(computeItemSubtotal(unitPrice, quantity), scale);

    const variant = resolveItemVariant({
      productName: product.name,
      requestedCode: item.product_code,
      requestedColor: item.color,
      variants: variantsOf(variantsByProduct, Number(item.product_id)),
    });

    return { ...item, ...variant, ...discounted, quantity, unit_price: unitPrice, subtotal };
  });

  const subtotal = roundMoney(pricedItems.reduce((sum, item) => sum + item.subtotal, 0), scale);
  return { items: pricedItems, subtotal, scale };
};

const createQuotation = async ({ input, createdBy }: { input: CreateQuotationInput; createdBy?: number }) => {
  const transaction = await DataBase.instance.sequelize.transaction();

  try {
    const client = await DataBase.instance.client.findOne({ where: { id: input.client_id }, transaction });
    if (!client) throw new Error(`El cliente ${input.client_id} no existe`);
    if (client.company_id !== input.company_id) {
      throw new TenantMismatchError("El cliente seleccionado no pertenece a esta empresa");
    }
    if (client.is_deleted) {
      throw new DisabledCatalogEntityError(`El cliente "${client.name}" está deshabilitado`);
    }

    if (input.business_unit_id) {
      const businessUnit = await DataBase.instance.business_unit.findOne({
        where: { id: input.business_unit_id },
        transaction,
      });
      if (!businessUnit) throw new Error(`La tienda ${input.business_unit_id} no existe`);
      if (businessUnit.company_id !== input.company_id) {
        throw new TenantMismatchError("La tienda seleccionada no pertenece a esta empresa");
      }
    }

    const { items: itemsWithPricing, subtotal, scale } = await priceQuotationItems({
      items: input.items,
      companyId: input.company_id,
      transaction,
    });
    const igvRate = await getIgvRate(input.company_id);
    const total = computeQuotationTotal(subtotal, Boolean(input.includes_igv), igvRate, scale);

    // Cada item arranca en la primera etapa de producción de la empresa
    // (globales + propias, ordenadas) — si aún no hay ninguna configurada,
    // queda sin etapa (null) y el kanban del drawer simplemente no la muestra.
    const stages = await getOrderedProductionStages(input.company_id, transaction);
    const firstStage = stages[0] ?? null;

    // Vigencia: si no se manda explícita (el formulario de crear no la
    // pide), se calcula sola a partir de la configuración de la empresa
    // (o el estándar global de 5 días si no configuró nada, ver
    // getQuotationValidityDays) — antes esto quedaba en null siempre y la
    // cotización nunca vencía sola (pedido explícito del usuario).
    const createdAt = nowUtc();
    const validUntil =
      input.valid_until ?? (await computeDefaultValidUntil(createdAt, input.company_id));

    const quotation = await DataBase.instance.quotation.create(
      {
        id: 0,
        company_id: input.company_id,
        business_unit_id: input.business_unit_id ?? null,
        client_id: input.client_id,
        status: "pending",
        status_changed_at: createdAt,
        subtotal,
        total,
        total_paid: 0,
        includes_delivery: Boolean(input.includes_delivery),
        includes_design: Boolean(input.includes_design),
        includes_igv: Boolean(input.includes_igv),
        notes: input.notes ?? null,
        valid_until: validUntil,
        billing_name: input.billing_name ?? null,
        billing_document_number: input.billing_document_number ?? null,
        production_days: input.production_days ?? null,
        is_deleted: false,
        created_by: createdBy ?? null,
        created_at: createdAt,
        updated_by: null,
        updated_at: null,
      },
      { transaction }
    );

    await DataBase.instance.quotation_item.bulkCreate(
      itemsWithPricing.map((item) => ({
        id: 0,
        quotation_id: quotation.id,
        product_id: item.product_id,
        technique_id: item.technique_id ?? null,
        stage_id: firstStage ? firstStage.id : null,
        product_code: item.product_code ?? null,
        color: item.color ?? null,
        quantity: item.quantity,
        pricing_mode: item.pricing_mode,
        unit_price: item.unit_price,
        discount_type: item.discount_type,
        discount_value: item.discount_value,
        list_unit_price: item.list_unit_price,
        subtotal: item.subtotal,
        created_by: createdBy,
        created_at: nowUtc(),
      })),
      { transaction }
    );

    // El evento va DENTRO de la transacción: si falla al escribirlo, la
    // cotización tampoco se guarda. Antes iba después del commit, así que
    // un fallo acá dejaba una cotización sin su evento "created" y el
    // timeline arrancaba vacío (inconsistencia silenciosa, irreparable
    // sin tocar la BD a mano).
    await logQuotationEvent({
      quotationId: quotation.id,
      action: "created",
      description: `Cotización creada con ${input.items.length} producto(s)`,
      actorId: createdBy,
      transaction,
    });

    await transaction.commit();

    return quotation;
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
};

export { createQuotation, priceQuotationItems, computeDefaultValidUntil, MissingProductPriceError, MissingQuantityError };

