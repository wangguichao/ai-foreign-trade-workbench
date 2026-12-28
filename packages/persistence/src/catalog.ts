import {
  fieldTypes,
  catalogFields,
  IndustryPack,
  type Product,
  type ProductInput,
  type Facts,
  type Media,
  type Review,
} from '@ftw/contracts'
import { requireThat, Session, uid, Fault } from './db'
export async function packs(s: Session) {
  return (
    await s.rows('SELECT definition FROM industry_pack_versions WHERE @e ORDER BY pack_code')
  ).map((r) => IndustryPack.parse(r.definition))
}
const archived = (
  kind: 'product' | 'media',
  column: string,
) => `COALESCE((SELECT action='archive' FROM archive_events
 WHERE @e AND object_type='${kind}' AND object_id=${column} ORDER BY sequence_no DESC LIMIT 1),false)`
export const productIds = (s: Session, include: boolean) =>
  s.rows<{ product_id: string }>(
    `SELECT product_id FROM products p WHERE @e.p ${include ? '' : 'AND NOT ' + archived('product', 'p.product_id')} ORDER BY created_at DESC,product_id`,
  )
export async function archive(
  s: Session,
  object_type: 'product' | 'media',
  object_id: string,
  hidden: boolean,
) {
  const product = object_type === 'product'
  const item = product ? await current(s, object_id) : await asset(s, object_id)
  if (item.archived !== hidden) {
    const action = hidden ? 'archive' : 'restore'
    await s.insert('archive_events', { event_id: uid(), object_type, object_id, action }, 'entity')
    if (hidden)
      await reset(
        s,
        product ? 'c.product_version_id=?' : "c.payload->'images' @> to_jsonb(?::text)",
        item.version_id,
      )
    await s.audit(object_type + '.archive', object_id, action)
  }
  return { archived: hidden }
}
export function catalogIndex(s: Session) {
  return s.rows<
    Pick<
      Product,
      'sku' | 'product_id' | 'version_id' | 'archived' | 'pack_code' | 'shared_banned_terms'
    >
  >(
    `SELECT p.product_id,p.sku,v.version_id,v.shared_banned_terms,k.pack_code,${archived('product', 'p.product_id')} AS archived
     FROM products p JOIN product_versions v ON @e.v AND v.version_id=p.current_version_id
     JOIN industry_pack_versions k ON @e.k AND k.pack_version_id=v.pack_version_id WHERE @e.p ORDER BY p.sku`,
  )
}
export async function currentProducts(s: Session, ids: string[]) {
  if (!ids.length) return []
  const products = await s.rows<Product>(
    `SELECT p.sku,v.*,k.pack_code,${archived('product', 'p.product_id')} AS archived,
      (SELECT jsonb_object_agg(pack_version_id,extension_values) FROM product_extensions WHERE @e AND product_version_id=v.version_id) AS partitions,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('field_key',field_key,'owner_id',owner_id,'due_at',due_at) ORDER BY field_key)
      FROM missing_evidence_tasks WHERE @e AND product_version_id=v.version_id),'[]'::jsonb) AS tasks
      FROM products p JOIN product_versions v ON @e.v AND v.version_id=p.current_version_id
      JOIN industry_pack_versions k ON @e.k AND k.pack_version_id=v.pack_version_id
      WHERE @e.p AND p.product_id=ANY(?::text[]) ORDER BY array_position(?::text[],p.product_id)`,
    ids,
    ids,
  )
  return products.map((p) => ({
    ...p,
    facts: p.partitions[p.pack_version_id],
  }))
}
export async function current(s: Session, product: string) {
  const [item] = await currentProducts(s, [product])
  requireThat(item, 403, 'scope_denied')
  return item
}
export async function saveProduct(
  s: Session,
  input: ProductInput,
  product_id: string = uid(),
  expected?: string,
  snapshot = false,
) {
  const old = expected ? await current(s, product_id) : null
  if (old) {
    requireThat(!old.archived && old.version_id === expected, 409, 'stale_version')
    requireThat(old.sku === input.sku, 422, 'immutable_sku')
  }
  const version_id = uid(),
    pack_version_id = input.pack_version_id
  const pack = IndustryPack.parse(
    (
      await s.one(
        'SELECT definition FROM industry_pack_versions WHERE @e AND pack_code=? AND pack_version_id=?',
        input.pack_code,
        pack_version_id,
      )
    ).definition,
  )
  const partitions = { ...old?.partitions }
  const restored = Object.fromEntries(
    Object.entries(
      snapshot || old?.pack_version_id === pack_version_id
        ? {}
        : (partitions[pack_version_id] ?? {}),
    ).map(([k, v]) => [k, { ...v, verification: 'unverified' as const }]),
  )
  const facts: Facts = { ...restored, ...input.facts }
  const fields = catalogFields(pack)
  for (const [key, f] of Object.entries(facts)) {
    const def = fields.find((d) => d.key === key)
    requireThat(def && fieldTypes[def.type].safeParse(f.value).success, 422, 'field_type', key)
  }
  partitions[pack_version_id] = facts
  if (!old)
    await s.insert(
      'products',
      { sku: input.sku, product_id, current_version_id: version_id },
      'entity',
    )
  await s.insert(
    'product_versions',
    {
      product_id,
      version_id,
      version_no: (old?.version_no ?? 0) + 1,
      previous_version_id: old?.version_id ?? null,
      pack_version_id,
      name_zh: input.name_zh,
      name_en: input.name_en,
      flags: input.flags,
      shared_banned_terms: input.shared_banned_terms,
      material: facts.material?.value ?? null,
      units_per_pack: facts.units_per_pack?.value ?? null,
      moq: facts.moq?.value ?? null,
      moq_unit: facts.moq ? '件' : null,
      lead_days: facts.lead_days?.value ?? null,
      specs: facts.specs ? JSON.stringify(facts.specs.value) : null,
      change_reason: input.change_reason,
    },
    'entity',
  )
  for (const [pid, values] of Object.entries(partitions))
    await s.insert(
      'product_extensions',
      { product_version_id: version_id, pack_version_id: pid, extension_values: values },
      'entity',
    )
  for (const def of fields) {
    const f = facts[def.key],
      verified = f?.verification === 'verified'
    if (!f && def.required_if === 'optional') continue
    const required =
      def.required_if === 'always' ||
      (def.required_if !== 'optional' && input.flags[def.required_if]) ||
      (def.required_if === 'fitment' && (input.flags.aftermarket || !!facts.fitments))
    const base = { product_version_id: version_id, pack_version_id, field_key: def.key }
    await s.insert(
      'product_facts',
      {
        product_version_id: version_id,
        field_key: def.key,
        value: f ? JSON.stringify(f.value) : null,
        unit: def.unit,
        source_ref: f?.source_ref ?? null,
        verification: f?.verification ?? 'missing',
        allowed: f?.allowed ?? false,
        verified_by: verified ? s.actor.role : null,
        verified_at: verified ? new Date() : null,
        owner_role: def.owner_role,
        missing_reason: verified ? null : '待补证',
      },
      'entity',
    )
    if (required && !verified)
      await s.insert(
        'missing_evidence_tasks',
        { ...base, owner_id: def.owner_role, due_at: new Date(Date.now() + 3 * 86400000) },
        'entity',
      )
  }
  if (old) {
    await s.rows(
      'UPDATE products SET current_version_id=? WHERE @e AND product_id=?',
      version_id,
      product_id,
    )
    await reset(s, 'c.product_version_id=?', old.version_id)
  }
  await s.audit('product.version', product_id, 'ok', {
    version_id,
    previous_version_id: old?.version_id ?? null,
  })
  return current(s, product_id)
}
// A shared dependency invalidates outstanding approvals in every consuming workspace.
export async function reset(s: Session, condition: string, id: string) {
  const rows = await s.rows<{
    store_id: string
    workspace: string
    content_version_id: string
    account_id: string
    action: string
    report_id: string
    digest: string
    decision: string
  }>(
    `SELECT DISTINCT ON (a.store_id,a.workspace,a.content_version_id) a.* FROM approval_events a
JOIN content_versions c ON @e.c AND c.store_id=a.store_id AND c.workspace=a.workspace AND c.version_id=a.content_version_id
WHERE @e.a AND ${condition}
ORDER BY a.store_id,a.workspace,a.content_version_id,a.created_at DESC`,
    id,
  )
  for (const r of rows) {
    if (r.decision !== 'approved') continue
    const other = new Session(s.sql, {
      ...s.actor,
      scope: { ...s.scope, store_id: r.store_id, workspace: r.workspace },
    })
    await other.insert('approval_events', {
      approval_id: uid(),
      decision: 'reset',
      content_version_id: r.content_version_id,
      account_id: r.account_id,
      action: r.action,
      report_id: r.report_id,
      digest: r.digest,
    })
    await other.audit('approval.reset', r.content_version_id)
  }
}
export type Asset = ReturnType<typeof Media.parse> & {
  object_ref: string
  channels: string[]
  regions: string[]
  parents: string[]
}
export async function bindProductMedia(s: Session, product_id: string, ids: string[]) {
  for (const media_version_id of ids)
    await s.insert('product_media', { product_id, media_version_id }, 'entity', true)
}

export async function assets(s: Session, productId?: string) {
  const filter = productId
    ? 'AND EXISTS (SELECT 1 FROM product_media WHERE @e AND product_id=? AND media_version_id=m.version_id)'
    : ''
  const rows = await s.rows<Asset>(
    `SELECT m.*,${archived('media', 'm.version_id')} AS archived,
      ARRAY(SELECT product_id FROM product_media WHERE @e AND media_version_id=m.version_id ORDER BY product_id) AS product_ids,
      ARRAY(SELECT parent_version_id FROM media_parents WHERE @e AND media_version_id=m.version_id ORDER BY parent_version_id) AS parents,
      r.channels, r.regions, CASE WHEN r.decision IS NULL THEN 'pending_review'
        WHEN r.decision='revoked' THEN 'revoked' WHEN r.valid_to<=clock_timestamp() THEN 'expired'
        WHEN r.valid_from>clock_timestamp() THEN 'pending_review' ELSE 'approved' END AS rights_status
    FROM media_versions m LEFT JOIN LATERAL (
      SELECT * FROM rights_reviews WHERE @e AND media_version_id=m.version_id ORDER BY created_at DESC LIMIT 1
    ) r ON true WHERE @e.m ${filter} ORDER BY m.created_at DESC, m.version_id`,
    productId,
  )
  // Parent versions must already exist. Resolve each ancestor once, including revocation and expiry.
  const byId = new Map(rows.map((row) => [row.version_id, row]))
  const resolved = new Set<string>()
  function resolve(a: Asset) {
    if (resolved.has(a.version_id)) return
    resolved.add(a.version_id)
    if (a.rights_status !== 'approved') return
    for (const id of a.parents) {
      const parent = byId.get(id)
      if (parent) resolve(parent)
      if (!parent || parent.rights_status !== 'approved') {
        a.rights_status = parent?.rights_status ?? 'pending_review'
        return
      }
      a.channels = a.channels.filter((c) => parent.channels.includes(c))
      a.regions = a.regions.filter((r) => parent.regions.includes(r))
    }
  }
  rows.forEach(resolve)
  return rows
}
export async function asset(s: Session, id: string) {
  const a = (await assets(s)).find((v) => v.version_id === id)
  if (!a) throw new Fault(403, 'scope_denied')
  return a
}
export async function review(s: Session, id: string, data: ReturnType<typeof Review.parse>) {
  await asset(s, id)
  await s.insert('rights_reviews', { review_id: uid(), media_version_id: id, ...data }, 'entity')
  const affected = await s.rows<{ id: string }>(
    `WITH RECURSIVE affected(id) AS (
    SELECT ?::text UNION SELECT p.media_version_id FROM media_parents p JOIN affected a ON p.parent_version_id=a.id WHERE @e.p
  ) SELECT id FROM affected`,
    id,
  )
  for (const item of affected) await reset(s, "c.payload->'images' @> to_jsonb(?::text)", item.id)
  await s.audit('rights.review', id, data.decision)
  return asset(s, id)
}
