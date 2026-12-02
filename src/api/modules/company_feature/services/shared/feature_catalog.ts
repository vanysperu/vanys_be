import type { FeatureCode, FeatureDefinition } from "../../types/company_feature.types";

// Lo que ve el Super Administrador en Empresas → Funcionalidades.
export const FEATURE_CATALOG: readonly FeatureDefinition[] = [
  {
    code: "supplier_stock",
    label: "Stock de proveedores",
    description: "Lee los Excel de stock de las importadoras y muestra cuánto tiene cada una al cotizar.",
  },
  {
    code: "inventory",
    label: "Almacenes e inventario",
    description: "Almacenes por tienda, ingresos, salidas, transferencias, lotes y kardex.",
  },
  {
    code: "dispatch_guide",
    label: "Guías de remisión",
    description: "Arma la guía de remisión desde una cotización o una transferencia y registra su número y su PDF de SUNAT.",
  },
  {
    // Pedido del usuario (02-dic): "que a las empresas les podamos dejar
    // ingresar y trabajar a 4 decimales". Alcance elegido: todo el dinero.
    code: "four_decimals",
    label: "Montos con 4 decimales",
    description:
      "Precios, cotizaciones, IGV, pagos, gastos, compras, Caja, préstamos y deudas con 4 decimales en vez de 2. Apagarlo no redondea lo ya registrado.",
  },
];

export const isFeatureCode = (value: string): value is FeatureCode =>
  FEATURE_CATALOG.some((feature) => feature.code === value);
