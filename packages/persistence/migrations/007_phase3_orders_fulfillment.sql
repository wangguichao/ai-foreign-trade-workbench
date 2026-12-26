-- Workflow heads permit a guarded transition. Evidence, inventory moves and decisions are append-only.
CREATE TABLE IF NOT EXISTS orders (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  order_id text NOT NULL, order_no text NOT NULL, quote_id text NOT NULL, quote_version_id text NOT NULL,
  lead_id text NOT NULL, product_id text NOT NULL, product_version_id text NOT NULL,
  qty numeric NOT NULL CHECK(qty>0 AND trunc(qty)=qty), unit_price_usd numeric NOT NULL CHECK(unit_price_usd>0),
  currency text NOT NULL CHECK(currency='USD'), sample_ref text NOT NULL CHECK(btrim(sample_ref)<>''),
  artwork_ref text NOT NULL CHECK(btrim(artwork_ref)<>''), inspection_method text NOT NULL CHECK(btrim(inspection_method)<>''),
  handover_status text NOT NULL CHECK(handover_status IN ('draft','in_production','ready_to_ship','released','completed')),
  shipment_released_by text, shipment_released_at timestamptz, shipment_release_note text,
  CHECK(num_nonnulls(shipment_released_by,shipment_released_at,shipment_release_note)=
    CASE WHEN handover_status IN ('released','completed') THEN 3 ELSE 0 END),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, order_id), UNIQUE (tenant_id, entity_id, store_id, workspace, order_no), UNIQUE (tenant_id, entity_id, store_id, workspace, quote_version_id),
  UNIQUE (tenant_id, entity_id, store_id, workspace, order_id, product_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, quote_id, quote_version_id) REFERENCES quote_versions (tenant_id, entity_id, store_id, workspace, quote_id, version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, quote_id, lead_id, product_id) REFERENCES quotes (tenant_id, entity_id, store_id, workspace, quote_id, lead_id, product_id),
  FOREIGN KEY (tenant_id, entity_id, product_id, product_version_id)
    REFERENCES product_versions (tenant_id, entity_id, product_id, version_id)
);

CREATE TABLE IF NOT EXISTS document_versions (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  order_id text NOT NULL, doc_type text NOT NULL CHECK(doc_type IN ('PI','CI','PL','PRODUCTION_HANDOVER')),
  version_id text NOT NULL, version_no integer NOT NULL CHECK(version_no>0), previous_version_id text,
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'), snapshot_hash text NOT NULL,
  CHECK((version_no=1)=(previous_version_id IS NULL)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, version_id), UNIQUE (tenant_id, entity_id, store_id, workspace, order_id, doc_type, version_no),
  UNIQUE (tenant_id, entity_id, store_id, workspace, order_id, doc_type, version_id), UNIQUE (tenant_id, entity_id, store_id, workspace, previous_version_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id) REFERENCES orders,
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id, doc_type, previous_version_id)
    REFERENCES document_versions (tenant_id, entity_id, store_id, workspace, order_id, doc_type, version_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS order_milestones (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  order_id text NOT NULL, milestone_id text NOT NULL,
  milestone_type text NOT NULL CHECK(milestone_type IN ('production','inspection','loading','payment')),
  due_date date NOT NULL, acceptor_role text NOT NULL CHECK(acceptor_role IN ('负责人','运营','资料员')),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted')),
  evidence_ref text, accepted_by text, accepted_at timestamptz,
  CHECK(num_nonnulls(evidence_ref,accepted_by,accepted_at)=CASE WHEN status='accepted' THEN 3 ELSE 0 END),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, milestone_id), FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id) REFERENCES orders
);
CREATE OR REPLACE FUNCTION protect_milestone() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fields text[] := ARRAY['status','evidence_ref','accepted_by','accepted_at'];
BEGIN
  IF TG_OP='DELETE' OR OLD.status<>'pending' OR NEW.status<>'accepted'
    OR (to_jsonb(OLD)-fields) IS DISTINCT FROM (to_jsonb(NEW)-fields)
    THEN RAISE EXCEPTION 'immutable milestone'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON order_milestones
  FOR EACH ROW EXECUTE FUNCTION protect_milestone();

CREATE OR REPLACE FUNCTION protect_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fields text[] := ARRAY['handover_status','shipment_released_by','shipment_released_at','shipment_release_note'];
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.handover_status NOT IN ('draft','in_production') OR NOT EXISTS (
      SELECT FROM quotes q JOIN quote_versions v USING (tenant_id, entity_id, store_id, workspace, quote_id)
      JOIN quote_decisions c USING (tenant_id, entity_id, store_id, workspace, version_id)
      WHERE (q.tenant_id,q.entity_id,q.store_id,q.workspace,q.quote_id)=
        (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.quote_id)
        AND q.current_version_id=v.version_id AND v.version_id=NEW.quote_version_id
        AND v.product_version_id=NEW.product_version_id AND v.qty=NEW.qty AND v.unit_price_usd=NEW.unit_price_usd
        AND (v.artwork_ref IS NULL OR v.artwork_ref=NEW.artwork_ref)
        AND c.decision='customer_confirmed' AND btrim(c.confirmation_ref)<>''
        AND v.cost_cny IS NOT NULL AND (NOT v.approval_required OR EXISTS (
          SELECT FROM quote_decisions a WHERE (a.tenant_id,a.entity_id,a.store_id,a.workspace,a.version_id)=
            (v.tenant_id,v.entity_id,v.store_id,v.workspace,v.version_id) AND a.decision='approved'))
    ) THEN RAISE EXCEPTION 'unconfirmed quote'; END IF;
  ELSIF TG_OP='DELETE' OR OLD.shipment_released_at IS NOT NULL OR
    (to_jsonb(OLD)-fields) IS DISTINCT FROM (to_jsonb(NEW)-fields)
    THEN RAISE EXCEPTION 'immutable order';
  ELSIF NEW.handover_status IN ('released','completed') AND (
    NEW.handover_status<>'released' OR btrim(NEW.shipment_release_note)='' OR NOT EXISTS (
      SELECT FROM document_versions d WHERE (d.tenant_id,d.entity_id,d.store_id,d.workspace,d.order_id)=
        (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.order_id))
    OR NOT EXISTS (SELECT FROM role_grants g WHERE (g.tenant_id,g.entity_id,g.store_id,g.workspace,g.user_id)=
        (NEW.tenant_id,NEW.entity_id,NEW.store_id,NEW.workspace,NEW.shipment_released_by)
        AND role_id='负责人' AND action='shipment.release')
  ) THEN RAISE EXCEPTION 'shipment release blocked'; END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER immutable BEFORE INSERT OR UPDATE OR DELETE ON orders
  FOR EACH ROW EXECUTE FUNCTION protect_order();

CREATE TABLE IF NOT EXISTS shipment_batches (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  batch_id text NOT NULL, batch_no text NOT NULL, order_id text, product_id text NOT NULL,
  warehouse_name text NOT NULL, channel_mode text NOT NULL CHECK(channel_mode IN
    ('direct_warehouse','full_managed','semi_managed','creator_distribution','dropship')),
  responsible_party text NOT NULL, bill_availability text NOT NULL, unit_cost_cny numeric NOT NULL CHECK(unit_cost_cny>0),
  sent_qty integer NOT NULL CHECK(sent_qty>0), carton_count integer NOT NULL CHECK(carton_count>0),
  tracking_no text NOT NULL, packaging_spec text NOT NULL, carrier_name text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, batch_id), UNIQUE (tenant_id, entity_id, store_id, workspace, batch_no), UNIQUE (tenant_id, entity_id, store_id, workspace, batch_id, product_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, order_id, product_id) REFERENCES orders (tenant_id, entity_id, store_id, workspace, order_id, product_id),
  FOREIGN KEY (tenant_id,entity_id,product_id) REFERENCES products
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON shipment_batches
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS custody_events (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  event_id text NOT NULL, batch_id text NOT NULL, node_type text NOT NULL
    CHECK(node_type IN ('dispatched','forwarder_handed','warehouse_received','listed')),
  external_ref text NOT NULL, qty integer NOT NULL CHECK(qty>0), unit text NOT NULL CHECK(unit IN ('件','piece','pcs')),
  carton_no text, weight_kg numeric CHECK(weight_kg>0), occurred_at timestamptz NOT NULL, evidence_ref text NOT NULL,
  note text, payload_hash text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, event_id), UNIQUE (tenant_id, entity_id, store_id, workspace, batch_id, node_type, external_ref),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id) REFERENCES shipment_batches
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON custody_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS stock_ledger (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  entry_id text NOT NULL, batch_id text NOT NULL, product_id text NOT NULL,
  from_state text CHECK(from_state IN ('in_transit','pending_putaway','sellable','frozen','return_inspection')),
  to_state text NOT NULL CHECK(to_state IN ('in_transit','pending_putaway','sellable','frozen','return_inspection')),
  qty integer NOT NULL CHECK(qty>0), reason text NOT NULL CHECK(btrim(reason)<>''),
  evidence_ref text NOT NULL, idempotency_key text NOT NULL, payload_hash text NOT NULL,
  CHECK(from_state IS DISTINCT FROM to_state AND (from_state IS NOT NULL OR to_state='in_transit')),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, entry_id), UNIQUE (tenant_id, entity_id, store_id, workspace, batch_id, idempotency_key),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id, product_id) REFERENCES shipment_batches (tenant_id, entity_id, store_id, workspace, batch_id, product_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION reject_change();

-- A confirmed shortage leaves inventory. It is not a sixth inventory state.
CREATE TABLE IF NOT EXISTS claims (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  claim_id text NOT NULL, batch_id text NOT NULL, listed_qty integer NOT NULL CHECK(listed_qty>=0),
  inspection_qty integer NOT NULL CHECK(inspection_qty>=0), inspection_reason text,
  confirmed_missing_qty integer NOT NULL CHECK(confirmed_missing_qty>0),
  missing_from_transit integer NOT NULL CHECK(missing_from_transit>=0),
  missing_from_pending integer NOT NULL CHECK(missing_from_pending>=0),
  evidence_ref text NOT NULL, evidence_deadline date NOT NULL,
  CHECK(missing_from_transit+missing_from_pending=confirmed_missing_qty),
  CHECK(inspection_qty=0 OR inspection_reason IS NOT NULL),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, claim_id), UNIQUE (tenant_id, entity_id, store_id, workspace, batch_id),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id) REFERENCES shipment_batches
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON claims
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS claim_events (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  event_id text NOT NULL, claim_id text NOT NULL, status text NOT NULL CHECK(status IN ('requested','approved','received')),
  event_date date NOT NULL, amount_cny numeric NOT NULL CHECK(amount_cny>=0 AND (status='approved' OR amount_cny>0)),
  evidence_ref text NOT NULL, settlement_ref text, CHECK((status='received')=(settlement_ref IS NOT NULL)),
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, event_id), UNIQUE (tenant_id, entity_id, store_id, workspace, claim_id, status), UNIQUE (tenant_id, entity_id, store_id, workspace, settlement_ref),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace, claim_id) REFERENCES claims
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON claim_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS fulfillment_decisions (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, entity_id, store_id, workspace) REFERENCES stores,
  decision_id text NOT NULL, batch_id text NOT NULL, decision text NOT NULL, owner text NOT NULL, next_observation text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, store_id, workspace, decision_id), FOREIGN KEY (tenant_id, entity_id, store_id, workspace, batch_id) REFERENCES claims (tenant_id, entity_id, store_id, workspace, batch_id)
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON fulfillment_decisions
  FOR EACH ROW EXECUTE FUNCTION reject_change();

INSERT INTO role_grants (tenant_id, entity_id, store_id, workspace, user_id, role_id, action, created_by)
SELECT DISTINCT tenant_id, entity_id, store_id, workspace, user_id, role_id, grant_action, 'migration-007'
FROM role_grants CROSS JOIN (VALUES ('document'),('milestone.accept'),('order.create'),('fulfillment'),('shipment.release')) a(grant_action)
WHERE action='read' AND (role_id='负责人' OR (role_id='运营' AND grant_action<>'shipment.release')
  OR (role_id='资料员' AND grant_action IN ('document','milestone.accept')))
ON CONFLICT DO NOTHING;
