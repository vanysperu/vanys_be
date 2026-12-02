import { Transaction } from "sequelize";
import { DataBase } from "../../../../../database";
import { AppError } from "../../../../../core/errors/AppError";

// Proveedor de una compra (pedido del usuario, 02-dic): opcional, de la MISMA
// empresa de la orden y activo. Mismo mensaje y código que en las facturas de
// compra (invoice_details.ts), así el frontend lo muestra igual.
export async function assertPurchaseSupplier(
  supplierId: number | null,
  companyId: number,
  transaction: Transaction
): Promise<void> {
  if (supplierId === null) return;
  const supplier = await DataBase.instance.supplier.findOne({
    where: { id: supplierId, company_id: companyId, active: true },
    attributes: ["id"],
    transaction,
  });
  if (supplier) return;
  throw new AppError(400, "El proveedor no existe o no es de esta empresa", undefined, "SUPPLIER_NOT_FOUND");
}

// Nombre del proveedor al momento de la corrección, para el historial (aunque
// después se renombre o se deshabilite).
export async function supplierNameOf(supplierId: number | null, transaction: Transaction): Promise<string | null> {
  if (supplierId === null) return null;
  const supplier = await DataBase.instance.supplier.findByPk(supplierId, { attributes: ["name"], transaction });
  return supplier?.name ?? null;
}
