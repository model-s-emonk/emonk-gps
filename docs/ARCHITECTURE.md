# Arquitectura objetivo en AWS (serverless)

Objetivo: casi cero mantenimiento de servidores, costo proporcional al uso y escalar a
decenas de miles de equipos reportando cada 10–30 s.

```
                    ┌──────────── CloudFront + S3 (SPA React) ────────────┐
Usuarios ──HTTPS──▶ │                                                      │
                    └──────┬───────────────────────────────────────────────┘
                           │ JWT (Cognito)
                    API Gateway (HTTP API) ──▶ Lambdas "api" (Node 22, TS)
                           │                         │
                           │                 DynamoDB (tenants, usuarios, equipos,
                           │                 último estado, comandos, alarmas)
                           │                         │
                           │                 DynamoDB "positions" (TTL 90 d) ◀──┐
                           │                 S3 data lake (Parquet) + Athena ◀──┤
                           │                                                    │
             ┌─────────────┴──────────── INGESTA ───────────────────────────────┤
             │                                                                  │
  EventBridge Scheduler ─▶ Lambda poller (por proveedor/cuenta, respeta QPS) ───┤
  (proveedores "pull": 芯跃/Corefly)          │                                  │
                                              ▼                                  │
  Webhooks (proveedores "push") ─▶ API GW ─▶ SQS ─▶ Lambda normalizer ───────────┤
                                                                                 │
  Equipos TCP (GT06, etc.) ─▶ NLB ─▶ ECS Fargate listener ─▶ Kinesis ────────────┘
                                                              │
                                                              └▶ Lambda reglas
                                                                 (alarmas propias,
                                                                 geocercas, avisos)
```

## Piezas

| Capa | Servicio | Por qué |
|---|---|---|
| Frontend | S3 + CloudFront (o Amplify Hosting) | Estático, sin servidores |
| Autenticación | Cognito User Pools | Usuarios por cliente; `custom:clientId` y grupo (`platform_admin`, `client_admin`, `client_user`) en el JWT. Invitaciones por email |
| API | API Gateway HTTP API + Lambda | Un handler por recurso (`/clients`, `/devices`, `/devices/{id}/track`…). La interfaz `ApiClient` (`src/api/types.ts`) es el contrato |
| Datos maestros | DynamoDB (single-table) | `PK=CLIENT#id`, `SK=DEVICE#id / USER#id`; GSI por `providerId#externalId` para resolver un IMEI entrante |
| Último estado | DynamoDB `device_state` | Una fila por equipo, se sobrescribe en cada reporte. El mapa en vivo lee solo de aquí (nunca del proveedor) |
| Historial reciente | DynamoDB `positions` | `PK=deviceId#yyyy-mm-dd`, `SK=ts`, TTL 90 días. Consultas de recorrido de 1–7 días en milisegundos |
| Historial largo / analítica | Firehose → S3 (Parquet, partición `client/device/fecha`) + Athena | Barato para años de datos; reportes de kilometraje, uso, etc. |
| Ingesta pull | EventBridge Scheduler → Lambda | Cada N s consulta al proveedor. Para 芯跃 usar `getDeviceInfoPage` (20 equipos por llamada) |
| Ingesta TCP | ECS Fargate (Spot) detrás de NLB | Único componente con contenedor; necesario para equipos que abren socket directo |
| Tiempo real a la UI | API Gateway WebSocket o AppSync Events | Fase 2. En el MVP el mapa hace polling cada 5 s a `device_state` |
| Mapas / geocodificación | Amazon Location Service | Teselas y dirección inversa con caché propia (no gastar la cuota del proveedor) |
| Secretos | Secrets Manager | AppKey/AppSecret por proveedor y por cuenta (un cliente puede traer su propia cuenta) |
| IaC | AWS CDK (TypeScript) | Mismo lenguaje que app y Lambdas |
| Observabilidad | CloudWatch + alarmas sobre 429/503 del proveedor | La doc de 芯跃 pide monitorear `X-RateLimit-Remaining` |

> Se descarta Amazon Timestream for LiveAnalytics: AWS dejó de aceptar clientes nuevos.
> DynamoDB + S3/Athena cubre el mismo caso con menos costo fijo.

## Agnosticismo de proveedor

Todo lo específico de un fabricante vive en `src/core/providers/<proveedor>/`:

- `info.ts`: capacidades, modelos, credenciales que pide y **catálogo de comandos**
  (comando genérico `reboot`, `locate`, `report_interval`… → payload nativo).
- `adapter.ts`: implementa `GpsProviderAdapter` (`src/core/providers/types.ts`) y traduce
  al modelo canónico (`src/core/domain.ts`): WGS84, UTC, enums propios de alarmas y estado.

El resto (UI, API, almacenamiento, reglas) solo conoce el modelo canónico. Sumar un
fabricante nuevo = un adaptador + registrarlo en `registry.ts`.

`src/core` es TypeScript puro (solo `fetch` + WebCrypto) para empaquetarlo tal cual en las Lambdas.

## Notas sobre la API de 芯跃 (Corefly) v1.0.8

Ya resuelto en `src/core/providers/corefly/adapter.ts`:

- Firma HMAC-SHA256 en Base64 sobre `X-Api-AppKey`, `X-Api-Body`, `X-Api-Nonce`,
  `X-Api-Timestamp` ordenados alfabéticamente.
- Fechas en `yyyy-MM-dd HH:mm:ss` UTC+8 ↔ ISO UTC.
- Coordenadas **BD09** → WGS84. ⚠️ Fuera de China la conversión BD09→GCJ02 igual desplaza
  ~100–700 m; hay que **validar con un equipo real en Chile** si el proveedor aplica BD09
  también fuera de China (flag `coordinatesAreBd09`).
- Partición de rangos: trayectos máx. 31 días, kilometraje y BMS máx. 7 días.
- Reintento solo en `OPEN_API_QPS_EXCEEDED` / `QUOTA_SERVICE_UNAVAILABLE` con `Retry-After`
  y nonce nuevo; **los comandos nunca se reintentan**.

Implicancias de diseño:

- **Cuotas**: plan de prueba = 5.000 `getDeviceInfo`/día. Un solo equipo consultado cada
  30 s ya consume 2.880. Por eso la UI nunca llama al proveedor directo: un poller central
  usa `getDeviceInfoPage` (20 por llamada; hay que pedir que la configuren en el plan) y
  guarda el estado en DynamoDB.
- **Historial propio**: guardando cada posición sondeada tenemos historial independiente del
  proveedor (y de su límite de 31 días), y el mismo formato para todos los fabricantes.
  Para recuperar huecos se puede usar `gpsTrackList` en un job nocturno.
- **Geocodificación**: 300 llamadas/día en plan de prueba → usar Amazon Location + caché.
- **IP whitelist**: las Lambdas que llaman al proveedor deben salir por IP fija
  (VPC + NAT Gateway con Elastic IP), o un pequeño proxy. Es el principal costo fijo (~US$35/mes por NAT).

## Del demo a producción

1. CDK: Cognito, DynamoDB, API Gateway, Lambdas, CloudFront.
2. `HttpApi` en `src/api/` implementando `ApiClient` con `fetch` + JWT; cambiar `src/api/index.ts`.
3. Mover la lógica de autorización de `MockApi` a un middleware en las Lambdas (filtrar siempre por `clientId` del token).
4. Poller de 芯跃 con el adaptador real + credenciales en Secrets Manager.
5. Pipeline de posiciones (DynamoDB + Firehose/S3) y motor de reglas (exceso de velocidad, geocercas).
