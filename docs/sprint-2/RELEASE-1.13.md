# Release 1.13.0 — cómo subirlo a producción

> Versión **1.13.0** (backend) / **0.13.0** (frontend), rama `main`. Producción está en **1.12.0** (leído de su
> `SequelizeMeta` el 02-dic: las 2 migraciones y el seeder de la 1.12 aplicados, columnas de dinero con 4 decimales).
> Se sube igual que la 1.12: zip en hPanel y reiniciar.

## 1. Qué trae (desde la 1.12.0)

| Para el usuario | Detalle |
|---|---|
| Montos a 2 decimales (precios a 4) | Funcionalidad nueva en Empresas → Funcionalidades (solo Super Administrador). Junto con "Montos con 4 decimales": los precios por unidad (catálogo, precio de cada producto en la cotización, precio final con descuento) siguen con 4 decimales; el subtotal de cada producto, el IGV, el total, los pagos, gastos, compras y Caja quedan en 2. Ejemplo: 333 × S/ 0.5817 = **S/ 193.71**. Sola no hace nada |

## 2. Antes de subir

1. Respaldo de la base de producción (hPanel → phpMyAdmin → Exportar), como siempre.
2. Conservar el zip de la 1.12.0 (`deploy/salida-1.12.0/`).

## 3. Variables de entorno

- **No hay variables nuevas.**
- **No cambiar** `SECRET_HIDDEN_KEY`, `GOOGLE_DRIVE_TOKEN_KEY`, `VAPID_PUBLIC_KEY` ni `VAPID_PRIVATE_KEY`. El
  `variables-entorno.env` que genera `npm run release` trae unas nuevas al azar: ignóralas.

## 4. Subir

1. hPanel → tu app Node.js → subir `deploy/salida/grulla-app.zip` y reiniciar. **No** importar el
   `grulla_produccion.sql`.
2. **No hay migraciones ni seeders nuevos**: la base no cambia.

## 5. Después de subir

- `https://<dominio>/api/health` responde OK.
- **Como Super Administrador:** Empresas → Funcionalidades muestra "Montos a 2 decimales (precios a 4)". Prenderla
  en la empresa que ya tiene "Montos con 4 decimales" (hoy, la empresa 7).
- En esa empresa: una cotización nueva muestra el precio por unidad con 4 decimales y el subtotal, el IGV y el total
  con 2. Las cotizaciones ya creadas con montos de 4 decimales se pasan a 2 editándolas y guardando.

## 6. Validación hecha antes de este release

- **Backend (jest), suite completa:** 84 suites, 752 pruebas en verde (1 omitida por diseño), en una instancia aparte
  sobre la base de desarrollo, con un administrador desechable en vez de admin.qa. `money-four-decimals` 8/8 (2
  nuevas: S/ 193.71, total S/ 238.49 cobrado exacto, pagos y Caja con 4 decimales rechazados, Excel a 2).
- **E2E** (`npm run test:e2e:full`, build de producción, base propia): **68 de 68**, con el bloque nuevo "Precios a 4
  y montos a 2 decimales".
- `tsc` y lint de los dos repos sin errores.

## 7. Si algo sale mal

Volver a subir el zip de la 1.12.0. No hay cambios de base que deshacer (solo queda prendida la funcionalidad, que la
1.12.0 ignora).
