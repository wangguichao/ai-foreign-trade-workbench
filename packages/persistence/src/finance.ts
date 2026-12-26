import {
  AccountInput,
  type AccountDecision,
  type Verification,
  type Data,
  type BankInput,
  type AllocationInput,
  type FeeInput,
} from '@ftw/contracts'
import { aggregateProfit, bankBalance, profitLayers, difference } from '../../calculation'
import { Fault, requireThat, Session, uid } from './db'

type Entry = Data<'bankEntry'>
type Allocation = Entry['allocations'][number]
type Fee = Data<'fee'>
const entrySql = `SELECT b.*,b.entry_date::text,b.gross_amount::text,b.bank_fee::text,b.net_amount::text,
  coalesce(x.rate,b.fx_rate_to_cny)::text AS fx_rate_to_cny,coalesce(x.source,b.fx_source) AS fx_source,
  coalesce(x.rate_date,b.fx_date)::text AS fx_date FROM bank_entries b
  LEFT JOIN bank_fx_evidence x ON @s.x AND x.entry_id=b.entry_id WHERE @s.b`
const allocations = `SELECT *,allocated_amount::text,fx_diff_cny::text FROM payment_allocations WHERE @s`
function balance(gross: string, fee: string, amounts: string[]) {
  try {
    return bankBalance(gross, fee, amounts)
  } catch (error) {
    if (error instanceof RangeError) throw new Fault(422, 'allocation_limit')
    throw error
  }
}
async function entries(s: Session, id?: string) {
  const list = await s.rows<Entry>(
    entrySql + (id ? ' AND b.entry_id=?' : '') + ' ORDER BY b.created_at DESC',
    id,
  )
  const rows = await s.rows<Allocation>(
    allocations + (id ? ' AND entry_id=?' : '') + ' ORDER BY created_at',
    id,
  )
  return list.map((e) => {
    const linked = rows.filter((a) => a.entry_id === e.entry_id)
    return {
      ...e,
      allocations: linked,
      ...balance(
        e.gross_amount,
        e.bank_fee,
        linked.map((a) => a.allocated_amount),
      ),
    }
  })
}
export async function bankEntries(s: Session) {
  const rows = await entries(s)
  await s.audit('finance.bank.read', null)
  return rows
}
export async function recordEntry(s: Session, input: ReturnType<typeof BankInput.parse>) {
  const { net_amount } = balance(input.gross_amount, input.bank_fee, [])
  requireThat(
    !input.net_amount || difference(input.net_amount, net_amount) === '0.00',
    422,
    'invalid_net',
  )
  if (input.currency === 'CNY') {
    requireThat(!input.fx_rate_to_cny || /^1(\.0+)?$/.test(input.fx_rate_to_cny), 422, 'invalid_fx')
    input = { ...input, fx_rate_to_cny: '1', fx_source: '人民币原币', fx_date: input.entry_date }
  } else requireThat(!input.fx_rate_to_cny || (input.fx_source && input.fx_date), 422, 'invalid_fx')
  const existing = await s.rows(
    'SELECT 1 FROM claim_events WHERE @s AND settlement_ref=?',
    input.bank_ref,
  )
  requireThat(!existing.length || input.entry_type === 'claim_payout', 409, 'claim_mismatch')
  const entry_id = uid()
  await s.insert('bank_entries', { ...input, entry_id, net_amount })
  await s.audit('finance.bank.create', entry_id)
  return (await entries(s, entry_id))[0]
}
export async function supplyRate(
  s: Session,
  entry_id: string,
  input: { rate: string; source: string; rate_date: string },
) {
  const row = await s.one<Entry>(entrySql + ' AND b.entry_id=? FOR UPDATE OF b', entry_id)
  requireThat(!row.fx_rate_to_cny, 409, 'stale_version')
  await s.insert('bank_fx_evidence', { entry_id, ...input })
  await s.audit('finance.rate', entry_id)
  return (await entries(s, entry_id))[0]
}

export async function allocate(
  s: Session,
  entry_id: string,
  input: ReturnType<typeof AllocationInput.parse>,
) {
  const { currency, ...data } = input
  const bank = await s.one<Entry>(entrySql + ' AND b.entry_id=? FOR UPDATE OF b', entry_id)
  requireThat(!currency || currency === bank.currency, 422, 'currency_mismatch')
  await s.one('SELECT 1 FROM orders WHERE @s AND order_id=?', data.order_id)
  const prior = await s.rows<Allocation>(allocations + ' AND entry_id=?', entry_id)
  const result = balance(bank.gross_amount, bank.bank_fee, [
    ...prior.map((a) => a.allocated_amount),
    data.allocated_amount,
  ])
  if (bank.entry_type === 'claim_payout') {
    // A P3 receipt already owns the economic event. P4 only reconciles its bank reference.
    const matches = await s.rows(
      `SELECT 1 FROM claim_events e JOIN claims c ON @s.c AND c.claim_id=e.claim_id
      JOIN shipment_batches b ON @s.b AND b.batch_id=c.batch_id
      WHERE @s.e AND e.status='received' AND e.settlement_ref=? AND b.order_id=?
      AND e.amount_cny=round(?::numeric * ?::numeric,2)`,
      bank.bank_ref,
      data.order_id,
      data.allocated_amount,
      bank.fx_rate_to_cny,
    )
    requireThat(matches.length && result.unallocated === '0.00', 422, 'claim_mismatch')
  }
  if (bank.entry_type === 'refund') {
    const fees = await s.rows(
      `SELECT 1 FROM fee_allocations WHERE @s AND order_id=? AND category='refund'
      AND NOT already_deducted AND status='paid' AND evidence_ref IN (?,?)`,
      data.order_id,
      bank.evidence_ref,
      bank.bank_ref,
    )
    requireThat(!fees.length, 409, 'duplicate_refund')
  }
  const allocation_id = uid()
  await s.insert('payment_allocations', { ...data, entry_id, allocation_id })
  await s.audit('finance.allocate', entry_id, 'ok', { version_id: allocation_id })
  return (await entries(s, entry_id))[0]
}
const feeSql = 'SELECT *,amount_cny::text FROM fee_allocations WHERE @s'
export async function fees(s: Session) {
  const rows = await s.rows<Fee>(feeSql + ' ORDER BY created_at DESC')
  await s.audit('finance.fee.read', null)
  return rows
}
export async function linkOrder(s: Session, order: string | null, batch: string | null) {
  if (order) await s.one('SELECT 1 FROM orders WHERE @s AND order_id=?', order)
  if (!batch) return order
  const b = await s.one<{ order_id: string | null }>(
    'SELECT order_id FROM shipment_batches WHERE @s AND batch_id=?',
    batch,
  )
  requireThat(!order || b.order_id === order, 422, 'batch_mismatch')
  return b.order_id
}
export async function addFee(s: Session, input: ReturnType<typeof FeeInput.parse>) {
  await linkOrder(s, input.order_id, input.batch_id)
  requireThat(!input.base_cost || input.category === 'other', 422, 'validation')
  const prior = await s.rows<Fee>(
    feeSql + ' AND order_id=? AND evidence_ref=? ORDER BY created_at DESC',
    input.order_id,
    input.evidence_ref,
  )
  const rank = { estimated: 0, billed: 1, paid: 2 }
  for (const p of prior)
    requireThat(
      rank[input.status] > rank[p.status] &&
        input.category === p.category &&
        input.batch_id === p.batch_id &&
        input.base_cost === p.base_cost &&
        input.already_deducted === p.already_deducted,
      409,
      'receipt_conflict',
    )
  if (input.category === 'refund' && input.status === 'paid' && !input.already_deducted) {
    const duplicate = await s.rows(
      `SELECT 1 FROM bank_entries b JOIN payment_allocations a ON @s.a AND a.entry_id=b.entry_id
      WHERE @s.b AND a.order_id=? AND b.entry_type='refund' AND ? IN (b.bank_ref,b.evidence_ref)`,
      input.order_id,
      input.evidence_ref,
    )
    requireThat(!duplicate.length, 409, 'duplicate_refund')
  }
  const fee_id = uid()
  await s.insert('fee_allocations', { ...input, fee_id })
  await s.audit('finance.fee', fee_id)
  return s.one(feeSql + ' AND fee_id=?', fee_id)
}

export async function profitSummary(s: Session, group_by: Data<'profitSummary'>['group_by']) {
  // Lock the same entity as POST so all three layers use one ledger snapshot.
  await s.one('SELECT entity_id FROM entities WHERE @e FOR SHARE')
  const rows = await s.rows<
    Data<'profitSummary'>['orders'][number] & {
      income_cny: string
      cost_cny: string
      profit_cny: string
      total_usd: string | null
    }
  >(`SELECT o.order_id,o.order_no,o.product_id,o.quote_version_id,p.sku,v.income_cny::text,v.cost_cny::text,
    v.profit_cny::text,v.fx_rate_cny_per_usd::text,v.fx_source,v.fx_date::text,ci.version_id AS ci_version_id,
    ci.payload->>'total_usd' AS total_usd FROM orders o
    JOIN products p ON @e.p AND p.product_id=o.product_id
    JOIN quote_versions v ON @s.v AND v.version_id=o.quote_version_id
    LEFT JOIN LATERAL (SELECT d.version_id,d.payload FROM document_versions d WHERE @s.d
      AND d.order_id=o.order_id AND d.doc_type='CI' ORDER BY d.version_no DESC LIMIT 1) ci ON true
    WHERE @s.o ORDER BY o.created_at DESC`)
  const costs =
    await s.rows<Fee>(`SELECT DISTINCT ON(order_id,evidence_ref) *,amount_cny::text FROM fee_allocations
    WHERE @s ORDER BY order_id,evidence_ref,CASE status WHEN 'paid' THEN 1 WHEN 'billed' THEN 2 ELSE 3 END`)
  const cash = await s.rows<{
    order_id: string
    amount: string
    rate: string | null
    refund: boolean
  }>(`SELECT a.order_id,
    a.allocated_amount::text AS amount,coalesce(x.rate,b.fx_rate_to_cny)::text AS rate,b.entry_type='refund' AS refund
    FROM payment_allocations a JOIN bank_entries b ON @s.b AND b.entry_id=a.entry_id
    LEFT JOIN bank_fx_evidence x ON @s.x AND x.entry_id=b.entry_id WHERE @s.a AND b.entry_type<>'claim_payout'`)
  const claims = await s.rows<{
    order_id: string
    amount: string
  }>(`SELECT b.order_id,e.amount_cny::text AS amount
    FROM claim_events e JOIN claims c ON @s.c AND c.claim_id=e.claim_id
    JOIN shipment_batches b ON @s.b AND b.batch_id=c.batch_id WHERE @s.e AND e.status='received'`)
  const batches = await s.rows(
    'SELECT batch_id,batch_no,order_id FROM shipment_batches WHERE @s ORDER BY created_at DESC',
  )
  const orders = rows.map(({ income_cny, cost_cny, profit_cny, total_usd, ...o }) => {
    const linked = (row: { order_id: string }) => row.order_id === o.order_id
    return {
      ...o,
      ...profitLayers(
        { income_cny, cost_cny, profit_cny },
        total_usd ? { total_usd, rate: o.fx_rate_cny_per_usd } : null,
        costs.filter(linked),
        cash.filter(linked),
        claims.filter(linked).map((c) => c.amount),
      ),
    }
  })
  const groups = new Map<string, typeof orders>()
  for (const order of orders) {
    const key =
      group_by === 'product'
        ? order.product_id
        : group_by === 'site'
          ? s.scope.store_id
          : order.order_id
    const group = groups.get(key) ?? []
    group.push(order)
    groups.set(key, group)
  }
  const items = Array.from(groups, ([key, group]) => ({
    key,
    order_ids: group.map((o) => o.order_id),
    label:
      group_by === 'product'
        ? group[0].sku
        : group_by === 'site'
          ? key + ' · ' + s.scope.workspace
          : group[0].order_no,
    ...aggregateProfit(group),
  }))
  await s.audit('finance.summary', null)
  return { group_by, items, orders, batches }
}

const changeSql = `SELECT b.*,coalesce(d.status,v.status,b.status) AS status,
  coalesce(v.party_name,b.party_name) AS party_name,coalesce(v.bank_name,b.bank_name) AS bank_name,
  coalesce(v.proposed_account_masked,b.proposed_account_masked) AS proposed_account_masked,
  v.independent_channel,v.verification_evidence_ref,v.verified_by,v.verified_at,
  d.created_by AS decided_by,d.created_at AS decided_at,d.decision_note,
  verifier.display_name AS verifier_name,decider.display_name AS decider_name FROM bank_account_changes b
  LEFT JOIN bank_change_events v ON @s.v AND v.change_id=b.change_id AND v.status='verified'
  LEFT JOIN bank_change_events d ON @s.d AND d.change_id=b.change_id AND d.status IN ('approved','rejected')
  LEFT JOIN users verifier ON @e.verifier AND verifier.user_id=v.verified_by
  LEFT JOIN users decider ON @e.decider AND decider.user_id=d.created_by
  WHERE @s.b`
const change = (s: Session, id: string) =>
  s.one<Data<'accountChange'>>(changeSql + ' AND b.change_id=? FOR UPDATE OF b', id)
export async function accountChanges(s: Session) {
  const rows = await s.rows(changeSql + ' ORDER BY b.created_at DESC')
  await s.audit('finance.changes.read', null)
  return rows
}
export async function quarantine(
  s: Session,
  source_lead_id: string,
  source_message_id: string | null,
) {
  const change_id = uid()
  await s.insert('bank_account_changes', {
    change_id,
    source_message_id,
    source_lead_id,
    source_ref: (source_message_id ? '来信 ' : '询盘 ') + (source_message_id ?? source_lead_id),
  })
  await s.audit('finance.quarantine', change_id)
}
export async function requestChange(s: Session, input: ReturnType<typeof AccountInput.parse>) {
  const change_id = uid()
  if (input.source_message_id)
    await s.one(
      "SELECT 1 FROM lead_messages WHERE @s AND version_id=? AND direction='inbound'",
      input.source_message_id,
    )
  await s.insert('bank_account_changes', { ...input, change_id })
  await s.audit('finance.change.request', change_id)
  return change(s, change_id)
}
export async function verifyChange(
  s: Session,
  change_id: string,
  input: ReturnType<typeof Verification.parse>,
) {
  const row = await change(s, change_id)
  requireThat(row.status === 'pending_independent_verification', 409, 'verification_required')
  requireThat(input.verification_evidence_ref !== row.source_ref, 422, 'verification_required')
  const details = AccountInput.pick({
    party_name: true,
    bank_name: true,
    proposed_account_masked: true,
  }).parse({
    party_name: row.party_name ?? input.party_name,
    bank_name: row.bank_name ?? input.bank_name,
    proposed_account_masked: row.proposed_account_masked ?? input.proposed_account_masked,
  })
  const event_id = uid()
  await s.insert('bank_change_events', {
    ...input,
    ...details,
    change_id,
    event_id,
    status: 'verified',
    verified_by: s.userId,
    verified_at: new Date(),
  })
  await s.audit('finance.change.verify', change_id, 'ok', { version_id: event_id })
  return change(s, change_id)
}
export async function decideChange(
  s: Session,
  change_id: string,
  input: ReturnType<typeof AccountDecision.parse>,
) {
  requireThat(s.actor.role === '负责人', 403, 'scope_denied')
  const row = await change(s, change_id)
  requireThat(
    row.status === 'verified' ||
      (input.decision === 'rejected' && row.status === 'pending_independent_verification'),
    409,
    'verification_required',
  )
  const event_id = uid()
  await s.insert('bank_change_events', {
    change_id,
    event_id,
    status: input.decision,
    decision_note: input.decision_note,
  })
  await s.audit('finance.change.' + input.decision, change_id, 'ok', { version_id: event_id })
  return change(s, change_id)
}
