import { type Draft, type Approval, type Content, type Data, packId, tracking } from '@ftw/contracts'
import { sanitize, generate, checkCopy, settings } from '@ftw/ai'
import { hash, requireThat, Session, uid } from './db'
import { current, asset, packs, reset } from './catalog'
type DraftBody = ReturnType<typeof Draft.parse>
type Locked = Content & { campaign_id: string; superseded: boolean }
export async function content(s: Session, id: string) {
  const row = await s.one<Locked>(
    `SELECT c.*, d.evidence_map,d.market,d.campaign_id, EXISTS(
SELECT 1 FROM content_versions n WHERE @s.n AND n.product_version_id=c.product_version_id AND n.channel=c.channel AND n.created_at>c.created_at) AS superseded
FROM content_versions c JOIN draft_versions d ON @s.d AND d.version_id=c.draft_version_id WHERE @s.c AND c.version_id=?`,
    id,
  )
  const report =
    (
      await s.rows<Data<'report'> & { translation_verified: boolean }>(
        'SELECT * FROM preflight_reports WHERE @s AND content_version_id=? ORDER BY created_at DESC LIMIT 1',
        id,
      )
    )[0] ?? null
  const approval = (
    await s.rows<{ approval_id: string; decision: string; report_id: string; digest: string }>(
      'SELECT * FROM approval_events WHERE @s AND content_version_id=? ORDER BY created_at DESC LIMIT 1',
      id,
    )
  )[0]
  const approved =
    approval?.decision === 'approved' &&
    approval.report_id === report?.report_id &&
    approval.digest === hash([row.payload_hash, report])
  return { ...row, report, approval_id: approved ? approval.approval_id : null }
}
async function snapshot(s: Session, version: string) {
  const v = await s.one<{ product_id: string }>(
    'SELECT product_id FROM product_versions WHERE @e AND version_id=?',
    version,
  )
  const product = await current(s, v.product_id)
  const pack = (await packs(s)).find((p) => packId(p) === product.pack_version_id)!
  return { product, pack }
}
function digest(
  c: Pick<
    Content,
    | 'product_version_id'
    | 'pack_version_id'
    | 'market'
    | 'account_id'
    | 'action'
    | 'payload'
    | 'visual'
    | 'tracking_url'
    | 'draft_version_id'
  >,
) {
  return hash([
    c.draft_version_id,
    c.product_version_id,
    c.pack_version_id,
    c.market,
    c.account_id,
    c.action,
    c.payload,
    c.visual,
    c.tracking_url,
  ])
}
export async function drafts(s: Session, input: DraftBody) {
  const {
    product_version_id,
    pack_version_id,
    market,
    locale,
    campaign_id,
    channels,
    asset_version_ids,
  } = input
  const { product, pack } = await snapshot(s, product_version_id)
  requireThat(
    product.version_id === product_version_id && pack_version_id === product.pack_version_id,
    409,
    'stale_product',
  )
  for (const id of asset_version_ids) await asset(s, id)
  const context = sanitize(product.facts, pack)
  const evidence_map = context.map((v) => ({ ...v, source_ref: product.facts[v.key].source_ref }))
  const draft_version_id = uid()
  await s.insert('draft_versions', {
    version_id: draft_version_id,
    draft_id: uid(),
    product_version_id,
    pack_version_id,
    market,
    locale,
    campaign_id,
    owner_id: s.actor.role,
    generation_id: uid(),
    model_ref: settings().mode,
    prompt_version: pack.version_no,
    evidence_map: JSON.stringify(evidence_map),
  })
  for (const [position, media_version_id] of asset_version_ids.entries())
    await s.insert('draft_assets', { draft_version_id, position, media_version_id })
  const contents = []
  for (const channel of channels) {
    const account = await s.one<{ account_id: string }>(
      'SELECT account_id FROM connector_accounts WHERE @s AND channel=?',
      channel,
    )
    const version_id = uid()
    const generated = generate(
      context,
      channel,
      product.product_id,
      version_id,
      asset_version_ids,
      campaign_id,
    )
    const action = ['wordpress', 'facebook_page', 'x'].includes(channel)
      ? ('publish' as const)
      : ('export' as const)
    const row = {
      version_id,
      product_version_id,
      pack_version_id,
      draft_version_id,
      locale,
      channel,
      account_id: account.account_id,
      action,
      target_type: channel,
      ...generated,
      tracking_url: generated.payload.tracking_url,
    }
    const previous = await s.rows<{ version_id: string }>(
      'SELECT version_id FROM content_versions WHERE @s AND product_version_id=? AND channel=?',
      product_version_id,
      channel,
    )
    for (const prior of previous) await reset(s, 'c.version_id=?', prior.version_id)
    await s.insert('content_versions', { ...row, payload_hash: digest({ ...row, market }) })
    contents.push(await content(s, version_id))
  }
  await s.audit('mock.generate', draft_version_id)
  return { draft_version_id, contents }
}
type Loaded = Awaited<ReturnType<typeof content>>
async function findings(s: Session, c: Loaded, translated: boolean) {
  const { product, pack } = await snapshot(s, c.product_version_id)
  const issues: Data<'report'>['findings'] = []
  function block(code: string, path: string, owner = '运营', resolution = '更正并重新预检') {
    issues.push({ code, path, owner, resolution, severity: 'block', evidence_ref: c.version_id })
  }
  if (
    c.superseded ||
    product.version_id !== c.product_version_id ||
    product.pack_version_id !== c.pack_version_id
  )
    block('stale_product', 'version')
  if (
    c.payload_hash !== digest(c) ||
    c.tracking_url !== tracking(c.channel, c.campaign_id, product.product_id, c.version_id)
  )
    block('digest_mismatch', 'payload')
  for (const task of product.tasks)
    block('missing_fact', task.field_key, task.owner_id, '补齐已核实依据')
  if (!translated) block('translation_unverified', 'translation', '负责人', '核对译文与依据')
  for (const code of checkCopy(pack, product.shared_banned_terms, c.payload, product.flags.aftermarket))
    block(code, 'payload')
  if (
    pack.pack_code === 'auto' &&
    product.flags.aftermarket &&
    !/\b(Compatible|Replacement)\b/i.test(
      c.evidence_map.find((v) => v.key === 'aftermarket_statement')?.translation || '',
    ) &&
    !issues.some((v) => v.code === 'aftermarket_statement')
  )
    block('aftermarket_statement', 'aftermarket_statement')
  if (
    pack.pack_code === 'auto' &&
    (product.flags.aftermarket || product.flags.fitment || product.facts.fitments)
  ) {
    for (const key of [
      'oe_no',
      'fitments',
      ...(product.flags.aftermarket ? ['aftermarket_statement'] : []),
    ])
      if (!c.payload.references.includes(key)) block('missing_reference', key)
  }
  for (const id of c.payload.images) {
    const a = await asset(s, id)
    if (
      a.rights_status !== 'approved' ||
      !a.channels.includes(c.channel) ||
      !a.regions.includes(c.market)
    )
      block('media_rights', id, '负责人', '核实权属、市场、渠道与有效期')
  }
  return issues
}
export async function preflight(s: Session, id: string, translation_verified: boolean) {
  const c = await content(s, id)
  const issues = await findings(s, c, translation_verified)
  if (c.approval_id) await reset(s, 'c.version_id=?', id)
  const report_id = uid()
  await s.insert('preflight_reports', {
    report_id,
    content_version_id: id,
    account_id: c.account_id,
    action: c.action,
    rule_version: '1.0',
    translation_verified,
    findings: JSON.stringify(issues),
  })
  await s.audit('preflight', id, issues.length ? 'blocked' : 'passed', { evidence_ref: report_id })
  return (await content(s, id)).report
}
export async function valid(s: Session, c: Loaded) {
  return (
    !!c.report &&
    !c.report.findings.length &&
    !(await findings(s, c, c.report.translation_verified)).length
  )
}
export async function approve(s: Session, id: string, input: ReturnType<typeof Approval.parse>) {
  const c = await content(s, id)
  requireThat(
    input.account_id === c.account_id &&
      input.action === c.action &&
      input.payload_hash === c.payload_hash &&
      input.report_id === c.report?.report_id,
    409,
    'approval_mismatch',
  )
  requireThat(await valid(s, c), 422, 'preflight_blocked')
  if (c.approval_id) return { approval_id: c.approval_id }
  const approval_id = uid()
  await s.insert('approval_events', {
    approval_id,
    content_version_id: id,
    report_id: input.report_id,
    decision: 'approved',
    digest: hash([c.payload_hash, c.report]),
    account_id: c.account_id,
    action: c.action,
  })
  await s.audit('approve', id, 'locked', { evidence_ref: approval_id })
  return { approval_id }
}
