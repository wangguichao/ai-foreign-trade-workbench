-- Bind immutable versions to stable products, shared across the entity's workspaces.
CREATE TABLE IF NOT EXISTS product_media (
  tenant_id text NOT NULL,
  entity_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  product_id text NOT NULL,
  media_version_id text NOT NULL,
  PRIMARY KEY (tenant_id, entity_id, product_id, media_version_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES entities,
  FOREIGN KEY (tenant_id, entity_id, product_id) REFERENCES products,
  FOREIGN KEY (tenant_id, entity_id, media_version_id) REFERENCES media_versions
);
CREATE OR REPLACE TRIGGER immutable BEFORE UPDATE OR DELETE ON product_media
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE INDEX IF NOT EXISTS idx_product_media_created
  ON product_media (tenant_id, entity_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_media_version
  ON product_media (tenant_id, entity_id, media_version_id);

-- Only recorded uses establish ownership. Follow all generations of a retouched image.
WITH RECURSIVE uses AS (
  SELECT v.tenant_id, v.entity_id, v.product_id, m.version_id AS media_version_id
  FROM audit_events a
  JOIN product_versions v ON (v.tenant_id, v.entity_id, v.version_id) =
    (a.tenant_id, a.entity_id, a.version_id)
  JOIN media_versions m ON (m.tenant_id, m.entity_id, m.version_id) =
    (a.tenant_id, a.entity_id, a.object_id)
  WHERE a.action IN ('ai.visual', 'mock.visual') AND m.kind = 'derived'
  UNION
  SELECT v.tenant_id, v.entity_id, v.product_id, a.media_version_id
  FROM draft_assets a
  JOIN draft_versions d ON (d.tenant_id, d.entity_id, d.store_id, d.workspace, d.version_id) =
    (a.tenant_id, a.entity_id, a.store_id, a.workspace, a.draft_version_id)
  JOIN product_versions v ON (v.tenant_id, v.entity_id, v.version_id) =
    (d.tenant_id, d.entity_id, d.product_version_id)
), lineage AS (
  SELECT * FROM uses
  UNION
  SELECT l.tenant_id, l.entity_id, l.product_id, p.parent_version_id
  FROM lineage l
  JOIN media_parents p USING (tenant_id, entity_id, media_version_id)
)
INSERT INTO product_media (tenant_id, entity_id, product_id, media_version_id, created_by)
SELECT tenant_id, entity_id, product_id, media_version_id, 'migration-003' FROM lineage
ON CONFLICT DO NOTHING;
