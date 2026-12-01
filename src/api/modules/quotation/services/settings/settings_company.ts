import { IToken } from "../../../../interfaces/IToken.interface";
import { AppError } from "../../../../../core/errors/AppError";
import { resolveTargetCompanyId } from "../../../../../core/rbac/companyScope";

// De qué empresa es la configuración de cotizaciones: un usuario de empresa,
// siempre la suya (sale del token; si manda otra, 403); el Super
// Administrador (sin empresa propia) la elige en la pantalla, igual que en
// Documentos de la empresa.
export const resolveSettingsCompanyId = async (user: IToken, requestedCompanyId: unknown): Promise<number> => {
  if (!user.isSystem && !user.companyId) throw new AppError(400, "Esta configuración es solo para usuarios de una empresa");
  return resolveTargetCompanyId(user, requestedCompanyId, "la configuración de cotizaciones");
};
