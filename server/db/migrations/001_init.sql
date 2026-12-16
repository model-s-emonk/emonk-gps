-- Esquema inicial de Emonk GPS (PostgreSQL 14+).
-- Los IDs son texto con prefijo (cli_…, usr_…, dev_…, cmd_…) para que sean los mismos que
-- usa la app y que tendrán las tablas de DynamoDB en producción.

-- ---------- Tenants y usuarios ----------

CREATE TABLE clients (
  id             text PRIMARY KEY,
  name           text NOT NULL,
  country        char(2) NOT NULL CHECK (country IN ('CL', 'MX', 'AR')),
  tax_id         text NOT NULL DEFAULT '',
  contact_name   text NOT NULL DEFAULT '',
  contact_email  text NOT NULL DEFAULT '',
  phone          text,
  -- Marca blanca: logo (URL o data URL), color primario y fondo del logo en el menú
  logo_url       text,
  brand_color    text CHECK (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_bg        text CHECK (logo_bg IN ('light', 'dark', 'brand')),
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id          text PRIMARY KEY,
  -- NULL = administrador de la plataforma (Emonk)
  client_id   text REFERENCES clients (id) ON DELETE CASCADE,
  name        text NOT NULL,
  email       text NOT NULL,
  role        text NOT NULL CHECK (role IN ('platform_admin', 'client_admin', 'client_user')),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'platform_admin') = (client_id IS NULL))
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));
CREATE INDEX users_client_idx ON users (client_id);

-- ---------- Dispositivos ----------

CREATE TABLE devices (
  id           text PRIMARY KEY,
  client_id    text NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- Clave del adaptador en src/core/providers/registry.ts (gps18, corefly, itracksense…)
  provider_id  text NOT NULL,
  -- ID del equipo en la API del proveedor (IMEI casi siempre)
  external_id  text NOT NULL,
  model        text NOT NULL DEFAULT '',
  -- Nombre visible: patente o nombre que le da el cliente
  tag_name     text NOT NULL,
  tags         text[] NOT NULL DEFAULT '{}',
  vehicle      jsonb NOT NULL DEFAULT '{}',   -- {plate, brand, model, year, color, driver}
  sim_iccid    text,
  settings     jsonb NOT NULL,                -- {speedLimitKmh, reportIntervalSec, stopThresholdMin, timezone}
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, external_id)
);
CREATE INDEX devices_client_idx ON devices (client_id);
CREATE INDEX devices_plate_idx ON devices ((vehicle ->> 'plate'));

CREATE TABLE commands (
  id           text PRIMARY KEY,
  device_id    text NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  command_key  text NOT NULL,
  params       jsonb NOT NULL DEFAULT '{}',
  raw_payload  text NOT NULL,
  status       text NOT NULL CHECK (status IN ('queued', 'sent', 'failed')),
  response     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   text NOT NULL
);
CREATE INDEX commands_device_idx ON commands (device_id, created_at DESC);

-- ---------- Datos de los proveedores (nuestra fuente de verdad para lecturas) ----------

-- Cuenta / credencial por proveedor. El secreto NO va acá (en local está en .env.local,
-- en producción en Secrets Manager); se guarda el token de sesión para no re-loguear.
CREATE TABLE provider_accounts (
  id           text PRIMARY KEY,
  provider_id  text NOT NULL,
  session      jsonb,
  health       text NOT NULL DEFAULT 'ok' CHECK (health IN ('ok', 'degraded')),
  last_error   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Último estado conocido de cada equipo de la cuenta del proveedor (registrado o no)
CREATE TABLE device_state (
  provider_id  text NOT NULL,
  external_id  text NOT NULL,
  snapshot     jsonb NOT NULL,
  position_ts  timestamptz,
  saved_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, external_id)
);

-- Historial de posiciones y alarmas que irá llenando el Ingestor (backfill con cursor).
CREATE TABLE positions (
  device_id   text NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  ts          timestamptz NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  speed_kmh   real,
  heading     real,
  altitude    real,
  source      text,
  extra       jsonb,
  PRIMARY KEY (device_id, ts)
);

CREATE TABLE alarms (
  id            text PRIMARY KEY,
  device_id     text NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  type          text NOT NULL,
  ts            timestamptz NOT NULL,
  lat           double precision,
  lng           double precision,
  speed_kmh     real,
  detail        text,
  acknowledged  boolean NOT NULL DEFAULT false
);
CREATE INDEX alarms_device_ts_idx ON alarms (device_id, ts DESC);

-- Cursores de sincronización por equipo y flujo (track, alarms…)
CREATE TABLE sync_state (
  device_id  text NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  flow       text NOT NULL,
  cursor     text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, flow)
);

-- ---------- Estado de la app local ----------

-- Solo entorno local: sesión activa (en producción la reemplaza Cognito)
CREATE TABLE app_state (
  key    text PRIMARY KEY,
  value  jsonb
);
