import { QueryTypes } from "sequelize";
import { DataBase } from "../../../../../database";
import { AppError } from "../../../../../core/errors/AppError";
import { PaginatedResult } from "../../../../../core/utils/paginate";
import { listSuppliersService } from "../../../supplier/services/list.service";

// Lo justo para elegir el proveedor de una compra: quien registra compras no
// ve el módulo Proveedores, así que no recibe sus datos de contacto.
export interface PurchaseSupplierOption {
  id: number;
  name: string;
  trade_name: string | null;
  document_number: string | null;
}

interface ItemCompanyRow {
  company_id: number | string;
}

/**
 * Proveedores que se ofrecen al registrar o corregir la compra de un item
 * (pedido del usuario, 02-dic: "a qué proveedor le compraste"): los activos de
 * la empresa de la orden, por nombre. La empresa sale del item, nunca de lo que
 * mande el frontend. Con `search` busca por nombre, nombre comercial o
 * documento (la misma búsqueda del módulo Proveedores). Paginado (CLAUDE.md
 * §4). Quien llama ya validó que puede tocar el item.
 */
export async function getPurchaseSupplierOptionsService({
  itemId,
  page,
  limit,
  search,
}: {
  itemId: number;
  page: number;
  limit: number;
  search: string | undefined;
}): Promise<PaginatedResult<PurchaseSupplierOption>> {
  const [item] = (await DataBase.instance.sequelize.query(
    `SELECT po.company_id
     FROM purchase_order_item poi
     INNER JOIN purchase_order po ON po.id = poi.purchase_order_id
     WHERE poi.id = :itemId`,
    { type: QueryTypes.SELECT, replacements: { itemId } }
  )) as ItemCompanyRow[];
  if (!item) throw new AppError(404, "El item no existe");

  const result = await listSuppliersService({
    companyId: Number(item.company_id),
    page,
    limit,
    orderBy: "name",
    orderDir: "asc",
    searchTerm: search,
    status: "active",
  });
  return {
    data: result.data.map(({ id, name, trade_name, document_number }) => ({ id, name, trade_name, document_number })),
    meta: result.meta,
  };
}
