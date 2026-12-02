# Módulo: cash_movement (Caja)

## Código de módulo (RBAC)
`cash_movement`

## Endpoints
| Método | Ruta                       | Acción       | Requiere módulo |
|--------|----------------------------|--------------|-----------------|
| GET    | /cash-movement/list        | list (pag)   | cash_movement   |
| GET    | /cash-movement/month-summary?period=YYYY-MM | resultado del mes + IGV estimado + neto (`cash_movement.monthSummary.endpoint`) | cash_movement |
| POST   | /cash-movement/create      | create       | cash_movement   |
| PUT    | /cash-movement/disable/:id | disable      | cash_movement   |
| PUT    | /cash-movement/update/:id  | update (corregir) | cash_movement |
| GET    | /cash-movement/:sourceId/corrections?source=<fuente> | historial de correcciones de CUALQUIER fila de Caja (pag; `source` por defecto `manual`) | cash_movement |
| *      | /cash-movement/transfer/... | transferencias entre cuentas (list/create/update/disable) | cash_movement — ver [`cash_transfer`](../cash_transfer/README.md) |

## Vistas de frontend vinculadas
- cash_movement.list

## Botones/acciones vinculadas
- cash_movement.create.button
- cash_movement.disable.button
- cash_movement.accountStatement.export.button (estado de cuenta en Excel, 30-nov; ver al final)
- cash_movement.transfer.create.button / .update.button / .disable.button y
  cash_movement.transfer.list.endpoint (transferencias entre cuentas, ver
  [`cash_transfer`](../cash_transfer/README.md))
- cash_movement.update.button (corregir; lo tienen los roles con disable)
- cash_movement.corrections.button (ver historial de cualquier fila; tipo
  botón porque `/auth/my-access` solo expone botones: el frontend decide si el
  badge "Corregido (n)" es clickable. Lo tienen los roles con
  cash_movement.list.endpoint)

Sembrados en `20261101100100-seed-cash-movement-correction-resources.js` y
renombrados/completados por `20261101110100-seed-money-correction-resources.js`.

### Corregir desde Caja una fila que NO es manual
Caja no tiene endpoint de corrección para pagos, gastos, compras, deudas ni
reposiciones: el lápiz de cada fila abre el diálogo del módulo dueño, que
llama a SU endpoint. Botón por fuente: manual `cash_movement.update.button`,
`quotation_payment` `payment.update.button`, `quotation_expense`
`cotizacion.expense.update.button` (o
`purchase_order.purchase.update.button` si la fila trae `purchase_id`),
`employee_debt` `employee_debt.update.button`, `employee_debt_payment`
`employee_debt.payment.update.button`. Anular desde Caja: solo filas manuales.

## Reglas de negocio propias del módulo
- **Caja = dinero que REALMENTE entra o sale de la empresa.** Cada fila
  trae `moves_cash`: un gasto que un trabajador pagó con su plata (compra
  de orden o deuda manual) se lista para saber quién lo pagó, pero con
  `moves_cash: false` y no suma — la empresa no soltó nada. Su egreso es la
  **reposición** (`employee_debt_payment`), en su fecha, por su monto y
  desde su cuenta (ver [`employee_debt`](../employee_debt/README.md)).
- El listado es **mixto**: combina los movimientos manuales de esta tabla
  con los pagos, gastos, deudas manuales y reposiciones que registran otros
  módulos (fuentes `manual`, `quotation_payment`, `quotation_expense`,
  `employee_debt`, `employee_debt_payment`). Solo las filas con
  `source = "manual"` se pueden anular desde acá — un pago o un gasto se
  anula en su propio módulo, nunca duplicado como movimiento de caja.
- `category` es un `prefix_id` de `general_variable` (categoría
  `cash_movement_type`), igual criterio que `quotation_payment.method`.
- **Alcance de empresa/tienda**: `company_id` siempre sale de la sesión. El
  `business_unit_id` del body solo se respeta para un usuario sin tienda
  propia (admin de empresa) y se valida que la tienda sea de su empresa; a
  un usuario con tienda asignada se le fuerza la suya
  (`resolveWriteScope`, `core/rbac/writeScope.ts`; el resto vía
  `resolveTargetBusinessUnitId`). **Crear, corregir y anular usan el alcance
  de ESCRITURA**: el permiso "ver todas las tiendas" solo amplía la lectura,
  así que un gestor con ese permiso crea/corrige/anula únicamente en su
  tienda (otra tienda = 404; una fila sin tienda también queda fuera para un
  usuario con tienda propia). Un usuario de empresa sin empresa asignada
  recibe 403 `NO_COMPANY_SCOPE`.
- **Cierre mensual de caja (fase 2)** — mismas reglas para las 5 fuentes de
  Caja (manual, pago, gasto, compra, reposición):
  - **Crear** con fecha en un mes CERRADO → 409 `CASH_PERIOD_CLOSED`
    (`assertCashPeriodOpen`; errors `{ period, first_open_date }`).
  - **Corregir / anular / restaurar** una fila de un mes cerrado: se permite,
    pero se aplica EN EL LUGAR y, si cambia su efecto en caja (monto, cuenta,
    fecha, anulado), se registra como **ajuste** (`beginCashChange` /
    `complete` de `core/money/cashPeriod.ts`): la fila del historial queda con
    `money_correction.kind = 'adjustment'` y se insertan dos patas en
    `cash_adjustment_entry` (`hold` en la fecha original, que deja el mes
    cerrado exactamente como se cerró, y `posting` con fecha de hoy, que lleva
    la diferencia al mes abierto). Los valores derivados (saldo de la
    cotización, lo repuesto de cada deuda, estado del item) salen de la fila
    corregida, como siempre.
  - Hacer un ajuste exige el permiso `cash_closing.adjust.button` (o Super
    Administrador) → si no, 403 `CASH_PERIOD_ADJUST_FORBIDDEN`.
  - Anular/restaurar acepta `reason` opcional en el body (5–500); es
    obligatorio solo cuando el cambio es un ajuste → 400
    `ADJUSTMENT_REASON_REQUIRED` (nada se aplica). En un mes abierto, el
    motivo se ignora y no se registra historial (igual que la fase 1).
  - Mover la fecha A un mes cerrado (o a otro día dentro de él) → 409
    `CASH_PERIOD_CLOSED`. La fecha solo puede quedarse igual o pasar a un mes
    abierto.
  - Cambios que no mueven caja (descripción, notas, N° de operación,
    categoría, cantidad, solo el vínculo) en una fila de un mes cerrado: una
    corrección normal, sin patas.
  - Sin caja configurada (`cash_ledger`) o fila anterior al mes de inicio:
    exactamente como en la fase 1, sin restricciones ni patas.
  - Las respuestas de corregir/anular traen `kind` (`correction` |
    `adjustment`) y `adjusted_period` (`YYYY-MM` o null); el log y el evento
    de la cotización agregan "(ajuste de octubre 2026, registrado el …)".
  - Body opcional de `PUT /cash-movement/disable/:id`: `{ reason?: string }`.
  Sin esa validación, un admin podía registrar plata contra una tienda de
  otra empresa y el movimiento quedaba huérfano: ninguna vista filtrada por
  tienda lo mostraba, pero los totales de empresa sí lo sumaban.
- `quotation_id` / `purchase_order_id` son solo contexto opcional. Su
  existencia **y** su pertenencia a la empresa se validan en el controller
  (el validator solo revisa la forma del id).
- **Trazabilidad obligatoria**: caja es un libro contable, así que anular o
  reactivar un movimiento escribe una fila inmutable en `log`
  (`module = "cash_movement"`, acción `DISABLE`/`ACTIVE`, con el monto y el
  sentido) dentro de la **misma transacción** que el cambio de estado. Antes
  el toggle solo volteaba `is_deleted` y pisaba `updated_by`/`updated_at`,
  así que anular y reactivar varias veces dejaba un único rastro y no había
  forma de reconstruir quién sacó o devolvió el dinero.
- El toggle toma un lock (`SELECT ... FOR UPDATE`) sobre la fila para que
  dos cambios simultáneos no registren logs contradictorios.

- **Cuenta** de cada ingreso/egreso (`payment_account_id`, `null` =
  efectivo): en movimientos manuales la elige el usuario; en pagos sale del
  pago; en gastos de compras pagadas por un trabajador es la cuenta desde la
  que se le **repuso**.
- Gastos pagados con plata de un trabajador: la fila incluye
  `paid_by_employee_name`, `reimbursement_status`, `reimbursed_amount` y
  `reimbursed_at` ("Pagado por X con su plata · repuesto S/ a de S/ b").
  No tienen cuenta y no suman. Con filtro de cuenta (o de efectivo) no
  aparecen: no salieron de ninguna.
- Reposiciones: con filtro de tienda, cotización u orden, el monto de la
  fila es solo la parte que cubrió deudas de ahí (`reimbursement_total` trae
  el total de la reposición). La tienda de cada parte es la de la
  cotización de la compra o la de la deuda manual.
- **Cuenta de cada gasto**: la compra pagada por la empresa y el gasto
  manual de una cotización guardan desde qué cuenta salió el dinero
  (`quotation_expense.payment_account_id`, `null` = efectivo).
- **Totales**: la respuesta de `list` trae `summary` (`income`, `expense`,
  `transfers`, `adjustments`, `net` y `by_account`) calculado sobre TODO lo
  filtrado — no sobre la página — y solo con lo que mueve caja. Estadísticas
  usa exactamente los mismos fragmentos SQL (`services/shared/cash_flow.sql.ts`).
  `net = income − expense + transfers + adjustments`.
- **Transferencias entre cuentas** (fuente `transfer`, tabla `cash_transfer`):
  cada una se lista como DOS filas (salida de la cuenta origen = `expense`,
  entrada a la cuenta destino = `income`, con `transfer: { from_…, to_… }`). Mueven
  el saldo de cada cuenta pero se suman en `transfers`, nunca en `income`/
  `expense`: pasar plata entre cuentas propias no es ingreso ni egreso (antes se
  registraba como egreso + ingreso manual e inflaba los dos totales). En toda la
  empresa `transfers` da 0; con filtro de cuenta se ve solo su punta. Estadísticas
  no las lee. Se registran/corrigen/anulan en `/cash-movement/transfer/...`.
- Los pagos anulados (`is_deleted`) ya no aparecen como ingreso.
- Filtros de `list`: `direction`, `source` (las 5 fuentes + `transfer`),
  `paymentAccountId` (id o `cash`), `category`, `quotationId`,
  `purchaseOrderId`, `dateFrom`/`dateTo`, y `companyId` solo para el Super
  Administrador (sin él, sus totales mezclan todas las empresas).
- Validaciones de un movimiento manual (compartidas con todo lo que mueve
  dinero, `core/validators/money.validator.ts`): monto > 0 con máximo 2
  decimales; fecha real, no futura (comparada en hora de Lima) y no anterior
  a 2000; cuenta de la empresa y activa.

## Corrección de un movimiento manual (editar en el lugar + historial inmutable)
- **Qué se corrige**: solo filas `source = "manual"` (tabla `cash_movement`).
  El endpoint solo conoce esa tabla; un pago se corrige en Pagos
  (`PUT /payment/update/:id`) y un gasto, deuda o reposición en su módulo.
  En la UI el lápiz solo aparece en filas manuales.
- **`operation_number`** (opcional, máx. 50): al registrar y al corregir. El listado de Caja lo
  devuelve en cada fila (`null` en una fila de plata de un trabajador). No es dinero: agregarlo o cambiarlo en un mes cerrado queda en el historial, sin ajuste.
- **Campos corregibles**: `amount`, `category`, `occurred_at`,
  `payment_account_id`, `description`, `quotation_id`, `purchase_order_id`.
  Ausente en el body = se queda como está; `null` = se limpia. `reason`
  (5–500 caracteres) es obligatorio.
- **`direction` NO se corrige** (400 si viene en el body): un ingreso que
  en realidad era un egreso no es un error de tipeo del monto, es otro
  movimiento. Cambiarle el sentido en el lugar movería el saldo por el
  DOBLE del monto (deja de sumar +X y pasa a restar −X) sin que nadie vea un
  egreso nuevo en el libro. Se anula el movimiento y se registra el
  correcto: quedan dos rastros claros (`log` DISABLE + el nuevo movimiento).
- **Mismas reglas que al crear**: monto y fecha con
  `core/validators/money.validator.ts`; la cuenta nueva con
  `resolvePaymentAccountId` (de la empresa y activa) — conservar la MISMA
  cuenta aunque se haya deshabilitado después sí se permite (igual que la
  edición de un pago); la categoría nueva debe existir y estar activa en
  `cash_movement_type` (global o de la empresa); cotización/orden de la
  misma empresa. Solo se revalida lo que cambió.
- **Guards**: no existe / otra empresa / otra tienda (alcance de escritura,
  `resolveWriteScope`) → 404 (no se confirma que el id
  existe); anulado (`is_deleted`) → 409 `CASH_MOVEMENT_ANNULLED` (primero se
  reactiva); nada cambió → 400 `NO_CHANGES`.
- **Atómico**: una sola transacción con la fila bloqueada (`SELECT ... FOR
  UPDATE`, mismo lock que el toggle): actualiza la fila (`updated_by`/
  `updated_at`, nunca `created_*`), inserta la fila de historial y escribe
  `log` (`UPDATE`, `module = "cash_movement"`). Si algo falla, no queda nada.
- **Historial** (`money_correction`, fuente `manual`; la migración
  `20261101110000-money-correction-and-annulments.js` reemplazó a la antigua
  `cash_movement_correction`): una fila por corrección, nunca se edita ni se
  borra. `previous_values`/`new_values` (JSON) guardan SOLO los campos que
  cambiaron; si cambió la cuenta, también `payment_account_name` de ese
  momento. `reason`, `company_id`, `business_unit_id` y los 4 campos de
  auditoría. El listado de Caja trae `corrections_count` en las 5 fuentes
  (subconsulta sobre el índice `(source_type, source_id, created_at)`, sin
  N+1), `purchase_id` en los gastos que son una compra y `debt_origin` en las
  deudas.
- **Historial genérico** (`GET /cash-movement/:sourceId/corrections?source=`):
  carga la fila de su fuente para resolver empresa/tienda (pago y gasto vía su
  cotización; una reposición, vía las tiendas de las deudas que cubrió) y
  aplica el alcance de LECTURA (un gestor con "ver todas las tiendas" lee el
  historial de su empresa); fuera de alcance = 404.
- **Anulados fuera de Caja**: los gastos/compras anulados
  (`quotation_expense.is_deleted`) no aparecen ni suman (`EXPENSE_ACTIVE_SQL`
  en `cash_flow.sql.ts`, usado también por Estadísticas).
- **Por qué los saldos cuadran**: no hay saldo guardado en las filas de
  dinero (el cierre de caja guarda su foto aparte y, para los meses
  cerrados, se suman también las patas de `cash_adjustment_entry`). `summary` (income/expense/net/by_account) y Estadísticas
  (`statistics/services/find/kpis.service.ts` y `trend.service.ts`) suman en
  vivo desde `cash_movement`. Corregir la fila hace que el monto viejo deje
  de sumar y el nuevo sume una sola vez, en la cuenta y fecha corregidas.

## Campos especiales
- `payment_account_id` (FK a `general_variable`, `SET NULL`) se agregó en
  `20261018100100-add-payment-account-to-money-movements.js`.
- `occurred_at` es `DATEONLY` (la fecha que declara el usuario, no el
  `created_at` del registro).
- `amount` es `DECIMAL(12,4)` desde el 02-dic (antes 10,2); el tope de los validators es 99 999 999.9999 y los decimales son los de la empresa (4 con "Montos con 4 decimales", 02-dic).

## Resultado del mes e IGV (`services/shared/period_finance.ts`)
Pedido explícito del usuario: ver la ganancia que va del mes, lo que quedó neto en cada
cierre y cuánto IGV hay que pagarle a SUNAT. `getPeriodFinances(scope, periods)` lo calcula
para varios meses en una sola tanda de consultas agrupadas:
- `income` / `expenses` / `adjustments`: los mismos números que Caja y Estadísticas
  (reutiliza `getTrendService` por mes). `result = income − expenses + adjustments`.
- `igv_sales`: IGV contenido en los cobros del mes de cotizaciones con IGV (cada pago lleva
  la proporción `(total − subtotal) / total` de su cotización).
- `igv_purchases`: IGV de las compras registradas "con factura" (módulo invoice) en el mes:
  `monto × tasa / (1 + tasa)` con la tasa vigente de la empresa (Variables Generales).
- `igv_balance = igv_sales − igv_purchases` (negativo = saldo a favor), `igv_payable =
  max(balance, 0)` y `net_after_igv = result − igv_payable`.
- Es una **estimación con criterio de caja** para saber cuánto apartar; el monto oficial lo
  determina el contador con los comprobantes (la pantalla lo dice).

## Pedidos del 21-nov-2026

### Endpoints nuevos
| Método | Ruta                                   | Acción                                     | Recurso RBAC                              |
|--------|----------------------------------------|--------------------------------------------|-------------------------------------------|
| GET    | /cash-movement/igv-breakdown           | cómo se calculó el IGV del mes             | cash_movement.igvBreakdown.button         |
| GET    | /cash-movement/igv-breakdown/export    | ese detalle en Excel                       | cash_movement.igvBreakdown.export.button  |
| GET    | /cash-movement/export                  | Caja en Excel (mismos filtros + resumen)   | cash_movement.export.button               |

### Detalle del IGV (`services/find/igv_breakdown.service.ts`)
- Cada cobro del mes con su IGV (débito) y cada factura de compra con su IGV (crédito), y la cuenta final.
- Los totales salen de `getPeriodFinances` (el recuadro de Caja) y las consultas de detalle usan los mismos
  fragmentos SQL (`IGV_*` en `period_finance.ts`): los dos números nunca se separan. Hasta 1000 líneas por
  lado (`truncated`), los totales siempre son del mes completo.

### Préstamos en Caja (fuente `loan`, módulo loan)
- La salida del préstamo y, de cada cobro, el capital y el interés como filas separadas (`loan.part`).
- El capital va a `transfers` en el resumen (no es ingreso ni egreso: los cierres siguen cuadrando); el
  interés es ingreso (también en el resultado del mes y en Estadísticas). No se corrigen desde Caja.

## Estado de cuenta en Excel (pedido del 30-nov-2026)

| Método | Ruta                                       | Acción                                         | Recurso RBAC                                   |
|--------|--------------------------------------------|------------------------------------------------|------------------------------------------------|
| GET    | /cash-movement/account-statement/export?paymentAccountId=<id\|cash>&dateFrom=&dateTo= | movimientos de UNA cuenta en un rango, con saldos | cash_movement.accountStatement.export.button |

- Botón "Estado de cuenta" en cada tarjeta de "Saldos de caja" (vista `cash_movement.list`). Seeder
  `20261130100000-seed-account-statement-resource.js` (recurso 374), se da a los roles que ya tienen
  `cash_closing.balances.button` (los administradores): el saldo de una cuenta es de toda la empresa, no de una
  tienda. El Super Administrador manda `companyId`.
- Saldo inicial del rango = saldo inicial declarado en Cierres de caja (al día de inicio) + los movimientos
  desde ese día hasta el anterior a `dateFrom`. Si el rango empieza antes del inicio, se descuenta lo que pasó
  entre medio. Sin saldo inicial configurado, parte de 0 y lo avisa en la hoja "Resumen".
- Cada fila (en orden de fecha) trae entrada, salida y el saldo después de ella, con el mismo criterio que el
  resumen de Caja: lo que pagó un trabajador con su plata aparece, pero no mueve la cuenta. El saldo final hasta
  hoy es el mismo que muestra "Saldos de caja". Tope de 20 000 filas, como los demás Excel.
- Errores: 400 `INVALID_RANGE` (desde > hasta), 404 `ACCOUNT_NOT_FOUND` (la cuenta no es de la empresa),
  400 `COMPANY_REQUIRED` (Super Administrador sin empresa).

## Facturas de gastos generales (30-nov-2026)
- Un egreso manual de Caja (y la fila de una deuda manual a un trabajador) puede llevar su factura de compra: botón
  "Factura" en la fila. Se registra en el módulo `invoice` (`POST /invoice/general-expense`, ver su README). El
  listado trae `general_invoice: { id, has_file, series_number }` en esas filas.
- Si la factura está marcada "cuenta para el IGV", su IGV entra en el IGV de compras del mes por la fecha del gasto
  (`IGV_GENERAL_EXPENSES_SQL` en `services/shared/period_finance.ts`); en "¿Cómo se calculó?" sale como "Gasto
  general" (`general_expense: true` en la línea).
- Anular el egreso borra su factura si no tiene archivo (misma transacción).

## IGV sin las cuentas de otra empresa (pedido del 30-nov-2026)
- Grulla Azul cobró un tiempo en la cuenta de BEQ (otra empresa, otro RUC): eso lo facturó BEQ y ese IGV lo pagó
  BEQ, pero el recuadro "IGV a pagar a SUNAT" lo sumaba igual. Ahora una cuenta de pago se puede marcar
  **"Cuenta de otra empresa"** (`general_variable.is_third_party`, ver `variable_general/README.md`) y lo que pasa
  por ella no cuenta para el IGV estimado de la empresa (`period_finance.ts`):
  - **Ventas**: no cuenta un cobro hecho en una cuenta de otra empresa (`ownAccountSql`).
  - **Compras con factura**: no cuenta la de una cotización cobrada SOLO en cuentas de otra empresa
    (`QUOTATION_ONLY_THIRD_PARTY_SQL`: algún pago ahí y ninguno en una cuenta propia ni en efectivo), ni la que se
    pagó desde una cuenta de otra empresa. Una cotización con pagos mixtos sigue contando.
  - **Gastos generales con factura**: no cuenta un egreso de Caja pagado desde una cuenta de otra empresa
    (columna `third_party` de `IGV_GENERAL_EXPENSES_SQL`). Las deudas a trabajadores no tienen cuenta: cuentan.
- Afecta todo lo que usa `getPeriodFinances`: el recuadro de Caja, "¿Cómo se calculó?", su Excel y los cierres.
- "¿Cómo se calculó?" trae `third_party: { accounts, sales_amount, sales_igv, purchases_amount, purchases_igv }`:
  lo que quedó fuera, para mostrarlo aparte (el Excel lo lista en la hoja "Cálculo").
- La caja (ingresos, egresos, saldos y cierres) no cambia: el dinero sí pasó por esas cuentas.

