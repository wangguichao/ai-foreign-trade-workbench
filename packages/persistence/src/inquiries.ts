import {
  Tracking,
  validateTracking,
  type SourceInput,
  type LeadInput,
  type Lead,
  type SourceEvent,
} from '@ftw/contracts'
import { hash, requireThat, Session, uid } from './db'
import { current } from './catalog'
import { paymentAlert } from '@ftw/ai'
import { quarantine } from './finance'

type Incoming = ReturnType<typeof SourceInput.parse>
type NewLead = ReturnType<typeof LeadInput.parse>

export async function sourceEvents(s: Session) {
  const rows = await s.rows<SourceEvent>(
    'SELECT * FROM source_events WHERE @s ORDER BY created_at DESC,event_id',
  )
  await s.audit('source.read', null)
  return rows
}

async function match(s: Session, input: Incoming) {
  const { utm_source, utm_medium, utm_campaign, product_id, content_version_id } = input
  const tracking = { utm_source, utm_medium, utm_campaign, product_id, content_version_id }
  const pending = (match_note: string, match_status: 'unverified' | 'conflict' = 'unverified') => ({
    match_status,
    match_note,
    matched_attempt_id: null,
  })
  if (Object.values(tracking).some((v) => !v)) return pending('追踪参数不完整，待运营补证')
  if (!Tracking.safeParse(tracking).success) return pending('追踪参数或渠道组合不一致', 'conflict')
  const [record] = await s.rows<{
    product_id: string
    channel: string
    campaign_id: string
    tracking_url: string | null
    account_id: string
    attempt_id: string | null
    active: boolean
  }>(
    `SELECT p.product_id,c.channel,d.campaign_id,c.tracking_url,c.account_id,a.attempt_id,
       (k.status='active' AND (k.valid_to IS NULL OR k.valid_to>now())) AS active
     FROM content_versions c
     JOIN draft_versions d ON @s.d AND d.version_id=c.draft_version_id
     JOIN product_versions p ON @e.p AND p.version_id=c.product_version_id
     JOIN connector_accounts k ON @s.k AND k.account_id=c.account_id AND k.channel=c.channel
     LEFT JOIN publish_attempts a ON @s.a AND a.connector_account_id=c.account_id
       AND a.content_version_id=c.version_id AND a.status='succeeded' AND a.action='publish'
       AND a.receipt_ref IS NOT NULL AND a.external_post_id IS NOT NULL AND a.submitted_at<=?
     WHERE @s.c AND c.version_id=?`,
    input.occurred_at,
    content_version_id,
  )
  if (!record) return pending('本店没有对应内容凭证，待核来源')
  if (
    record.product_id !== product_id ||
    record.channel !== utm_source ||
    record.campaign_id !== utm_campaign
  )
    return pending('商品、活动或渠道与内容版本冲突', 'conflict')
  if (!record.active || record.account_id !== input.source_connection_id)
    return pending('来源连接未核实')
  if (!record.attempt_id || !record.tracking_url || !validateTracking(record.tracking_url))
    return pending('缺少有效追踪链接或成功发布回执')
  const params = new URL(record.tracking_url).searchParams
  if (!Object.entries(tracking).every(([k, v]) => params.get(k) === v))
    return pending('与发布版追踪链接冲突', 'conflict')
  return {
    match_status: 'matched',
    matched_attempt_id: record.attempt_id,
    match_note: '五项参数与渠道发布回执一致，仅证明内容来源',
  }
}

export async function recordSource(s: Session, input: Incoming) {
  const { source_connection_id, source_event_id, raw_payload, ...fields } = input
  // The entity-wide deduplication key must not let another workspace reserve a known account's events.
  const foreign = await s.rows(
    'SELECT 1 FROM connector_accounts k WHERE @e.k AND k.account_id=? AND NOT (@s.k)',
    source_connection_id,
  )
  requireThat(!foreign.length, 403, 'scope_denied')
  const [prior] = await s.rows<SourceEvent>(
    'SELECT * FROM source_events WHERE @s AND source_connection_id=? AND source_event_id=?',
    source_connection_id,
    source_event_id,
  )
  const digest = hash({ ...input, occurred_at: new Date(input.occurred_at).toISOString() })
  if (prior) {
    requireThat(prior.raw_payload.digest === digest, 409, 'idempotency_conflict')
    await s.audit('source.duplicate', prior.event_id)
    return prior
  }
  const event_id = uid()
  const result = await match(s, input)
  // Never retain submitted free-form payloads or arbitrary tracking values.
  const safe = Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [
      k,
      k === 'occurred_at' || (v && /^[a-z0-9_-]{1,90}$/.test(v)) ? v : null,
    ]),
  )
  await s.insert('source_events', {
    event_id,
    source_connection_id,
    source_event_id,
    ...safe,
    raw_payload: { digest, has_summary: raw_payload !== undefined },
    ...result,
  })
  await s.audit('source.record', event_id, result.match_status, {
    evidence_ref: result.matched_attempt_id,
  })
  return s.one<SourceEvent>('SELECT * FROM source_events WHERE @s AND event_id=?', event_id)
}

const selectLead = `SELECT l.*,to_char(l.info_date,'YYYY-MM-DD') AS info_date,
  json_build_object('name',c.name,'country',c.country) AS contracting_party,
  json_build_object('name',p.name,'country',p.country) AS paying_party,
  json_build_object('name',r.name,'country',r.country) AS receiving_party,
  row_to_json(e) AS source, u.display_name AS party_verifier_name
  FROM leads l
  LEFT JOIN users u ON @e.u AND u.user_id=l.party_verified_by
  JOIN parties c ON @s.c AND c.party_id=l.contracting_party
  JOIN parties p ON @s.p AND p.party_id=l.paying_party
  JOIN parties r ON @s.r AND r.party_id=l.receiving_party
  LEFT JOIN source_events e ON @s.e AND e.source_connection_id=l.source_connection_id AND e.source_event_id=l.source_event_id
  WHERE @s.l`
export async function leads(s: Session) {
  const rows = await s.rows<Lead>(selectLead + ' ORDER BY l.created_at DESC,l.lead_id')
  await s.audit('lead.read', null)
  return rows
}
export const findLead = (s: Session, id: string) => s.one<Lead>(selectLead + ' AND l.lead_id=?', id)
export async function activeLead(s: Session, id: string) {
  const lead = await findLead(s, id)
  requireThat(!lead.merged_into && lead.status !== 'archived', 409, 'lead_archived')
  return lead
}

export async function createLead(s: Session, input: NewLead) {
  const { source_event_id, source_connection_id, product_id, source_id, channel } = input
  requireThat(!!source_event_id === !!source_connection_id, 422, 'source_pair')
  const existing = await s.rows<{ lead_id: string }>(
    `SELECT lead_id FROM leads WHERE @s AND
    ((channel=? AND source_id=?) OR (source_connection_id=? AND source_event_id=?))`,
    channel,
    source_id,
    source_connection_id,
    source_event_id,
  )
  if (existing.length) {
    const prior = await findLead(s, existing[0].lead_id)
    requireThat(
      existing.length === 1 &&
        prior.source_event_id === source_event_id &&
        prior.source_connection_id === source_connection_id &&
        prior.channel === channel &&
        prior.source_id === source_id &&
        prior.inquiry_verbatim === input.inquiry_verbatim &&
        prior.product_id === input.product_id &&
        prior.match_basis === input.match_basis &&
        prior.info_date === input.info_date &&
        hash(prior.data_gaps) === hash(input.data_gaps) &&
        hash(prior.contracting_party) === hash(input.contracting_party) &&
        hash(prior.paying_party) === hash(input.paying_party) &&
        hash(prior.receiving_party) === hash(input.receiving_party),
      409,
      'idempotency_conflict',
    )
    await s.audit('lead.duplicate', prior.lead_id)
    return prior
  }
  if (product_id) requireThat(!(await current(s, product_id)).archived, 409, 'stale_product')
  if (source_event_id) {
    const source = await s.one<SourceEvent>(
      'SELECT * FROM source_events WHERE @s AND source_connection_id=? AND source_event_id=?',
      source_connection_id,
      source_event_id,
    )
    requireThat(
      source.match_status !== 'matched' || !product_id || source.product_id === product_id,
      422,
      'source_product',
    )
  }
  const parties = [input.contracting_party, input.paying_party, input.receiving_party]
  const keys = parties.map((p) =>
    p.name && p.country
      ? JSON.stringify([p.name, p.country]).normalize('NFKC').toLowerCase()
      : null,
  )
  const consistent = keys[0] && keys.every((k) => k === keys[0])
  const ids: string[] = []
  for (const party of parties) {
    const party_id = uid()
    await s.insert('parties', { party_id, ...party })
    ids.push(party_id)
  }
  const lead_id = uid()
  const alert = paymentAlert(input.inquiry_verbatim)
  if (alert)
    requireThat(
      !/(?:\d[\s.-]*){7}/.test(input.inquiry_verbatim.normalize('NFKC')),
      422,
      'mask_account',
    )
  await s.insert('leads', {
    ...input,
    lead_id,
    contracting_party: ids[0],
    paying_party: ids[1],
    receiving_party: ids[2],
    party_review_status: consistent ? 'consistent' : 'pending_review',
  })
  if (alert) await quarantine(s, lead_id, null)
  await s.audit('lead.create', lead_id, consistent ? 'ok' : 'pending_review')
  return findLead(s, lead_id)
}

export async function verifyParties(s: Session, id: string, note: string) {
  const lead = await activeLead(s, id)
  requireThat(lead.party_review_status !== 'verified', 409, 'stale_version')
  await s.rows(
    `UPDATE leads SET party_review_status='verified',party_verified_by=?,party_verified_at=now(),
    party_review_note=? WHERE @s AND lead_id=?`,
    s.userId,
    note,
    id,
  )
  await s.audit('lead.verify', id)
  return findLead(s, id)
}

export async function mergeLead(s: Session, id: string, duplicate: string, reason: string) {
  await activeLead(s, id)
  await activeLead(s, duplicate)
  requireThat(id !== duplicate, 422, 'invalid_merge')
  // Keep original messages, source references and quotes attached to their original lead.
  requireThat(
    !(await s.rows('SELECT 1 FROM leads WHERE @s AND merged_into=?', duplicate)).length,
    409,
    'invalid_merge',
  )
  await s.rows(
    "UPDATE leads SET merged_into=?,merge_reason=?,status='archived' WHERE @s AND lead_id=?",
    id,
    reason,
    duplicate,
  )
  await s.rows('UPDATE leads SET single_source=false WHERE @s AND lead_id=?', id)
  await s.audit('lead.merge', id, 'ok', { evidence_ref: duplicate })
  return findLead(s, id)
}
