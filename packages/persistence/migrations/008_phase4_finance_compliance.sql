CREATE TABLE IF NOT EXISTS bank_entries (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  entry_id text NOT NULL, bank_ref text NOT NULL CHECK(btrim(bank_ref)<>''), entry_date date NOT NULL,
  payer_name text NOT NULL, currency text NOT NULL CHECK(currency IN ('USD','GBP','EUR','CNY')),
  gross_amount numeric NOT NULL CHECK(gross_amount>0 AND gross_amount=round(gross_amount,2)),
  bank_fee numeric NOT NULL CHECK(bank_fee>=0 AND bank_fee=round(bank_fee,2)),
  net_amount numeric NOT NULL CHECK(net_amount=gross_amount-bank_fee AND net_amount>=0),
  fx_rate_to_cny numeric CHECK(fx_rate_to_cny>0), fx_source text, fx_date date,
  CHECK(fx_rate_to_cny IS NULL OR currency='CNY' OR (fx_source IS NOT NULL AND fx_date IS NOT NULL)),
  CHECK(currency<>'CNY' OR fx_rate_to_cny IS NULL OR fx_rate_to_cny=1),
  entry_type text NOT NULL CHECK(entry_type IN ('customer_receipt','claim_payout','refund')), evidence_ref text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, entry_id), UNIQUE (tenant_id, entity_id, store_id, workspace, bank_ref)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON bank_entries
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS bank_fx_evidence (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  entry_id text NOT NULL, rate numeric NOT NULL CHECK(rate>0), source text NOT NULL, rate_date date NOT NULL,
  PRIMARY KEY (tenant_id,entity_id,store_id,workspace,entry_id),
  FOREIGN KEY (tenant_id,entity_id,store_id,workspace,entry_id) REFERENCES bank_entries
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON bank_fx_evidence
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS payment_allocations (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  allocation_id text NOT NULL, entry_id text NOT NULL, order_id text NOT NULL,
  allocated_amount numeric NOT NULL CHECK(allocated_amount>0 AND allocated_amount=round(allocated_amount,2)),
  fx_diff_cny numeric, note text,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, allocation_id), UNIQUE (tenant_id, entity_id, store_id, workspace, entry_id, order_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, entry_id) REFERENCES bank_entries,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id) REFERENCES orders
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS fee_allocations (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  fee_id text NOT NULL, order_id text NOT NULL, batch_id text,
  category text NOT NULL CHECK(category IN ('commission','ad','freight','refund','inspection','other')),
  base_cost boolean NOT NULL DEFAULT false CHECK(NOT base_cost OR category='other'),
  amount_cny numeric NOT NULL CHECK(amount_cny>=0 AND amount_cny=round(amount_cny,2)),
  already_deducted boolean NOT NULL, accrual_period text NOT NULL, posting_period text NOT NULL,
  CHECK(accrual_period ~ '^[0-9]{4}-(0[1-9]|1[012])$' AND posting_period ~ '^[0-9]{4}-(0[1-9]|1[012])$'),
  allocation_rule text NOT NULL, status text NOT NULL CHECK(status IN ('estimated','billed','paid')),
  evidence_ref text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, fee_id), UNIQUE (tenant_id, entity_id, store_id, workspace, order_id, evidence_ref, status),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id) REFERENCES orders, FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id) REFERENCES shipment_batches
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON fee_allocations
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS bank_account_changes (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  change_id text NOT NULL, source_message_id text, source_lead_id text,
  party_name text, proposed_account_masked text CHECK(proposed_account_masked ~ '^[*]{4}[0-9]{4}$'),
  bank_name text, source_ref text NOT NULL,
  status text NOT NULL DEFAULT 'pending_independent_verification' CHECK(status='pending_independent_verification'),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, change_id), UNIQUE (tenant_id, entity_id, store_id, workspace, source_message_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, source_message_id) REFERENCES lead_messages,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, source_lead_id) REFERENCES leads
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON bank_account_changes
  FOR EACH ROW EXECUTE FUNCTION reject_change();

-- Backfill existing inbound alerts without duplicating their text in finance.
INSERT INTO bank_account_changes(tenant_id,entity_id,store_id,workspace,created_by,change_id,source_message_id,source_lead_id,source_ref)
SELECT tenant_id,entity_id,store_id,workspace,'migration-008',version_id,version_id,lead_id,'来信 '||version_id
FROM lead_messages WHERE version_no=1 AND direction='inbound' AND security_alert
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS bank_change_events (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  event_id text NOT NULL, change_id text NOT NULL, status text NOT NULL CHECK(status IN ('verified','approved','rejected')),
  independent_channel text CHECK(independent_channel IN ('callback','video','in_person')),
  verification_evidence_ref text, verified_by text, verified_at timestamptz, decision_note text,
  party_name text, proposed_account_masked text CHECK(proposed_account_masked ~ '^[*]{4}[0-9]{4}$'), bank_name text,
  CHECK((status='verified' AND num_nonnulls(independent_channel,verification_evidence_ref,verified_by,verified_at,
    party_name,proposed_account_masked,bank_name)=7) OR (status<>'verified' AND decision_note IS NOT NULL)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, event_id), UNIQUE (tenant_id, entity_id, store_id, workspace, change_id, status),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, change_id) REFERENCES bank_account_changes
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON bank_change_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS compliance_rules (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  rule_id text NOT NULL, scenario text NOT NULL CHECK(scenario IN
    ('tax_9810','eu_gpsr_19','eu_low_value_tariff','ip_media_rights','chargeback_dispute')),
  version_no integer NOT NULL CHECK(version_no>0), country text NOT NULL, category text NOT NULL, channel text NOT NULL,
  effective_from date NOT NULL, effective_to date CHECK(effective_to>=effective_from),
  source_version text NOT NULL, reviewer_role text NOT NULL CHECK(reviewer_role IN ('负责人','资料员','运营','财务')),
  CHECK(scenario<>'tax_9810' OR reviewer_role='财务'),
  checklist text[] NOT NULL CHECK(cardinality(checklist)>0),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, rule_id), UNIQUE (tenant_id, entity_id, store_id, workspace, scenario, version_no)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON compliance_rules
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS compliance_tasks (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  task_id text NOT NULL, rule_id text NOT NULL, order_id text, batch_id text,
  source_ref text NOT NULL, original_location text NOT NULL, due_date date NOT NULL, transaction_date date NOT NULL,
  country text NOT NULL, category text NOT NULL, channel text NOT NULL, reviewer_role text NOT NULL,
  facts jsonb NOT NULL, missing_items text[] NOT NULL,
  status text NOT NULL CHECK(status IN ('open','blocked_unknown_classification')),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, task_id), FOREIGN KEY (tenant_id, entity_id, store_id, workspace, rule_id) REFERENCES compliance_rules,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id) REFERENCES orders, FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id) REFERENCES shipment_batches
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON compliance_tasks
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS compliance_reviews (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  review_id text NOT NULL, task_id text NOT NULL, status text NOT NULL CHECK(status IN ('under_review','resolved')),
  order_id text, batch_id text,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id) REFERENCES orders,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id) REFERENCES shipment_batches,
  evidence_ref text NOT NULL, facts jsonb NOT NULL, missing_items text[] NOT NULL,
  CHECK(status<>'resolved' OR cardinality(missing_items)=0),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, review_id), UNIQUE (tenant_id, entity_id, store_id, workspace, task_id,status),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, task_id) REFERENCES compliance_tasks
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON compliance_reviews
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS evidence_packages (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  package_id text NOT NULL, task_id text NOT NULL, manifest jsonb NOT NULL,
  package_hash text NOT NULL CHECK(package_hash ~ '^[a-f0-9]{64}$'), redaction_summary text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, package_id), FOREIGN KEY (tenant_id, entity_id, store_id, workspace, task_id) REFERENCES compliance_tasks
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON evidence_packages
  FOR EACH ROW EXECUTE FUNCTION reject_change();

-- Also enforce conservation for writers outside the HTTP service.
CREATE OR REPLACE FUNCTION guard_bank_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bank bank_entries%ROWTYPE; allocated numeric;
BEGIN
  SELECT * INTO STRICT bank FROM bank_entries WHERE (tenant_id,entity_id,store_id,workspace,entry_id)=
    (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.entry_id) FOR UPDATE;
  SELECT coalesce(sum(allocated_amount),0) INTO allocated FROM payment_allocations
    WHERE (tenant_id,entity_id,store_id,workspace,entry_id)=
    (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.entry_id);
  IF allocated+NEW.allocated_amount>bank.net_amount THEN RAISE EXCEPTION 'allocation exceeds net'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER guard_allocation BEFORE INSERT ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION guard_bank_allocation();

CREATE UNIQUE INDEX IF NOT EXISTS one_bank_decision ON bank_change_events
  (tenant_id,entity_id,store_id,workspace,change_id) WHERE status IN ('approved','rejected');
CREATE OR REPLACE FUNCTION guard_bank_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM bank_account_changes WHERE (tenant_id,entity_id,store_id,workspace,change_id)=
    (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.change_id) FOR UPDATE;
  IF NOT EXISTS (SELECT FROM role_grants g WHERE (g.tenant_id,g.entity_id,g.store_id,g.workspace,g.user_id)=
    (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.created_by) AND
    ((NEW.status='verified' AND g.action='finance' AND NEW.created_by=NEW.verified_by) OR
     (NEW.status<>'verified' AND g.role_id='负责人' AND g.action='finance.decide')))
    OR EXISTS (SELECT FROM bank_change_events e WHERE (e.tenant_id,e.entity_id,e.store_id,e.workspace,e.change_id)=
      (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.change_id) AND e.status<>'verified')
    OR (NEW.status='approved' AND NOT EXISTS (SELECT FROM bank_change_events e
      WHERE (e.tenant_id,e.entity_id,e.store_id,e.workspace,e.change_id)=
      (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.change_id) AND e.status='verified'))
    THEN RAISE EXCEPTION 'bank change blocked'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER guard_change BEFORE INSERT ON bank_change_events
  FOR EACH ROW EXECUTE FUNCTION guard_bank_change();

-- First deployment can precede seed. Populate existing and newly created stores.
CREATE OR REPLACE FUNCTION seed_compliance(t text, e text, s text, w text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO compliance_rules(tenant_id,entity_id,store_id,workspace,created_by,rule_id,scenario,version_no,
    country,category,channel,effective_from,source_version,reviewer_role,checklist)
  SELECT t,e,s,w,'migration-008',code,code,1,'*','*','*',start_date::date,'PRD 第 7 节 · 模拟核对表 v1',reviewer,items
  FROM (VALUES
    ('tax_9810','2020-01-01','财务',ARRAY['报关单项','出库批次','已售、未售和退件','销售凭证','数量核算']),
    ('eu_gpsr_19','2024-12-13','资料员',ARRAY['制造商','欧盟责任人','商品识别','目标市场语言安全警示','页面快照']),
    ('eu_low_value_tariff','2026-07-01','财务',ARRAY['目的地','申报方式','HS 分类','税率依据']),
    ('ip_media_rights','2020-01-01','运营',ARRAY['素材原件','商标授权','区域','渠道','授权期限']),
    ('chargeback_dispute','2020-01-01','财务',ARRAY['拒付原因','订单','物流四节点','当时退货条款','往来记录'])
  ) AS defaults(code,start_date,reviewer,items)
  ON CONFLICT DO NOTHING;
$$;
CREATE OR REPLACE FUNCTION seed_store_compliance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_compliance(NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace);
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER compliance_defaults AFTER INSERT ON stores
  FOR EACH ROW EXECUTE FUNCTION seed_store_compliance();
SELECT seed_compliance(tenant_id,entity_id,store_id,workspace) FROM stores;

INSERT INTO role_grants (tenant_id,entity_id,store_id,workspace,user_id,role_id,action,created_by)
SELECT DISTINCT tenant_id,entity_id,store_id,workspace,user_id,role_id,grant_action,'migration-008'
FROM role_grants CROSS JOIN (VALUES ('dashboard.read'),('finance'),('finance.decide'),('compliance.read'),
  ('compliance.manage'),('compliance.export')) grants(grant_action)
WHERE action='audit' AND (role_id='负责人' OR grant_action IN ('compliance.read','dashboard.read')
  OR (role_id='财务' AND grant_action IN ('finance','compliance.export'))
  OR (role_id='管理员' AND grant_action='compliance.manage'))
ON CONFLICT DO NOTHING;
