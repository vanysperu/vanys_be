# Release 1.14.0: cómo subirlo a producción

> Versión **1.14.0** (backend) / **0.14.0** (frontend), rama `main`. Producción está en **1.13.0**: lo leído el
> 02-dic en su `SequelizeMeta` termina en `20261202100000`, y "Montos a 2 decimales" ya está prendida en una empresa.
> Se sube igual que la 1.13: zip en hPanel y reiniciar. **Esta sí trae 1 migración y 2 seeders.**

## 1. Qué trae (desde la 1.13.0)

| Para el usuario | Detalle |
|---|---|
| Proveedor en cada compra | Al registrar o corregir una compra de una orden de compra se elige "Proveedor (opcional)", con buscador. La lista de compras muestra "Proveedor: X". El Gestor y el Especialista eligen de la lista sin ver el módulo Proveedores; crear uno nuevo con "+" sigue siendo de los administradores. La factura nueva y el ingreso al almacén de esa compra quedan con el mismo proveedor. El Excel de órdenes de compra suma la columna "Proveedores" |
| Gráfica de crecimiento | En Estadísticas, debajo de los indicadores. **Mes a mes**: eliges las líneas (entradas, egresos, ganancia neta, resultado de caja, compras y gastos de cotizaciones, gastos generales, ventas ganadas, IGV a pagar) y los meses (6, 12 o 24, este año, el año pasado o fechas propias de hasta 4 años); el año anterior va punteado. Arriba, un resumen del último mes contra el mes anterior y contra el mismo mes del año anterior. **Comparar años**: una métrica, hasta 5 años, de enero a diciembre. También se ve como tabla. Usa los mismos números de Caja |

## 2. Antes de subir

1. Respaldo de la base de producción (hPanel → phpMyAdmin → Exportar), como siempre.
2. Conservar el zip de la 1.13.0 (`deploy/salida-1.13.0/`).

## 3. Variables de entorno

- **No hay variables nuevas.**
- **No cambiar** `SECRET_HIDDEN_KEY`, `GOOGLE_DRIVE_TOKEN_KEY`, `VAPID_PUBLIC_KEY` ni `VAPID_PRIVATE_KEY`. El
  `variables-entorno.env` que genera `npm run release` trae unas nuevas al azar: ignóralas.

## 4. Subir

1. hPanel → tu app Node.js → subir `deploy/salida/grulla-app.zip` y reiniciar. **No** importar el
   `grulla_produccion.sql`.
2. Al arrancar se aplican solos:
   - la migración `20261202120000-purchase-supplier`: agrega la columna `supplier_id` (opcional) a las compras;
     las compras ya registradas quedan sin proveedor;
   - el seeder `20261202120100`: el permiso para elegir proveedor al comprar, para quien registra o corrige compras;
   - el seeder `20261202130100`: el permiso de la gráfica de crecimiento, para quien ya ve Estadísticas.

## 5. Después de subir

- `https://<dominio>/api/health` responde OK.
- `SequelizeMeta` termina en `20261202120000-purchase-supplier.js`.
- **Como Gestor:** en una orden de compra, "Registrar compra" muestra "Proveedor (opcional)" con la lista de
  proveedores de la empresa, sin el "+".
- **Como Administrador:** Estadísticas muestra "Crecimiento de la empresa".

## 6. Validación hecha antes de este release

- **Backend (jest), suite completa:** 86 suites, 759 pruebas en verde (1 omitida por diseño). Se corrió en una
  instancia aparte, sobre la base de desarrollo, con un administrador desechable en vez de admin.qa. Pruebas nuevas:
  `purchase-supplier` (4) y `statistics-growth` (3). Esta última confirma que la gráfica da lo mismo que el resumen
  del mes de Caja.
- **E2E** (`npm run test:e2e:full`, build de producción, base propia): todo en verde, con los nuevos
  `proveedor-compra` y `crecimiento`.
  - En la corrida completa, la lección "Préstamos" del modo enseñanza falló una vez porque un aviso tardó en
    cerrarse; esa parte no cambió en este release.
  - Repetida sola, esa spec pasó 25/25.
- La paleta de la gráfica tiene 8 colores, validados para daltonismo en modo claro y oscuro.
- `tsc` y lint de los dos repos sin errores.

## 7. Si algo sale mal

Volver a subir el zip de la 1.13.0. La columna nueva y los permisos no molestan a la 1.13.0 (los ignora); no hace
falta deshacerlos.
