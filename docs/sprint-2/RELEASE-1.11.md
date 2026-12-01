# Release 1.11.0 — cómo subirlo a producción

> Versión **1.11.0** (backend) / **0.11.0** (frontend), rama `main`. Producción está en **1.10.1** (leído de su
> `SequelizeMeta` el 30-nov). Se sube igual que la 1.10: zip en hPanel y reiniciar.

## 1. Qué trae (desde la 1.10.1)

| Para el usuario | Detalle |
|---|---|
| Facturas de gastos generales | Un egreso manual de Caja o una deuda manual a un trabajador puede llevar su factura de compra (botón "Factura"), y si "cuenta para el IGV", resta en el IGV del mes |
| IGV sin cuentas de otra empresa | Una cuenta de pago se marca "Cuenta de otra empresa" (Documentos de la empresa → Cuentas de pago → editar). Lo que entra por ella no cuenta para el IGV a pagar; "¿Cómo se calculó?" lo muestra aparte |
| Obligatorios en Nueva cotización | Asterisco en los campos obligatorios. Al guardar con algo faltante: borde rojo y mensaje en cada campo (también el del producto, que antes no salía), un aviso con la lista de lo que falta y la vista baja al primer error |

## 2. Antes de subir (obligatorio)

1. **Respaldo de la base de producción:** hPanel → Bases de datos → phpMyAdmin → Exportar (rápido, SQL).
2. Conservar el zip de la 1.10.1 (`deploy/salida-1.10.1/`).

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
     - `20261130110000` facturas de gastos generales (`invoice.quotation_id` opcional, `invoice.counts_for_igv`,
       tabla `invoice_expense`);
     - `20261201100000` cuenta de otra empresa (`general_variable.is_third_party`, nace en false).
   - **Seeder (1):** `20261130110100`, permiso del botón "Factura" en gastos generales (a los roles que ya
     vinculan facturas y crean deudas o movimientos de Caja).

## 5. Después de subir

- `https://<dominio>/api/health` responde OK.
- **Grulla Azul:** Documentos de la empresa → Cuentas de pago → editar "BEQ Partners EIRL (BCP- Cuenta
  corriente)" (deshabilitada) → marcar **"Cuenta de otra empresa"** → Guardar. Desde ahí, Caja → "IGV a pagar a
  SUNAT" muestra solo el IGV de Grulla Azul (noviembre: S/ 279.02 con los datos del 30-nov).
- Revisar que el rol **Administrador** tenga el botón "Factura" en un egreso manual de Caja.
- Nueva cotización → "Crear cotización" sin elegir nada: deben salir los mensajes y el aviso de lo que falta.

## 6. Validación hecha antes de este release

- **Backend (jest):** suites nuevas `igv-third-party-account` (4/4) y `general-expense-invoice` (5/5), y 14 suites
  relacionadas (IGV, Caja, cierres, cuentas de pago, facturas, Excel): 99 pruebas en verde, en una instancia
  aparte sobre la base de desarrollo.
- **E2E:** `quotation-required-fields.spec.ts` (empresa desechable) y el E2E del sistema completo
  (`npm run test:e2e:full`, build de producción, base propia): **63 de 63**.
- `tsc` y lint de los dos repos sin errores. `npm run release` compila, arranca el paquete en modo producción y
  carga el .sql en una base limpia antes de entregar el zip.

## 7. Si algo sale mal

Volver a subir el zip de la 1.10.1 y **restaurar el respaldo** del paso 2 (phpMyAdmin → Importar).
