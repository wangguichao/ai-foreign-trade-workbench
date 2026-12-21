CREATE TABLE IF NOT EXISTS users (
  tenant_id text NOT NULL, entity_id text NOT NULL, user_id text NOT NULL,
  email text NOT NULL, display_name text NOT NULL, password_hash text NOT NULL,
  role_id text NOT NULL CHECK (role_id IN ('资料员','运营','负责人','管理员','财务')),
  must_change_password boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, user_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(tenant_id, entity_id, lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  session_id text PRIMARY KEY, token_hash text NOT NULL UNIQUE,
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL,
  user_id text NOT NULL, role_id text NOT NULL,
  expires_at timestamptz NOT NULL, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, user_id) REFERENCES users
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(tenant_id, entity_id, user_id);

CREATE TABLE IF NOT EXISTS workspace_settings (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL,
  brand_name text NOT NULL, store_name text NOT NULL, social_handle text NOT NULL,
  landing_url text, cta_text text NOT NULL, default_timezone text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);
CREATE TABLE IF NOT EXISTS archive_events (
  event_id text PRIMARY KEY, tenant_id text NOT NULL, entity_id text NOT NULL,
  object_type text NOT NULL CHECK (object_type IN ('product','media')), object_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('archive','restore')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), created_by text NOT NULL,
  sequence_no bigint GENERATED ALWAYS AS IDENTITY,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);
CREATE INDEX IF NOT EXISTS archive_latest ON archive_events(tenant_id, entity_id, object_type, object_id, sequence_no DESC);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON archive_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS channel_credentials (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('x','facebook_page','wordpress')),
  config_enc text NOT NULL, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_by text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, channel),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores
);
ALTER TABLE content_versions ALTER COLUMN tracking_url DROP NOT NULL;
