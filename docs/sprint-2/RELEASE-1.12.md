# Release 1.12.0 — cómo subirlo a producción

> Versión **1.12.0** (backend) / **0.12.0** (frontend), rama `main`. Producción está en **1.11.0** (leído de su
> `SequelizeMeta` el 02-dic). Se sube igual que la 1.11: zip en hPanel y reiniciar.

## 1. Qué trae (desde la 1.11.0)

| Para el usuario | Detalle |
|---|---|
| Vigencia de las cotizaciones por empresa | Documentos de la empresa → tarjeta **"Vigencia de las cotizaciones"**: días de vigencia (1 a 365). Al cambiarlos, pide confirmar y las Pendientes sin pagos corren su "válida hasta" la diferencia de días |
| Aviso del último día | En la misma tarjeta, **"Avisar el último día de vigencia"** (apagado por defecto): ese día, desde las 8 a. m., llega a la campana y al teléfono de quienes manejan cotizaciones en esa tienda |
| Montos con 4 decimales | Empresas → Funcionalidades → **"Montos con 4 decimales"** (solo Super Administrador): todo el dinero de esa empresa (precios, cotizaciones, IGV, pagos, gastos, compras, Caja, préstamos, deudas, facturas, PDF y Excel) con 4 decimales. Apagado en todas: sin prenderlo, nada cambia |
| Para todas las empresas | Un precio del catálogo o un precio libre de la cotización con más decimales de los permitidos ahora avisa ("admite como máximo 2 decimales") en vez de redondearse en silencio |

## 2. Antes de subir (obligatorio)

1. **Respaldo de la base de producción:** hPanel → Bases de datos → phpMyAdmin → Exportar (rápido, SQL).
2. Conservar el zip de la 1.11.0 (`deploy/salida-1.11.0/`).

## 3. Variables de entorno

- **No hay variables nuevas.**
- **No cambiar** `SECRET_HIDDEN_KEY`, `GOOGLE_DRIVE_TOKEN_KEY`, `VAPID_PUBLIC_KEY` ni `VAPID_PRIVATE_KEY`. El
  `variables-entorno.env` que genera `npm run release` trae unas nuevas al azar: ignóralas.

## 4. Subir

1. hPanel → tu app Node.js → subir `deploy/salida/grulla-app.zip` y reiniciar. **No** importar el
   `grulla_produccion.sql` (es solo para instalar desde cero).
2. Al arrancar, la app aplica **sola** lo pendiente (con candado). Alternativa a mano desde la PC:
   `npm run db:upgrade-production` (primero sin `--aplicar`).
   - **Migraciones (2):**
     - `20261201110000` aviso del último día (`quotation.expiry_alert_sent_for` + índice `(status, valid_until)`);
     - `20261202100000` montos con 4 decimales: las 45 columnas de dinero pasan de 2 a 4 decimales con las mismas
       cifras enteras. Reconstruye 19 tablas y **no cambia ningún valor**. Se simuló el 02-dic contra la definición
       real de las columnas de producción (MariaDB 11): 45 de 45 columnas, conservando nulos y valores por defecto.
       El arranque tarda unos segundos más (en desarrollo, unos 9 s).
   - **Seeder (1):** `20261201110100`, permisos de la vigencia (`GET/PUT /quotation/settings`) para los roles que
     editan Documentos de la empresa (los administradores).

## 5. Después de subir

- `https://<dominio>/api/health` responde OK.
- **Como Administrador:** Documentos de la empresa muestra la tarjeta "Vigencia de las cotizaciones" con
  "Estándar (5 días)" y el aviso apagado.
- **Como Super Administrador:** Empresas → Funcionalidades muestra "Montos con 4 decimales", apagado.
- Una cotización nueva se ve y se calcula igual que antes (2 decimales).
- El aviso del último día corre con el cron de 10 minutos (`/api/internal/jobs/tick`) y, además, cada hora con el
  job interno de la app.

## 6. Validación hecha antes de este release

- **Backend (jest), suite completa:** 84 suites, 750 pruebas en verde (1 omitida por diseño), en una instancia
  aparte sobre la base de desarrollo y con un administrador desechable en vez de admin.qa. Nuevas:
  `quotation-validity-settings` (6/6) y `money-four-decimals` (6/6).
- **E2E** (`npm run test:e2e:full`, build de producción, base propia): sistema completo **64 de 64** (incluye el
  paso nuevo de la vigencia) y `cuatro-decimales` **2 de 2** (vista previa, detalle, catálogo y Caja a 4 decimales).
- La migración de 4 decimales se probó arriba, abajo y arriba en desarrollo.
- `tsc` y lint de los dos repos sin errores. `npm run release` compila, arranca el paquete en modo producción y
  carga el .sql en una base limpia antes de entregar el zip.

## 7. Si algo sale mal

Volver a subir el zip de la 1.11.0. La 1.11.0 funciona con las columnas ya ampliadas a 4 decimales, así que si
ninguna empresa llegó a usar 4 decimales no hace falta tocar la base. Si alguna los usó, o si la actualización de la
base falló a medias, **restaurar el respaldo** del paso 2 (phpMyAdmin → Importar).
