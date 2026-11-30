import { Request, Response } from "express";
import { IToken } from "../../../interfaces/IToken.interface";
import { AppError } from "../../../../core/errors/AppError";
import { asyncHandler } from "../../../../core/utils/asyncHandler";
import { sendXlsx } from "../../../../core/excel/excel_export";
import { resolveListCompanyFilter } from "../../../../core/rbac/companyScope";
import { exportAccountStatementService } from "../services/export/export_account_statement.service";

// Nombre de archivo sin tildes ni espacios ("BCP Soles" -> "bcp-soles").
const slugOf = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "cuenta";

// GET /cash-movement/account-statement/export?paymentAccountId=&dateFrom=&dateTo=
// Estado de cuenta de una cuenta en Excel (30-nov). Es de toda la empresa (el
// saldo de una cuenta no es de una tienda); el Super Administrador elige la empresa.
export const exportAccountStatementController = asyncHandler(async (req: Request, res: Response) => {
  const companyId = resolveListCompanyFilter(req.user as IToken, req.query.companyId);
  if (companyId === null) throw new AppError(400, "Selecciona la empresa", undefined, "COMPANY_REQUIRED");
  const { paymentAccountId, dateFrom, dateTo } = req.query;
  const statement = await exportAccountStatementService({
    companyId,
    paymentAccountId: paymentAccountId === "cash" ? "cash" : Number(paymentAccountId),
    dateFrom: String(dateFrom),
    dateTo: String(dateTo),
  });
  await sendXlsx(res, `estado-de-cuenta-${slugOf(statement.accountName)}-${String(dateFrom)}-a-${String(dateTo)}.xlsx`, statement.sheets);
});
