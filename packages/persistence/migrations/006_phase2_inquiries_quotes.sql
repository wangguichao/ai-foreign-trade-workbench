-- A returned identifier is an untrusted claim. Only the verified attempt is a business FK.
CREATE TABLE IF NOT EXISTS source_events (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  event_id text NOT NULL, source_connection_id text NOT NULL, source_event_id text NOT NULL,
  occurred_at timestamptz NOT NULL, utm_source text, utm_medium text, utm_campaign text,
  product_id text, content_version_id text, raw_payload jsonb NOT NULL, match_note text NOT NULL,
  match_status text NOT NULL CHECK (match_status IN ('matched','unverified','conflict')),
  matched_attempt_id text, CHECK ((match_status='matched')=(matched_attempt_id IS NOT NULL)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, event_id),
  UNIQUE (tenant_id, entity_id, source_connection_id, source_event_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, source_connection_id, source_event_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, matched_attempt_id) REFERENCES publish_attempts
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON source_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS parties (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  party_id text NOT NULL, name text, country text,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, party_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON parties
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS leads (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  lead_id text NOT NULL, source_id text NOT NULL, channel text NOT NULL,
  source_connection_id text, source_event_id text, product_id text,
  inquiry_verbatim text NOT NULL, match_basis text, info_date date NOT NULL, data_gaps text[] NOT NULL,
  single_source boolean NOT NULL, status text NOT NULL CHECK(status IN ('new','qualified','quoting','won','archived')),
  contracting_party text NOT NULL, paying_party text NOT NULL, receiving_party text NOT NULL,
  party_review_status text NOT NULL CHECK(party_review_status IN ('consistent','pending_review','verified')),
  party_verified_by text, party_verified_at timestamptz, party_review_note text,
  merged_into text, merge_reason text,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, lead_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, channel, source_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, source_connection_id, source_event_id),
  CHECK ((source_connection_id IS NULL)=(source_event_id IS NULL)),
  CHECK (merged_into IS NULL OR (merged_into<>lead_id AND status='archived')),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, source_connection_id, source_event_id)
    REFERENCES source_events (tenant_id, entity_id, store_id, workspace, source_connection_id, source_event_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, contracting_party) REFERENCES parties,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, paying_party) REFERENCES parties,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, receiving_party) REFERENCES parties,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, merged_into) REFERENCES leads,
  FOREIGN KEY (tenant_id, entity_id, product_id) REFERENCES products
);

-- Only workflow projections may change. Imported evidence and completed reviews stay intact.
CREATE OR REPLACE FUNCTION protect_lead_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE workflow text[] := ARRAY['status','single_source','merged_into','merge_reason',
  'party_review_status','party_verified_by','party_verified_at','party_review_note'];
BEGIN
  IF TG_OP='DELETE' OR (to_jsonb(OLD)-workflow) IS DISTINCT FROM (to_jsonb(NEW)-workflow)
    OR OLD.merged_into IS NOT NULL
    OR (OLD.party_verified_at IS NOT NULL AND
      (OLD.party_review_status, OLD.party_verified_by, OLD.party_verified_at, OLD.party_review_note)
      IS DISTINCT FROM (NEW.party_review_status, NEW.party_verified_by, NEW.party_verified_at, NEW.party_review_note))
  THEN RAISE EXCEPTION 'immutable lead evidence'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER protect_evidence BEFORE UPDATE OR DELETE ON leads
  FOR EACH ROW EXECUTE FUNCTION protect_lead_evidence();

-- Each draft and approval is a new snapshot. The first version ID is the permanent message ID.
CREATE TABLE IF NOT EXISTS lead_messages (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  lead_id text NOT NULL, message_id text NOT NULL, version_id text NOT NULL,
  version_no integer NOT NULL CHECK(version_no>0), previous_version_id text, recorded_at timestamptz NOT NULL DEFAULT now(),
  direction text NOT NULL CHECK(direction IN ('inbound','outbound')),
  channel text NOT NULL CHECK(channel IN ('email','whatsapp','x_dm','website_form','exhibition')),
  original_text text NOT NULL, source_ref text NOT NULL, missing_fields text[] NOT NULL,
  ai_intent text, ai_translation jsonb, ai_reply_draft text, ai_missing_fields text[] NOT NULL DEFAULT '{}',
  ai_mode text, security_alert boolean NOT NULL, independent_check_ref text, reply_text text,
  status text NOT NULL CHECK(status IN ('received','draft','approved','sent')),
  approved_by text, approved_at timestamptz,
  CHECK ((version_no=1)=(previous_version_id IS NULL) AND (version_no<>1 OR message_id=version_id)),
  CHECK ((status IN ('approved','sent'))=(approved_by IS NOT NULL AND approved_at IS NOT NULL AND reply_text IS NOT NULL)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, version_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, lead_id, version_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, lead_id, message_id, version_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, lead_id, message_id, version_no),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, lead_id) REFERENCES leads,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, lead_id, message_id, previous_version_id)
    REFERENCES lead_messages (tenant_id, entity_id, store_id, workspace, lead_id, message_id, version_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON lead_messages
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS supplier_quotes (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  supplier_quote_id text NOT NULL, product_id text NOT NULL, supplier_name text NOT NULL,
  quote_unit text NOT NULL CHECK(quote_unit IN ('piece','carton','set')),
  units_per_pack integer NOT NULL CHECK(units_per_pack>0 AND (quote_unit<>'piece' OR units_per_pack=1)),
  unit_price_cny numeric NOT NULL CHECK(unit_price_cny>0), tax_included boolean, freight_included boolean,
  freight_cny numeric CHECK(freight_cny>=0), lead_days integer NOT NULL CHECK(lead_days>=0),
  valid_to date NOT NULL, source_ref text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, supplier_quote_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, product_id, supplier_quote_id),
  FOREIGN KEY (tenant_id, entity_id, product_id) REFERENCES products
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON supplier_quotes
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS quotes (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  quote_id text NOT NULL, current_version_id text NOT NULL, lead_id text NOT NULL, product_id text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, quote_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, quote_id, lead_id, product_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, lead_id) REFERENCES leads,
  FOREIGN KEY (tenant_id, entity_id, product_id) REFERENCES products
);

CREATE TABLE IF NOT EXISTS quote_versions (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  quote_id text NOT NULL, version_id text NOT NULL, version_no integer NOT NULL CHECK(version_no>0),
  previous_version_id text, change_reason text NOT NULL,
  lead_id text NOT NULL, product_id text NOT NULL, product_version_id text NOT NULL,
  source_message_id text, supplier_quote_id text,
  qty numeric NOT NULL CHECK(qty>0 AND trunc(qty)=qty), unit_price_usd numeric NOT NULL CHECK(unit_price_usd>0),
  fx_rate_cny_per_usd numeric NOT NULL CHECK(fx_rate_cny_per_usd>0), fx_source text NOT NULL, fx_date date NOT NULL,
  base_variable_cost_cny numeric NOT NULL CHECK(base_variable_cost_cny>=0),
  packaging_delta_cny_per_unit numeric NOT NULL, extra_fees jsonb NOT NULL CHECK(jsonb_typeof(extra_fees)='array'),
  margin_floor numeric NOT NULL DEFAULT 0.15 CHECK(margin_floor>=0 AND margin_floor<1),
  incoterms text NOT NULL, payment_terms text NOT NULL, lead_days integer NOT NULL CHECK(lead_days>=0),
  valid_to date NOT NULL, artwork_ref text, conflict_notes text, packing_terms jsonb,
  bilingual_quote_en text NOT NULL, bilingual_quote_zh text NOT NULL,
  income_cny numeric NOT NULL, cost_cny numeric, profit_cny numeric, margin_pct numeric, min_usd_price numeric,
  margin_delta_pp numeric, sensitivity text, approval_required boolean NOT NULL, approval_reasons text[] NOT NULL,
  CHECK ((version_no=1)=(previous_version_id IS NULL)),
  CHECK (num_nonnulls(cost_cny,profit_cny,margin_pct,min_usd_price) IN (0,4)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, version_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, quote_id, version_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, quote_id, version_no),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, quote_id, lead_id, product_id)
    REFERENCES quotes (tenant_id, entity_id, store_id, workspace, quote_id, lead_id, product_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, quote_id, previous_version_id)
    REFERENCES quote_versions (tenant_id, entity_id, store_id, workspace, quote_id, version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, lead_id, source_message_id)
    REFERENCES lead_messages (tenant_id, entity_id, store_id, workspace, lead_id, version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, product_id, supplier_quote_id)
    REFERENCES supplier_quotes (tenant_id, entity_id, store_id, workspace, product_id, supplier_quote_id),
  FOREIGN KEY (tenant_id, entity_id, product_id, product_version_id)
    REFERENCES product_versions (tenant_id, entity_id, product_id, version_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON quote_versions
  FOR EACH ROW EXECUTE FUNCTION reject_change();
DO $$ BEGIN
  ALTER TABLE quotes ADD CONSTRAINT current_quote_version FOREIGN KEY (tenant_id, entity_id, store_id, workspace, quote_id, current_version_id)
    REFERENCES quote_versions (tenant_id, entity_id, store_id, workspace, quote_id, version_id) DEFERRABLE INITIALLY DEFERRED;
EXCEPTION WHEN duplicate_object THEN NULL; END; $$;

-- The current head plus these immutable receipts determine the production handover gate.
CREATE TABLE IF NOT EXISTS quote_decisions (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  version_id text NOT NULL, decision text NOT NULL CHECK(decision IN ('approved','customer_confirmed')),
  confirmation_ref text, CHECK((decision='customer_confirmed')=(confirmation_ref IS NOT NULL)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, version_id, decision),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, version_id) REFERENCES quote_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON quote_decisions
  FOR EACH ROW EXECUTE FUNCTION reject_change();

INSERT INTO role_grants (tenant_id, entity_id, store_id, workspace, user_id, role_id, action, created_by)
SELECT DISTINCT tenant_id, entity_id, store_id, workspace, user_id, role_id, grant_action, 'migration-006'
FROM role_grants CROSS JOIN (VALUES ('inquiry'),('quote'),('message.approve'),('quote.approve'),('quote.confirm')) a(grant_action)
WHERE action='read' AND (role_id='负责人' OR (role_id='运营' AND grant_action IN ('inquiry','quote')))
ON CONFLICT DO NOTHING;
