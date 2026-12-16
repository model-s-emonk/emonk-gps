# Arquitectura objetivo en AWS (serverless)

Objetivo: casi cero mantenimiento de servidores, costo proporcional al uso y escalar a
decenas de miles de equipos de **varios fabricantes**, cada uno con su API.

```
                    ┌──────────── CloudFront + S3 (SPA React) ────────────┐
Usuarios ──HTTPS──▶ │                                                      │
                    └──────┬───────────────────────────────────────────────┘
                           │ JWT (Cognito)
                    API Gateway (HTTP API) ──▶ Lambdas "api" (Node 22, TS)
                           │        │                  │
                           │        │ LECTURA          │ CONTROL (comandos, config,
                           │        ▼                  │ abrir sesión en vivo)
                           │  NUESTRA BASE             ▼
                           │  DynamoDB: device_state,  Command service ──▶ API del proveedor
                           │  positions, alarms,       (Lambda, sin reintentos)
                           │  commands, sync_state,
                           │  live_sessions            ▲ escribe
                           │  S3 Parquet + Athena      │
                           │        ▲                  │
             ┌─────────────┴────────┴─── INGESTA ──────┴───────────────────────┐
             │                                                                  │
  EventBridge Scheduler ─▶ Ingestor pull (1 Lambda por cuenta de proveedor) ────┤
  Step Functions Express ─▶ "hot loop" de seguimiento en vivo (5–10 s) ─────────┤
  Webhooks (proveedores push) ─▶ API GW ─▶ SQS ─▶ Lambda normalizer ────────────┤
  Equipos TCP (GT06…) ─▶ NLB ─▶ ECS Fargate listener ─▶ Kinesis ────────────────┘
                                                              │
                                              Lambda reglas (alarmas propias,
                                              geocercas, avisos)
```

## Principios

1. **Nuestra base es la fuente de verdad para toda lectura.** Mapa, historial, alarmas y
   reportes leen de DynamoDB/S3; la UI y la API pública **nunca** llaman al proveedor para
   leer. Si un proveedor se cae, la plataforma sigue funcionando y muestra "último dato hace X".
2. **Solo dos servicios hablan con proveedores**: el **Ingestor** (lectura) y el
   **Command service** (escritura/control). Ambos usan el mismo contrato
   `GpsProviderAdapter` (`src/core/providers/types.ts`).
3. **Lo único "en vivo" hacia el proveedor**: enviar comandos / cambios de configuración y el
   seguimiento en tiempo real. Este último se resuelve con *polling acelerado* del equipo
   observado: el ingestor lo consulta más seguido y lo guarda; la UI sigue leyendo de nuestra base.
4. **Todo se guarda normalizado** en el modelo canónico (`src/core/domain.ts`: WGS84, UTC,
   enums propios) **y en crudo** en S3, para poder reprocesar si mejora un adaptador.

## Flujos de ingesta

| Flujo | Disparador | Proveedor → nuestra base |
|---|---|---|
| **Estado (snapshot)** | EventBridge cada 1 min **por cuenta de proveedor** | `getSnapshots()` en lote: 芯跃 `getDeviceInfoPage` (20/pág.), iTracksense `GetCurrentVehicleInfoByDeviceIDs` (lotes de 100, o vacío = todos). Se escribe `device_state` y, si cambió la posición, un punto en `positions` |
| **Tiempo real (polling acelerado)** | La UI abre la vista en vivo de un equipo → `POST /devices/{id}/live` crea un registro en `live_sessions` (expira en 2 min; la UI renueva cada 60 s) | Step Functions Express por cuenta de proveedor: bucle `Wait 5–10 s` → `getSnapshots()` **solo de los equipos con sesión activa**, en un lote. Termina solo cuando no quedan sesiones. La UI sigue leyendo `device_state` |
| **Historial completo (backfill)** | Cada 15 min + pasada nocturna | El snapshot de 1 min pierde los puntos intermedios (los equipos reportan cada 10–30 s). Por equipo **que se movió** desde `sync_state.trackCursor`: 芯跃 `gpsTrackList` (≤31 d), iTracksense `GetHistoryVehicleInfoAdv` (tramos de 1 día). Dedupe por `(deviceId, gpsTime)`; avanza el cursor solo si la escritura fue exitosa |
| **Alarmas** | Cada 1–5 min con cursor | 芯跃 `alarmist`, iTracksense `GetAlarmbyDeviceID` (acepta varios equipos) → `alarms` con dedupe por id. Además, **motor de reglas propio** sobre `positions` (exceso de velocidad, geocercas, sin reporte) para que las alarmas sean iguales en todos los fabricantes |
| **Comandos / configuración** | Acción del usuario (síncrono vía API) | `commands` (`pending`) → `sendCommand()` → `sent` / `failed`. La respuesta del equipo se obtiene por polling (`getCommandResponses()`: iTracksense `GetDeviceSendMsgRecords`) durante unos minutos → `confirmed`. La configuración **deseada** vive en nuestra base y se marca `pending → applied` cuando el equipo confirma |
| **Catálogo de equipos** | Diario / al conectar una cuenta | `listDevices()` para importar IMEIs nuevos, detectar equipos dados de baja y conciliar con nuestra tabla de dispositivos |

Proveedores **push** (webhooks) y **TCP** (GT06) no necesitan polling: entran por SQS/Kinesis
al mismo normalizador y escriben en las mismas tablas. El seguimiento en vivo ya es en tiempo real.

## Resiliencia

- **Limitador por cuenta de proveedor** (token bucket en DynamoDB) configurado con
  `ProviderInfo.limits` (QPS y cuotas diarias por endpoint). Prioridad: comandos > en vivo >
  snapshot > alarmas > backfill. Si la cuota diaria se acerca al límite, el backfill se pospone.
- **Circuit breaker por cuenta**: tras N fallos seguidos se pausa la ingesta de esa cuenta
  (con reintentos espaciados) y se marca `provider_accounts.health = degraded`. La UI muestra
  el dato almacenado con su antigüedad; nada se cae.
- **Reintentos solo en lectura**. Los comandos **jamás** se reintentan solos (evita cortes de
  motor duplicados); el usuario ve `failed` y decide.
- **Token compartido**: para proveedores con sesión (iTracksense emite un token nuevo en cada
  login), el token se cachea en `provider_accounts` y todas las Lambdas lo reutilizan
  (`TokenStore` del adaptador). Relogin único ante "Token invalid".
- **Idempotencia**: toda escritura de posiciones/alarmas es upsert con clave natural, así un
  reintento o un solapamiento de ventanas no duplica datos.
- **Observabilidad**: métricas por cuenta (latencia, errores, 429, antigüedad del último dato)
  y alarma de CloudWatch si `device_state` de una cuenta deja de actualizarse.

## Modelo de datos

DynamoDB salvo indicación.

| Tabla | Claves | Contenido |
|---|---|---|
| `provider_accounts` | `PK=ACCOUNT#id` | proveedor, cliente dueño (opcional: un cliente puede traer su cuenta), ARN del secreto en Secrets Manager, token cacheado y su vencimiento, `health`, límites efectivos |
| `devices` (maestro) | `PK=CLIENT#id`, `SK=DEVICE#id`; GSI `providerId#externalId` | tagName, vehículo, reglas, `accountId` |
| `device_state` | `PK=deviceId` | último snapshot; es lo que lee el mapa |
| `positions` | `PK=deviceId#yyyy-mm-dd`, `SK=gpsTime` | TTL 90 días. Firehose → S3 Parquet (`client/device/fecha`) + Athena para el histórico largo |
| `alarms` | `PK=deviceId`, `SK=ts#id`; GSI por cliente | origen (`provider` / `rules`), texto original del proveedor |
| `commands` | `PK=deviceId`, `SK=createdAt#id` | key, params, payload, estado, respuesta, usuario |
| `sync_state` | `PK=deviceId`, `SK=flujo` | cursores (`trackCursor`, `alarmCursor`), último error |
| `live_sessions` | `PK=accountId`, `SK=deviceId` | `expiresAt` (TTL); la consulta el hot loop |

## Escala y costo (estimación)

Llamadas a proveedores por minuto, solo snapshot (el flujo dominante):

| Equipos | 芯跃 (20 por llamada) | iTracksense (100 por llamada) |
|---|---|---|
| 1.000 | 50/min → 72.000/día | 10/min → 14.400/día |
| 10.000 | 500/min (~8 QPS) → 720.000/día | 100/min → 144.000/día |

- El backfill suma ~1 llamada por equipo **en movimiento** cada 15 min (≈ 30–50 % de la flota
  en horario laboral). Con 芯跃 la cuota del plan de prueba (5.000/día) no alcanza ni para
  100 equipos: **hay que contratar un plan con cuota acorde** antes de producción.
- Escrituras en DynamoDB: 1.000 equipos con un punto cada 30 s ≈ 2,9 M escrituras/día; 10.000
  ≈ 29 M/día. Para bajar costo, `positions` puede agrupar puntos (un ítem por equipo cada 5 min
  con la lista de puntos), dividiendo las escrituras por ~10.
- Lambdas: un ingestor por cuenta corre ~1 s por minuto; costo marginal frente a DynamoDB.
- Costo fijo principal: NAT Gateway con IP fija (~US$35/mes) si algún proveedor exige IP en lista blanca.

## Agnosticismo de proveedor

Todo lo específico de un fabricante vive en `src/core/providers/<proveedor>/`:

- `info.ts`: capacidades, límites, modelos, credenciales que pide y **catálogo de comandos**
  (comando genérico `locate`, `engine_cut`, `report_interval`… → payload nativo).
- `adapter.ts`: implementa `GpsProviderAdapter` y traduce al modelo canónico.

Contrato (`src/core/providers/types.ts`):

| Método | Usado por | Notas |
|---|---|---|
| `getSnapshots(ids)` / `getSnapshot(id)` | Ingestor | En lote según `capabilities.snapshotBatchSize` |
| `getTrack`, `getAlarms`, `getMileage` | Ingestor (backfill) | El adaptador parte los rangos según los límites del proveedor |
| `listDevices` | Ingestor (catálogo) | |
| `getAddress` / `reverseGeocode` | Ingestor | Preferir Amazon Location con caché propia |
| `sendCommand(id, {key, params, payload})` | Command service | `key` permite que un proveedor use endpoints distintos por comando (iTracksense: corte de motor ≠ texto) |
| `getCommandResponses` | Command service | Confirmación de que el equipo aplicó el comando |

El resto (UI, API, almacenamiento, reglas) solo conoce el modelo canónico. Sumar un
fabricante = un adaptador + registrarlo en `registry.ts`. `src/core` es TypeScript puro
(solo `fetch` + WebCrypto) para empaquetarlo tal cual en las Lambdas.

## Proveedores integrados

### 芯跃 (Corefly) Open API v1.0.8 — `src/core/providers/corefly/`

- Firma HMAC-SHA256 en Base64 sobre `X-Api-AppKey`, `X-Api-Body`, `X-Api-Nonce`,
  `X-Api-Timestamp` ordenados alfabéticamente.
- Fechas en `yyyy-MM-dd HH:mm:ss` UTC+8 ↔ ISO UTC.
- Coordenadas **BD09** → WGS84. ⚠️ Fuera de China la conversión igual desplaza ~100–700 m:
  **validar con un equipo real** si el proveedor aplica BD09 también fuera de China
  (flag `coordinatesAreBd09`).
- Partición de rangos: trayectos máx. 31 días, kilometraje y BMS máx. 7 días.
- Reintento solo en `OPEN_API_QPS_EXCEEDED` / `QUOTA_SERVICE_UNAVAILABLE` con `Retry-After`
  y nonce nuevo.
- Cuotas bajas en plan de prueba (5.000 `getDeviceInfo`/día, 300 geocodificaciones/día).
- Lista blanca de IP: las Lambdas deben salir por IP fija (VPC + NAT con Elastic IP).

### iTracksense OpenAPI — `src/core/providers/itracksense/`

- Login `POST /api/user/GetLoginToken {LoginName, PassWord}` → token de 180 días en el header
  `Token`. **Cada login emite un token nuevo**: se cachea por cuenta y se comparte.
- Respuestas `{Code, Data, ErrMsg}`; `Code 401` = token inválido (en algunos endpoints también
  "parámetro inválido", por eso el relogin es uno solo).
- Coordenadas WGS84 y horas UTC nativas (no hay conversión).
- Batería, voltaje, señal GSM, satélites y movimiento vienen en texto libre (`StatusDes`):
  `parseStatusDes()`. Tipos de alarma en texto libre: `mapAlarmType()` por palabras clave
  (se guarda el texto original en `AlarmEvent.detail`).
- Historial `GetHistoryVehicleInfoAdv` por un equipo; se consulta en tramos de 1 día
  (`GPSFlag` impar = GPS, par = LBS/WiFi).
- Comandos por endpoint: `SendQueryStatusCmd`, `SendQueryParamCmd`, `LockVehicleCmd`
  (corte/restauración de motor), `SendTextCmd` (texto libre). Respuestas en `GetDeviceSendMsgRecords`.

### 18GPS OpenAPI — `src/core/providers/gps18/`

Documentación: https://apidoc.18gps.net:4443/web/#/645048599

- GET a `https://openapi.18gps.net/GetDataService.aspx?method=…`. Login `loginSystem`
  (`LoginType=ENTERPRISE`) → `mds` (token) + `id` de la unidad. `errorCode=403` = token
  vencido → relogin único. `RefreshMds` permite renovarlo (1 vez/min).
- **Estado de toda la cuenta en una llamada**: `getDeviceListByCustomId` (hasta 2.500
  equipos). Con `mapType` vacío → WGS84. Respuesta "key + records" (mapa campo→índice).
  En línea si `server_time − heart_time < 25 min`; `su = −9` = nunca activado.
- `statenumber` y `value#` del historial comparten orden: odómetro, combustible, peso, temp.,
  batería de respaldo %, voltaje, satélites, GSM, …, altitud, tipo de posición.
- Historial `getHistoryMByMUtcNew`: páginas de 1.000 puntos (`from` = máximo de la página
  anterior), tiempos en ms UTC. Límite 30 llamadas/min (el adaptador las espacia).
- Alarmas con **código numérico** (tabla de ~130 códigos): historial `alarmOperation` (pide el
  ID interno del equipo, no el IMEI) e incremental `queryLocalAlarmInfoUtc` con cursor
  `max_time` (`pollAlarms`), que es el flujo natural del Ingestor.
- Comandos `SendCommands` → `CmdNo`; si el equipo está desconectado queda **en cola**
  (`USER_LEAVE`). Resultado con `GetCommandResults`, historial con `GetSendCmdList`.
- **Ficha del equipo** (`getDeviceStatus`, tarjeta "Estado del equipo" del Resumen con botón
  Actualizar, sin caché): `loadUser` (modelo, firmware, SIM/ICCID, latido, última posición,
  activación y vencimientos, límite de velocidad) + `GetAdvancedFunctionInfo` (LBS, WiFi,
  alarmas de desconexión, corte de alimentación y ACC). Ambos piden el ID interno, no el IMEI.
  En el XY501, `su` trae el ICCID (en el listado `su` es la velocidad).
- **Intervalo de reporte**: la API no tiene método para leerlo ni cambiarlo. `TimeSet` de
  `GetAdvancedFunctionInfo` es la lista de opciones de la plataforma (0 s … 3 días), no el valor
  activo. La única vía es `SendCommands` con `PASSTHROUGH` y la sintaxis propia del modelo.
- Límite general 60 llamadas/min por cuenta.
- Ofrece **push** de datos (documento PDF aparte): candidato para reemplazar el polling.
- Prueba de conexión real (solo lectura): `npm run probe:gps18` con credenciales en `.env.local`.

## Preguntas abiertas a los proveedores

**18GPS**
1. Comando de **corte de motor** (relé / combustible) por modelo; solo están documentados SAFEON, SAFEOFF y PASSTHROUGH.
2. ¿`mapType` vacío entrega WGS84 también en historial y alarmas?
3. Huso de las fechas en texto (`2026/11/17 09:16:48`); el adaptador asume UTC+8.
4. Unidad del odómetro (`value#` posición 0) y significado de cada bit de `status`.
5. Alta del webhook de push y formato (el PDF menciona compresión GZIP).
6. Manual de comandos del **XY501** (firmware TQ05_OSB7): intervalo de reporte, modo de una
   posición diaria a hora fija o cada N horas, modo recuperación (cada 5 min) y comando para
   consultar la configuración actual. ¿Hay un método de la API para el intervalo, como en la
   web de 18GPS?

**iTracksense**
1. ¿En qué huso interpreta `StartTime`/`EndTime`? (las respuestas son UTC; el adaptador asume UTC, configurable con `paramTzOffsetMin`).
2. Rango máximo y cantidad máxima de puntos de `GetHistoryVehicleInfoAdv`.
3. Catálogo completo de textos de `AlarmType` y si hay un código estable.
4. Límites de QPS / cuotas diarias.
5. ¿Generar un token nuevo invalida los anteriores?
6. Sintaxis de `SendTextCmd` por modelo (LT32, MT06, MT200, LT01), p.ej. intervalo de reporte.

**芯跃 (Corefly)**
1. ¿Coordenadas BD09 también fuera de China?
2. Cuotas y QPS del plan productivo; habilitar `getDeviceInfoPage` en el plan.

## Entornos

| Entorno | Comando | Datos | Proveedores |
|---|---|---|---|
| Demo (GitHub Pages) | `npm run dev` / build | `localStorage` del navegador | Todos simulados |
| **Local** | `npm run local` → http://localhost:5173 | **PostgreSQL** (`DB_*` en `.env.local`); sin `DB_HOST`, `data/local-db.json` | Reales los que tengan credenciales en `.env.local` (hoy 18GPS); el resto simulados |
| Producción (AWS) | CDK | DynamoDB + S3 | Reales, vía Ingestor y Command service |

El entorno local (`server/`) reutiliza las mismas reglas de negocio y permisos de `MockApi`
con otro almacenamiento (`StoreBackend`) y adaptadores reales. **No carga datos de ejemplo**:
arranca solo con el administrador de plataforma (`ADMIN_NAME` / `ADMIN_EMAIL`) y desde ahí se
crean clientes, usuarios y equipos. "Restaurar datos de demo" está deshabilitado.

### PostgreSQL local

- `npm run db:migrate` aplica las migraciones de `server/db/migrations/` (registradas en
  `schema_migrations`) y crea el administrador si no existe. `npm run local` hace lo mismo al
  arrancar, así que basta con levantar el servidor.
- Tablas: `clients`, `users`, `devices`, `commands` (lo que administra la app);
  `provider_accounts` (token de sesión con cada proveedor, nunca la contraseña),
  `device_state` (último estado de cada equipo de la cuenta del proveedor), `positions`
  (historial propio, ver abajo); `alarms` y `sync_state` quedan creadas para el Ingestor de
  alarmas (todavía se consultan en vivo al proveedor); `app_state` (sesión local, la
  reemplaza Cognito).
- **Historial (`positions`)**: el servidor trae cada `INGEST_INTERVAL_MIN` (5) las posiciones
  nuevas de cada equipo registrado de un proveedor real, desde la última guardada (la primera
  vez, las últimas `INGEST_BACKFILL_HOURS`, 24). Al consultar el historial en la app también
  se guarda lo que devuelve el proveedor y se muestra la unión con lo guardado; si el
  proveedor falla, se sirve desde la base. Duplicados descartados por `(device_id, ts)`.
- `server/db/pg.ts` carga los datos en memoria al arrancar y escribe cada cambio en una
  transacción, solo las filas modificadas. Sirve para un único proceso local; en producción
  las Lambdas consultan la base directamente.
- Para un cambio de esquema: agregar `002_….sql` (nunca editar una migración ya aplicada).

`server/cachedAdapter.ts` es un Ingestor mínimo: pide el estado de toda la cuenta como mucho
cada 15 s, lo guarda en `device_state` y, si el proveedor falla, sirve el último estado
guardado.

## Del demo a producción

1. CDK: Cognito, DynamoDB, API Gateway, Lambdas, CloudFront.
2. `HttpApi` en `src/api/` implementando `ApiClient` con `fetch` + JWT; cambiar `src/api/index.ts`.
3. Mover la lógica de autorización de `MockApi` a un middleware en las Lambdas (filtrar siempre por `clientId` del token).
4. Ingestor por cuenta de proveedor (snapshot + backfill + alarmas) con los adaptadores reales y credenciales en Secrets Manager.
5. Command service y `live_sessions` + hot loop.
6. Pipeline de posiciones (DynamoDB + Firehose/S3) y motor de reglas (exceso de velocidad, geocercas).

## Postman

`postman/` tiene la colección **18GPS OpenAPI** (18 llamadas: sesión, cuenta, equipos,
historial, alarmas y comandos) en dos formatos:

- `postman/import/*.json`: para importar en la app de Postman (colección + entorno).
- `postman/collections/` y `postman/environments/`: formato v3 versionado en git
  (`postman collection lint`, `postman collection run`).

La colección inicia sesión sola cuando falta el token (`mds`) y lo renueva tras un 403;
"Equipos y último estado" elige un equipo de prueba para el resto. Solo **06 Comandos →
Enviar comando** actúa sobre el equipo real. El entorno se sube vacío: las credenciales se
completan solo en el Postman de cada uno.
