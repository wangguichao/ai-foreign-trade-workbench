CREATE TABLE IF NOT EXISTS evidence_attachments (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  attachment_id text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  target_type text NOT NULL CHECK (target_type IN ('quote_confirmation','order_handover','order_milestone',
    'custody_event','claim_evidence','bank_entry','account_change','compliance_task')),
  target_id text NOT NULL CHECK (btrim(target_id) <> ''),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 180),
  mime text NOT NULL CHECK (mime IN ('application/pdf','image/png','image/jpeg','image/webp')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 15728640),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  object_ref text NOT NULL UNIQUE CHECK (object_ref =
    tenant_id||'/'||entity_id||'/'||store_id||'/'||workspace||'/evidence/'||attachment_id),
  note text CHECK(length(note)<=500),
  PRIMARY KEY (tenant_id,entity_id,store_id,workspace,attachment_id),
  FOREIGN KEY (tenant_id,entity_id,store_id,workspace) REFERENCES stores
);
CREATE INDEX IF NOT EXISTS evidence_by_target ON evidence_attachments
  (tenant_id,entity_id,store_id,workspace,target_type,target_id,created_at DESC);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON evidence_attachments
  FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE IF NOT EXISTS attachment_archives (
  tenant_id text NOT NULL, entity_id text NOT NULL, store_id text NOT NULL, workspace text NOT NULL,
  attachment_id text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,entity_id,store_id,workspace,attachment_id),
  FOREIGN KEY (tenant_id,entity_id,store_id,workspace,attachment_id) REFERENCES evidence_attachments
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON attachment_archives
  FOR EACH ROW EXECUTE FUNCTION reject_change();
