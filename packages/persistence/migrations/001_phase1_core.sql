-- Phase 1. The migration runner wraps all DDL in one transaction.
CREATE TABLE IF NOT EXISTS tenants (tenant_id text PRIMARY KEY, name text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only history'; END; $$;

CREATE TABLE IF NOT EXISTS entities (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id),
  FOREIGN KEY (tenant_id) REFERENCES tenants
);

CREATE TABLE IF NOT EXISTS stores (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);

CREATE TABLE IF NOT EXISTS role_grants (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  user_id text NOT NULL, role_id text NOT NULL, action text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, user_id, role_id, action),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);

CREATE TABLE IF NOT EXISTS connector_accounts (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  account_id text NOT NULL, channel text NOT NULL, external_account_id text NOT NULL,
  status text NOT NULL, valid_to timestamptz, credential_ref text, permissions text[] NOT NULL, checked_at timestamptz,
  UNIQUE (tenant_id, entity_id, store_id, workspace, channel, external_account_id), UNIQUE (tenant_id, account_id),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, account_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);

CREATE TABLE IF NOT EXISTS industry_pack_versions (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  pack_version_id text NOT NULL, pack_code text NOT NULL, version_no text NOT NULL, effective_from timestamptz NOT NULL,
  definition jsonb NOT NULL, UNIQUE (tenant_id, entity_id, pack_code, version_no),
  PRIMARY KEY (tenant_id, entity_id, pack_version_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON industry_pack_versions FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS products (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  product_id text NOT NULL, sku text NOT NULL, current_version_id text NOT NULL, UNIQUE (tenant_id, entity_id, sku),
  PRIMARY KEY (tenant_id, entity_id, product_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);

CREATE TABLE IF NOT EXISTS product_versions (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  version_id text NOT NULL, product_id text NOT NULL, version_no integer NOT NULL CHECK (version_no>0),
  previous_version_id text, change_reason text NOT NULL, pack_version_id text NOT NULL,
  name_zh text NOT NULL, name_en text NOT NULL, specs jsonb, material text, base_unit text, pack_unit text,
  units_per_pack numeric CHECK (units_per_pack>0 AND trunc(units_per_pack)=units_per_pack),
  moq numeric CHECK(moq>0), moq_unit text, lead_days numeric, lead_basis text, certificates jsonb,
  shared_banned_terms text[] NOT NULL, flags jsonb NOT NULL,
  UNIQUE (tenant_id, entity_id,product_id,version_no), UNIQUE (tenant_id, entity_id,product_id,version_id), UNIQUE (tenant_id, entity_id,version_id,pack_version_id),
  CHECK ((version_no=1)=(previous_version_id IS NULL)),
  PRIMARY KEY (tenant_id, entity_id, version_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, product_id) REFERENCES products,
  FOREIGN KEY (tenant_id, entity_id, pack_version_id) REFERENCES industry_pack_versions,
  FOREIGN KEY (tenant_id, entity_id, product_id,previous_version_id) REFERENCES product_versions (tenant_id, entity_id, product_id,version_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON product_versions FOR EACH ROW EXECUTE FUNCTION reject_change();
DO $$ BEGIN
  ALTER TABLE products ADD CONSTRAINT current_version FOREIGN KEY (tenant_id, entity_id,product_id,current_version_id)
  REFERENCES product_versions (tenant_id, entity_id,product_id,version_id) DEFERRABLE INITIALLY DEFERRED;
EXCEPTION WHEN duplicate_object THEN NULL; END; $$;

CREATE TABLE IF NOT EXISTS product_facts (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  product_version_id text NOT NULL, field_key text NOT NULL, value jsonb, unit text, source_ref text,
  verification text NOT NULL CHECK(verification IN ('verified','unverified','missing')), verified_by text, verified_at timestamptz,
  missing_reason text, owner_role text, allowed boolean NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, product_version_id,field_key),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, product_version_id) REFERENCES product_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON product_facts FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS product_extensions (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  product_version_id text NOT NULL, pack_version_id text NOT NULL, extension_values jsonb NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, product_version_id,pack_version_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, product_version_id) REFERENCES product_versions,
  FOREIGN KEY (tenant_id, entity_id, pack_version_id) REFERENCES industry_pack_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON product_extensions FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS missing_evidence_tasks (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  product_version_id text NOT NULL, pack_version_id text NOT NULL, field_key text NOT NULL, owner_id text NOT NULL, due_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, product_version_id,pack_version_id,field_key),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, product_version_id) REFERENCES product_versions,
  FOREIGN KEY (tenant_id, entity_id, pack_version_id) REFERENCES industry_pack_versions
);

CREATE TABLE IF NOT EXISTS media_versions (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  version_id text NOT NULL, asset_id text NOT NULL, kind text NOT NULL, sha256 text NOT NULL, object_ref text NOT NULL,
  mime text NOT NULL, byte_size numeric NOT NULL CHECK(byte_size BETWEEN 1 AND 10485760), width_px integer NOT NULL, height_px integer NOT NULL, source_ref text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, version_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON media_versions FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS media_parents (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  media_version_id text NOT NULL,parent_version_id text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, media_version_id,parent_version_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, media_version_id) REFERENCES media_versions,
  FOREIGN KEY (tenant_id, entity_id, parent_version_id) REFERENCES media_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON media_parents FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS rights_reviews (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  review_id text NOT NULL, media_version_id text NOT NULL, license_ref text NOT NULL, regions text[] NOT NULL, channels text[] NOT NULL,
  valid_from timestamptz NOT NULL, valid_to timestamptz NOT NULL CHECK(valid_to>valid_from), decision text NOT NULL CHECK(decision IN ('approved','revoked')),
  PRIMARY KEY (tenant_id, entity_id, review_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, media_version_id) REFERENCES media_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON rights_reviews FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS draft_versions (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  version_id text NOT NULL, draft_id text NOT NULL, product_version_id text NOT NULL, pack_version_id text NOT NULL,
  market text NOT NULL, locale text NOT NULL, campaign_id text NOT NULL, owner_id text NOT NULL, generation_id text NOT NULL,
  model_ref text NOT NULL, prompt_version text NOT NULL, evidence_map jsonb NOT NULL, UNIQUE (tenant_id, entity_id, store_id, workspace,version_id,product_version_id,pack_version_id),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, product_version_id,pack_version_id) REFERENCES product_versions (tenant_id, entity_id, version_id,pack_version_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON draft_versions FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS draft_assets (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  draft_version_id text NOT NULL, position integer NOT NULL, media_version_id text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, draft_version_id,position),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, draft_version_id) REFERENCES draft_versions,
  FOREIGN KEY (tenant_id, entity_id, media_version_id) REFERENCES media_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON draft_assets FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS content_versions (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  version_id text NOT NULL, draft_version_id text NOT NULL, product_version_id text NOT NULL, pack_version_id text NOT NULL,
  channel text NOT NULL, account_id text NOT NULL, target_type text NOT NULL, action text NOT NULL, locale text NOT NULL,
  payload jsonb NOT NULL, visual jsonb NOT NULL, tracking_url text NOT NULL, payload_hash text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, draft_version_id,product_version_id,pack_version_id) REFERENCES draft_versions (tenant_id, entity_id, store_id, workspace, version_id,product_version_id,pack_version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, account_id) REFERENCES connector_accounts
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON content_versions FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS preflight_reports (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  report_id text NOT NULL, content_version_id text NOT NULL, account_id text NOT NULL, action text NOT NULL,
  rule_version text NOT NULL, findings jsonb NOT NULL, translation_verified boolean NOT NULL, checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, report_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, content_version_id) REFERENCES content_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON preflight_reports FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS approval_events (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  approval_id text NOT NULL, content_version_id text NOT NULL, account_id text NOT NULL, action text NOT NULL, report_id text NOT NULL,
  decision text NOT NULL CHECK(decision IN ('approved','reset')), digest text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, approval_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, content_version_id) REFERENCES content_versions,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, report_id) REFERENCES preflight_reports
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON approval_events FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS publish_attempts (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  attempt_id text NOT NULL, connector_account_id text NOT NULL, target_key text NOT NULL, content_version_id text NOT NULL,
  action text NOT NULL, approval_id text NOT NULL, idempotency_key text NOT NULL, request_hash text NOT NULL,
  scenario text NOT NULL, status text NOT NULL CHECK(status IN ('pending_receipt','draft_fallback','failed','succeeded')),
  phase text NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now(), checked_at timestamptz, next_check_at timestamptz,
  retry_count integer NOT NULL DEFAULT 0, fence integer NOT NULL DEFAULT 0, lease_until timestamptz,
  external_post_id text, external_url text, receipt_ref text, error_code text,
  UNIQUE (tenant_id, entity_id,store_id,connector_account_id,target_key,content_version_id,action), UNIQUE (tenant_id,connector_account_id,idempotency_key),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, attempt_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, content_version_id) REFERENCES content_versions,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, connector_account_id) REFERENCES connector_accounts,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, approval_id) REFERENCES approval_events
);

CREATE TABLE IF NOT EXISTS attempt_calls (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  attempt_id text NOT NULL, seq integer NOT NULL, phase text NOT NULL, error_code text, receipt_ref text, retry_after timestamptz, finished_at timestamptz,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, attempt_id,seq),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, attempt_id) REFERENCES publish_attempts
);

CREATE TABLE IF NOT EXISTS external_objects (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  connector_account_id text NOT NULL, object_type text NOT NULL, external_post_id text NOT NULL,
  external_url text NOT NULL, attempt_id text NOT NULL, receipt_ref text NOT NULL, UNIQUE (tenant_id,connector_account_id,object_type,external_post_id),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, connector_account_id,object_type,external_post_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, attempt_id) REFERENCES publish_attempts,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, connector_account_id) REFERENCES connector_accounts
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON external_objects FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS mock_receipts (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  attempt_id text NOT NULL, receipt jsonb NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, attempt_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, attempt_id) REFERENCES publish_attempts
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON mock_receipts FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS outbox_events (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  event_id text NOT NULL UNIQUE, attempt_id text NOT NULL, request_id text NOT NULL, event_type text NOT NULL, schema_version integer NOT NULL DEFAULT 1,
  delivered_at timestamptz, available_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, event_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, attempt_id) REFERENCES publish_attempts
);

CREATE TABLE IF NOT EXISTS audit_events (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  store_id text NOT NULL,
  workspace text NOT NULL CHECK (workspace IN ('B2B','B2C')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  event_id text NOT NULL UNIQUE, request_id text NOT NULL, role_id text NOT NULL, action text NOT NULL, object_id text,
  previous_version_id text, version_id text, result text NOT NULL, reason_code text, evidence_ref text, occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, event_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE INDEX IF NOT EXISTS idx_role_grants ON role_grants (tenant_id, entity_id, store_id, workspace,user_id,action);
CREATE INDEX IF NOT EXISTS idx_missing_evidence_tasks ON missing_evidence_tasks (tenant_id, entity_id,owner_id,due_at);
CREATE INDEX IF NOT EXISTS idx_media_versions ON media_versions (tenant_id, entity_id,sha256);
CREATE INDEX IF NOT EXISTS idx_rights_reviews ON rights_reviews (tenant_id, entity_id,media_version_id,created_at);
CREATE INDEX IF NOT EXISTS idx_draft_versions ON draft_versions (tenant_id, entity_id, store_id, workspace,product_version_id,owner_id);
CREATE INDEX IF NOT EXISTS idx_content_versions ON content_versions (tenant_id, entity_id, store_id, workspace,draft_version_id,channel);
CREATE INDEX IF NOT EXISTS idx_preflight_reports ON preflight_reports (tenant_id, entity_id, store_id, workspace,content_version_id,account_id,action);
CREATE INDEX IF NOT EXISTS idx_approval_events ON approval_events (tenant_id, entity_id, store_id, workspace,content_version_id,account_id,action);
CREATE INDEX IF NOT EXISTS idx_publish_attempts ON publish_attempts (status,next_check_at);
CREATE INDEX IF NOT EXISTS idx_outbox_events ON outbox_events (delivered_at,available_at);
CREATE INDEX IF NOT EXISTS idx_audit_events ON audit_events (tenant_id, entity_id,object_id,occurred_at,event_id);
CREATE INDEX IF NOT EXISTS idx_audit_request ON audit_events (tenant_id, entity_id,request_id);
