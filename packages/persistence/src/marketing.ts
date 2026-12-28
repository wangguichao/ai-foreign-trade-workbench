import {
  type Draft,
  type VisualRequest,
  type Approval,
  type Content,
  type ContentRevision,
  Payload,
  revisionPayload,
  hasAftermarketStatement,
  type Data,
  packId,
  tracking,
} from '@ftw/contracts'
export { aiStatus, AiError, generateImage, type ImageInput } from '@ftw/ai'
import { sanitize, generateText, checkCopy, aiStatus } from '@ftw/ai'
import type { Meter } from './quota'
import { hash, requireThat, Session, uid } from './db'
import { settings } from './settings'
import { current, asset, assets, bindProductMedia, packs, reset } from './catalog'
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
async function verifiedSnapshot(
  s: Session,
  input: Pick<DraftBody, 'product_version_id' | 'pack_version_id'>,
) {
  const { product, pack } = await snapshot(s, input.product_version_id)
  requireThat(
    !product.archived &&
      product.version_id === input.product_version_id &&
      pack &&
      product.pack_version_id === input.pack_version_id,
    409,
    'stale_product',
  )
  return { product, pack }
}
// Older uploads can be claimed on first use. Recheck the full lineage under the
// entity lock before binding, since another product may claim it during generation.
async function productSources(s: Session, productId: string, ids: string[]) {
  const byId = new Map((await assets(s)).map((item) => [item.version_id, item]))
  const unbound: string[] = []
  const checked = new Set<string>()
  function source(id: string) {
    const item = byId.get(id)
    requireThat(item, 403, 'scope_denied')
    if (!checked.has(id)) {
      checked.add(id)
      if (!item.product_ids.length) unbound.push(id)
      else requireThat(item.product_ids.includes(productId), 403, 'scope_denied')
      item.parents.forEach(source)
    }
    return item
  }
  const items = ids.map(source)
  requireThat(
    items.every((i) => !i.archived),
    409,
    'media_archived',
  )
  return { items, unbound }
}

export async function visualSources(s: Session, input: VisualRequest) {
  const { product, pack } = await verifiedSnapshot(s, input)
  const { items, unbound } = await productSources(s, product.product_id, input.reference_asset_ids)
  const references = []
  const external = aiStatus().image.ready
  for (const a of items) {
    // This studio currently targets the US market. Never transmit unreviewed pixels.
    if (external)
      requireThat(
        a.rights_status === 'approved' &&
          a.channels.includes(input.channel) &&
          a.regions.includes('us'),
        422,
        'media_rights',
      )
    references.push({ object_ref: a.object_ref, sha256: a.sha256 })
  }
  return {
    productId: product.product_id,
    unbound,
    facts: sanitize(product.facts, pack),
    references,
  }
}
async function draftSources(s: Session, input: DraftBody) {
  const state = await verifiedSnapshot(s, input)
  const { unbound } = await productSources(s, state.product.product_id, input.asset_version_ids)
  for (const channel of input.channels)
    await s.one('SELECT account_id FROM connector_accounts WHERE @s AND channel=?', channel)
  return { ...state, unbound }
}
export async function prepareDrafts(s: Session, input: DraftBody) {
  const { product, pack } = await draftSources(s, input)
  const { landing_url, cta_text } = await settings(s)
  const context = sanitize(product.facts, pack)
  return async (meter: Meter) => {
    const generated = await meter(
      'draft',
      input.channels.map((channel) => {
        const version_id = uid()
        return {
          object_id: version_id,
          call: async () => {
            const result = await generateText(pack, [
              context,
              channel,
              product.product_id,
              version_id,
              input.asset_version_ids,
              input.campaign_id,
              { landing_url, cta_text, brief: input.brief },
            ])
            return { channel, version_id, ...result }
          },
        }
      }),
    )
    return {
      write: async (writer: Session) => {
        const latest = await settings(writer)
        requireThat(
          latest.landing_url === landing_url && latest.cta_text === cta_text,
          409,
          'stale_product',
        )
        return saveDrafts(writer, input, generated)
      },
    }
  }
}
type Generated = Awaited<ReturnType<typeof generateText>> & {
  channel: Content['channel']
  version_id: string
}
async function saveDrafts(s: Session, input: DraftBody, generated: Generated[]) {
  const { product_version_id, pack_version_id, market, locale, campaign_id, asset_version_ids } =
    input
  const { product, pack, unbound } = await draftSources(s, input)
  await bindProductMedia(s, product.product_id, unbound)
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
    model_ref: generated[0].model,
    prompt_version: pack.version_no,
    evidence_map: JSON.stringify(evidence_map),
  })
  for (const [position, media_version_id] of asset_version_ids.entries())
    await s.insert('draft_assets', { draft_version_id, position, media_version_id })
  const contents = []
  for (const { channel, version_id, payload, visual } of generated) {
    const account = await s.one<{ account_id: string }>(
      'SELECT account_id FROM connector_accounts WHERE @s AND channel=?',
      channel,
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
      payload,
      visual,
      tracking_url: payload.tracking_url,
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
  await s.audit(generated[0].live ? 'ai.generate' : 'mock.generate', draft_version_id, 'ok', {
    evidence_ref: JSON.stringify(generated.map(({ channel, usage }) => ({ channel, usage }))),
  })
  return { draft_version_id, contents }
}
type Loaded = Awaited<ReturnType<typeof content>>
export async function reviseContent(s: Session, id: string, input: ContentRevision) {
  const prior = await content(s, id)
  const { product } = await verifiedSnapshot(s, prior)
  requireThat(!prior.superseded, 409, 'stale_product')
  const sensitive =
    /sk-|bearer\s|password|secret|token|(?:api|private|access)[_ -]?key|authorization\s*:|gh[pousr]_|github_pat_|cost|成本|账号|收款|客户|联系|电话|邮箱|密钥|@|\.invalid\b|www\.|(?:https?|javascript|data|vbscript|file)\s*:|\b\d{11,}\b/i
  for (const value of [input.title, input.body]) {
    const unsafe = Array.from(value).some((ch) => {
      const code = ch.charCodeAt(0)
      return (code < 32 && ch !== '\n' && ch !== '\r') || (code >= 127 && code <= 159)
    })
    const normalized = value.normalize('NFKC').replace(/[\u200B-\u200F\uFEFF]/g, '')
    requireThat(!unsafe && !sensitive.test(normalized), 422, 'unsafe_copy')
  }
  requireThat(!/[\r\n]/.test(input.title), 422, 'unsafe_copy')
  const {
    channel,
    account_id,
    action,
    product_version_id,
    pack_version_id,
    draft_version_id,
    visual,
  } = prior
  const version_id = uid()
  const { landing_url, cta_text } = await settings(s)
  const tracking_url = tracking(
    channel,
    prior.campaign_id,
    product.product_id,
    version_id,
    landing_url,
  )
  const payload = Payload.parse(revisionPayload(prior.payload, input, tracking_url, cta_text))
  const row = {
    version_id,
    product_version_id,
    pack_version_id,
    draft_version_id,
    channel,
    account_id,
    action,
    visual,
    target_type: channel,
    locale: payload.locale,
    payload,
    tracking_url,
  }
  await reset(s, 'c.version_id=?', id)
  await s.insert('content_versions', {
    ...row,
    payload_hash: digest({ ...row, market: prior.market }),
  })
  await s.audit('content.revise', version_id, 'ok', { version_id, previous_version_id: id })
  return content(s, version_id)
}
async function findings(s: Session, c: Loaded, translated: boolean) {
  const { product, pack } = await snapshot(s, c.product_version_id)
  const issues: Data<'report'>['findings'] = []
  function block(code: string, path: string, owner = '运营', resolution = '更正并重新预检') {
    issues.push({ code, path, owner, resolution, severity: 'block', evidence_ref: c.version_id })
  }
  if (
    product.archived ||
    c.superseded ||
    product.version_id !== c.product_version_id ||
    product.pack_version_id !== c.pack_version_id
  )
    block('stale_product', 'version')
  const store = await settings(s)
  if (
    (!c.tracking_url && c.payload.cta_text !== store.cta_text) ||
    c.payload_hash !== digest(c) ||
    c.tracking_url !==
      tracking(c.channel, c.campaign_id, product.product_id, c.version_id, store.landing_url)
  )
    block('digest_mismatch', 'payload')
  for (const task of product.tasks)
    block('missing_fact', task.field_key, task.owner_id, '补齐已核实依据')
  if (!translated) block('translation_unverified', 'translation', '负责人', '核对译文与依据')
  // Validate the aftermarket declaration separately against both plain copy and its source.
  for (const code of checkCopy(pack, product.shared_banned_terms, c.payload, false))
    block(code, 'payload')
  if (
    pack.pack_code === 'auto' &&
    product.flags.aftermarket &&
    (!/\b(Compatible|Replacement)\b/i.test(
      c.evidence_map.find((v) => v.key === 'aftermarket_statement')?.translation || '',
    ) ||
      !hasAftermarketStatement(c.payload))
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
      a.archived ||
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
