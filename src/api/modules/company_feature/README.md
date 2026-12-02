# Módulo: company_feature (Funcionalidades por empresa)

Sprint 2, base común (plan §3.1). Dice qué tiene contratado cada empresa; el
rol sigue decidiendo qué usuario lo usa (RBAC sin cambios). Los interruptores
viejos que son columnas de `company` (`product_images_enabled`,
`invoice_storage_*`) no se migraron.

## Código de módulo (RBAC)
No es un módulo de menú: sus recursos cuelgan de Plataforma → Empresas
(`platform.company.theme.view`) y no se otorgan a ningún rol (solo Super
Administrador, con `requireSystemRole`). Seeder:
`20261114100100-seed-supplier-module.js`.

## Endpoints
| Método | Ruta                          | Acción | Recurso |
|--------|-------------------------------|--------|---------|
| GET    | /company-feature/:companyId   | catálogo con el estado de cada funcionalidad | `company_feature.get.endpoint` |
| PUT    | /company-feature/:companyId   | `{ features: { codigo: boolean } }` | `company_feature.update.button` |

## Funcionalidades
| Código | Para qué |
|--------|----------|
| `supplier_stock` | Stock de proveedores (ítem 6) |
| `four_decimals` | Montos con 4 decimales (02-dic): todo el dinero de la empresa con 4 decimales en vez de 2. Ver `core/money/company_money_scale.ts` |
| `two_decimal_amounts` | Montos a 2 decimales (precios a 4) (02-dic): junto con `four_decimals`, solo los precios por unidad llevan 4 decimales; todo lo demás (subtotales, IGV, total, pagos, Caja...) queda en 2. Sola no hace nada |

Cada ítem nuevo que necesite una agrega su código en
`types/company_feature.types.ts` y en `services/shared/feature_catalog.ts`.

## Montos con 4 decimales (`four_decimals`) y a 2 decimales con precios a 4 (`two_decimal_amounts`), 02-dic
- Dos escalas por empresa (`getCompanyMoneyScales`): PRECIO (precio por unidad:
  catálogo, precio de cada producto en la cotización, precio final con
  descuento) y MONTO (todo lo demás). Solo `four_decimals`: 4 y 4. Las dos: precio
  4 y monto 2. Ninguna: 2 y 2.
- La consultan todos los services de dinero con `getCompanyMoneyScale(companyId)` (monto) o `getCompanyPriceScale(companyId)` (precio)
  (`src/core/money/company_money_scale.ts`, caché de 30 s que `set_features`
  limpia al instante).
- No bloquea ninguna pantalla ni endpoint: cambia cuántos decimales se escriben,
  se calculan y se muestran (`/access/me` → `features` incluye `four_decimals`).

## Cómo se usa
- `GET /access/me` devuelve `features: string[]` (vacío para el Super
  Administrador, que no tiene empresa).
- Middleware `requireCompanyFeature("supplier_stock")`
  (`src/middlewares/require-company-feature.ts`): 403 `FEATURE_DISABLED` si la
  empresa del usuario no la tiene. El Super Administrador pasa; el service
  valida la empresa que eligió.
- Apagar no borra datos: solo los oculta.

## Tabla
`company_feature (company_id, feature_code, enabled, settings JSON, auditoría)`,
única por `(company_id, feature_code)`.
