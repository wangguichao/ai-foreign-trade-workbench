ALTER TABLE publish_attempts ADD COLUMN IF NOT EXISTS scheduled_for timestamptz;

ALTER TABLE publish_attempts DROP CONSTRAINT IF EXISTS publish_attempts_status_check;
ALTER TABLE publish_attempts ADD CONSTRAINT publish_attempts_status_check
  CHECK (status IN ('scheduled','pending_receipt','draft_fallback','failed','succeeded','cancelled'));

-- PostgreSQL truncates generated constraint names. Match only the old target key,
-- leaving the independent request idempotency constraint intact.
DO $$
DECLARE old_key text;
BEGIN
  FOR old_key IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.conrelid = 'publish_attempts'::regclass AND c.contype = 'u'
      AND ARRAY(
        SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num, pos)
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num
        ORDER BY k.pos
      ) = ARRAY['tenant_id','entity_id','store_id','connector_account_id','target_key','content_version_id','action']
  LOOP
    EXECUTE format('ALTER TABLE publish_attempts DROP CONSTRAINT %I', old_key);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_publish_attempts_active_target
  ON publish_attempts (tenant_id, entity_id, store_id, connector_account_id, target_key, content_version_id, action)
  WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_publish_attempts_scheduled
  ON publish_attempts (status, scheduled_for) WHERE status = 'scheduled';
