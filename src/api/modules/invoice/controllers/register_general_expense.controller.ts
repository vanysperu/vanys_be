import { Request, Response } from "express";
import { IToken } from "../../../interfaces/IToken.interface";
import { asyncHandler } from "../../../../core/utils/asyncHandler";
import { ok } from "../../../../core/utils/response";
import { AppError } from "../../../../core/errors/AppError";
import { registerGeneralExpenseInvoiceService } from "../services/register_general_expense.service";
import { uploadInvoiceFileService } from "../services/upload_file.service";
import { GeneralExpenseSource } from "../types/invoice.types";
import { invoiceActorOf } from "./actor";
import { allowDuplicateOf, countsForIgvOf, invoiceDetailsOf } from "./invoice_details_input";

// POST /invoice/general-expense (JSON o multipart con "file" opcional):
// la factura de una deuda manual a un trabajador o de un egreso manual de
// Caja (30-nov). Mismo criterio que link-purchases: si el archivo falla, la
// factura queda registrada en "Faltan subir" y la respuesta lo dice.
export const registerGeneralExpenseInvoiceController = asyncHandler(async (req: Request, res: Response) => {
  const actor = invoiceActorOf(req.user as IToken);
  const result = await registerGeneralExpenseInvoiceService(
    {
      source: req.body.source as GeneralExpenseSource,
      sourceId: Number(req.body.source_id),
      details: invoiceDetailsOf(req),
      countsForIgv: countsForIgvOf(req) ?? true,
      allowDuplicate: allowDuplicateOf(req),
    },
    actor
  );
  if (!req.file) return ok(res, 201, { ...result, file_uploaded: false, file_error: null }, "Factura registrada");

  try {
    await uploadInvoiceFileService(result.invoice_id, req.file, actor);
    return ok(res, 201, { ...result, file_uploaded: true, file_error: null }, "Factura registrada con su archivo");
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return ok(
      res,
      201,
      { ...result, file_uploaded: false, file_error: error.message },
      `Factura registrada, pero el archivo no se guardó: ${error.message}`
    );
  }
});
