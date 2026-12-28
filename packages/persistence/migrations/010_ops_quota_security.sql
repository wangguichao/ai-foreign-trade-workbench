-- Prices are CNY per thousand tokens or per image. Each policy revision is permanent.
CREATE TABLE IF NOT EXISTS ai_quota_policies (
  tenant_id text NOT NULL, entity_id text NOT NULL,
  version_no bigint GENERATED ALWAYS AS IDENTITY,
  daily_text_limit integer DEFAULT 200 CHECK (daily_text_limit > 0),
  daily_image_limit integer DEFAULT 40 CHECK (daily_image_limit > 0),
  monthly_text_limit integer DEFAULT 3000 CHECK (monthly_text_limit > 0),
  monthly_image_limit integer DEFAULT 500 CHECK (monthly_image_limit > 0),
  enforce_in_mock boolean NOT NULL DEFAULT false,
  text_unit_cost_cny numeric(15,6) CHECK (text_unit_cost_cny >= 0),
  image_unit_cost_cny numeric(15,6) CHECK (image_unit_cost_cny >= 0),
  updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id,entity_id,version_no),
  FOREIGN KEY (tenant_id,entity_id) REFERENCES entities
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON ai_quota_policies
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS ai_usage_events (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  usage_id text NOT NULL, kind text NOT NULL CHECK (kind IN ('text','image')),
  operation text NOT NULL CHECK (operation IN ('draft','visual','extract','inquiry')),
  mode text NOT NULL CHECK (mode IN ('mock','live')), model_ref text NOT NULL,
  input_tokens bigint CHECK (input_tokens >= 0), output_tokens bigint CHECK (output_tokens >= 0),
  total_tokens bigint CHECK (total_tokens >= 0),
  image_count integer NOT NULL DEFAULT 0 CHECK (image_count >= 0),
  estimated_cost_cny numeric CHECK (estimated_cost_cny >= 0),
  outcome text NOT NULL CHECK (outcome IN ('ok','unconfirmed')),
  object_id text, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind='image') = (operation='visual')),
  PRIMARY KEY (tenant_id,entity_id,usage_id),
  FOREIGN KEY (tenant_id,entity_id,store_id,workspace) REFERENCES stores
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON ai_usage_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE INDEX IF NOT EXISTS ai_usage_period ON ai_usage_events(tenant_id,entity_id,created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_kind ON ai_usage_events(tenant_id,entity_id,kind,created_at DESC);

-- Short-lived pending work. A process crash leaves its slot occupied until the period rolls over.
CREATE TABLE IF NOT EXISTS ai_quota_reservations (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  usage_id text NOT NULL, kind text NOT NULL CHECK (kind IN ('text','image')),
  mode text NOT NULL CHECK (mode IN ('mock','live')),
  created_by text NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,entity_id,usage_id),
  FOREIGN KEY (tenant_id,entity_id,store_id,workspace) REFERENCES stores
);
CREATE INDEX IF NOT EXISTS ai_pending_period ON ai_quota_reservations(tenant_id,entity_id,kind,created_at DESC);

-- One snapshot of both sides of settlement. A failed or unfinished call still occupies a slot.
CREATE OR REPLACE VIEW ai_quota_usage AS
  SELECT tenant_id,entity_id,store_id,workspace,created_by,created_at,kind,mode,
         total_tokens,estimated_cost_cny,
         CASE WHEN outcome='unconfirmed' THEN 1 WHEN kind='image' THEN image_count ELSE 1 END AS units,
         outcome='unconfirmed' AS held
  FROM ai_usage_events
  UNION ALL
  SELECT tenant_id,entity_id,store_id,workspace,created_by,created_at,kind,mode,
         NULL::bigint,NULL::numeric,1,true
  FROM ai_quota_reservations;
