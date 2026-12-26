import type {
  BatchInput,
  CustodyInput,
  StockMove,
  ClaimInput,
  ClaimEventInput,
  DecisionInput,
  Data,
} from '@ftw/contracts'
import { warehouse, extendedCost } from '../../calculation'
import { current } from './catalog'
import { hash, requireThat, Session, uid } from './db'

type Batch = Data<'batch'>
type Entry = Data<'entry'>
type Receipt = Data<'custody'>
const batchSql = `SELECT b.*, b.unit_cost_cny::text AS unit_cost_cny,p.sku,o.order_no
  FROM shipment_batches b JOIN products p ON @e.p AND p.product_id=b.product_id
  LEFT JOIN orders o ON @s.o AND o.order_id=b.order_id WHERE @s.b`
function batch(s: Session, id: string, readOnly = false) {
  // Keep multi-query balances and the evidence they reconcile on the same side of a write.
  const lock = readOnly ? ' FOR SHARE OF b' : ' FOR UPDATE OF b'
  return s.one<Batch>(batchSql + ' AND b.batch_id=?' + lock, id)
}
export async function batches(s: Session) {
  const rows = await s.rows<Batch>(batchSql + ' ORDER BY b.created_at DESC,b.batch_id')
  await s.audit('batch.read', null)
  return rows
}
export async function createBatch(s: Session, input: ReturnType<typeof BatchInput.parse>) {
  const { order_id, product_id, sent_qty } = input
  if (order_id) {
    const order = await s.one<{
      product_id: string
      shipment_released_at: string | null
      available: string
    }>(
      `SELECT o.product_id,o.shipment_released_at, o.qty-COALESCE((
        SELECT SUM(b.sent_qty) FROM shipment_batches b WHERE @s.b AND b.order_id=o.order_id),0) AS available
        FROM orders o WHERE @s.o AND o.order_id=?`,
      order_id,
    )
    requireThat(order.shipment_released_at, 409, 'release_required')
    requireThat(
      product_id === order.product_id && sent_qty <= Number(order.available),
      422,
      'batch_binding',
    )
  } else requireThat(!(await current(s, product_id)).archived, 409, 'stale_product')
  const batch_id = uid()
  await s.insert('shipment_batches', { ...input, batch_id })
  await s.audit('batch.create', batch_id)
  return batch(s, batch_id)
}

const custodySql = `SELECT *,weight_kg::text AS weight_kg FROM custody_events WHERE @s AND batch_id=?`
function receipts(s: Session, id: string) {
  return s.rows<Receipt & { payload_hash: string }>(
    custodySql + ' ORDER BY occurred_at,created_at,event_id',
    id,
  )
}
export async function custody(s: Session, id: string) {
  await batch(s, id, true)
  const rows = await receipts(s, id)
  await s.audit('custody.read', id)
  return rows
}

const ledgerSql = 'SELECT * FROM stock_ledger WHERE @s AND batch_id=?'
type Movement = Pick<
  Entry,
  'from_state' | 'to_state' | 'qty' | 'reason' | 'evidence_ref' | 'idempotency_key'
>
async function appendEntry(s: Session, b: Batch, move: Movement) {
  const entry_id = uid()
  await s.insert('stock_ledger', {
    ...move,
    entry_id,
    batch_id: b.batch_id,
    product_id: b.product_id,
    payload_hash: hash(move),
  })
  await s.audit('stock.move', b.batch_id, 'ok', { version_id: entry_id })
  return s.one<Entry>(ledgerSql + ' AND entry_id=?', b.batch_id, entry_id)
}
const sumNode = (rows: Receipt[], type: Receipt['node_type']) =>
  rows.reduce((sum, r) => sum + (r.node_type === type ? r.qty : 0), 0)

export async function recordCustody(
  s: Session,
  id: string,
  input: ReturnType<typeof CustodyInput.parse>,
) {
  const b = await batch(s, id),
    rows = await receipts(s, id)
  const { node_type, external_ref, qty, evidence_ref } = input
  const payload_hash = hash(input)
  const prior = rows.find((r) => r.node_type === node_type && r.external_ref === external_ref)
  // Resolve replays before checking closure or quantities. An old receipt remains safe after settlement.
  if (prior) {
    requireThat(prior.payload_hash === payload_hash, 409, 'receipt_conflict')
    await s.audit('custody.duplicate', prior.event_id)
    return { ...prior, duplicate: true }
  }
  requireThat(
    !(await s.rows('SELECT 1 FROM claims WHERE @s AND batch_id=?', id)).length,
    409,
    'claim_locked',
  )
  const total = sumNode(rows, node_type) + qty
  const dispatched = sumNode(rows, 'dispatched')
  requireThat(total <= (node_type === 'dispatched' ? b.sent_qty : dispatched), 422, 'node_qty')
  const event_id = uid()
  await s.insert('custody_events', { ...input, event_id, batch_id: id, payload_hash })
  await s.audit('custody.record', id, 'ok', { version_id: event_id })
  const move = (
    from_state: Entry['from_state'],
    to_state: Entry['to_state'],
    units: number,
    reason: string,
  ) =>
    appendEntry(s, b, {
      from_state,
      to_state,
      qty: units,
      reason,
      evidence_ref,
      idempotency_key: 'system:' + event_id + ':' + to_state,
    })
  if (node_type === 'dispatched') await move(null, 'in_transit', qty, '发货箱单')
  // A listing may arrive before the warehouse receipt. Count that physical arrival once,
  // without inventing a receipt, and keep both original node quantities independent.
  if (node_type === 'warehouse_received' || node_type === 'listed') {
    // A previous inspection record can also account for units on a late warehouse receipt.
    const { balances } = await balance(s, b, rows)
    const delta =
      node_type === 'warehouse_received'
        ? total - (dispatched - balances.in_transit)
        : qty - balances.pending_putaway
    requireThat(delta <= balances.in_transit, 409, 'stock_short')
    if (delta > 0)
      await move(
        'in_transit',
        'pending_putaway',
        delta,
        node_type === 'listed' ? '上架明细补证到仓' : '仓库签收',
      )
    if (node_type === 'listed') await move('pending_putaway', 'sellable', qty, '首批上架')
  }
  return s.one(custodySql + ' AND event_id=?', id, event_id)
}

async function balance(s: Session, b: Batch, evidence?: Receipt[]) {
  const entries = await s.rows<Entry>(ledgerSql + ' ORDER BY created_at,entry_id', b.batch_id)
  const balances = {
    in_transit: 0,
    pending_putaway: 0,
    sellable: 0,
    frozen: 0,
    return_inspection: 0,
  }
  for (const entry of entries) {
    if (entry.from_state) balances[entry.from_state] -= entry.qty
    balances[entry.to_state] += entry.qty
  }
  const [loss] = await s.rows<
    Pick<Data<'stock'>, 'missing_from_transit' | 'missing_from_pending' | 'confirmed_missing_qty'>
  >(
    'SELECT missing_from_transit,missing_from_pending,confirmed_missing_qty FROM claims WHERE @s AND batch_id=?',
    b.batch_id,
  )
  const {
    missing_from_transit = 0,
    missing_from_pending = 0,
    confirmed_missing_qty = 0,
  } = loss ?? {}
  balances.in_transit -= missing_from_transit
  balances.pending_putaway -= missing_from_pending
  const total = Object.values(balances).reduce((sum, n) => sum + n, 0)
  const rows = evidence ?? (await receipts(s, b.batch_id))
  const dispatched_qty = sumNode(rows, 'dispatched'),
    listed_qty = sumNode(rows, 'listed') || null
  const report =
    listed_qty !== null && dispatched_qty === b.sent_qty
      ? warehouse(String(b.sent_qty), String(listed_qty), b.unit_cost_cny, null)
      : null
  return {
    batch_id: b.batch_id,
    entries,
    balances,
    total,
    confirmed_missing_qty,
    missing_from_transit,
    missing_from_pending,
    dispatched_qty,
    listed_qty,
    gap: report?.gap ?? null,
    exposure: report?.exposure ?? null,
    reconciled:
      total + confirmed_missing_qty === dispatched_qty &&
      Object.values(balances).every((n) => n >= 0),
  }
}
export async function stock(s: Session, id: string) {
  const data = await balance(s, await batch(s, id, true))
  await s.audit('stock.read', id)
  return data
}
export async function moveStock(s: Session, id: string, input: ReturnType<typeof StockMove.parse>) {
  const b = await batch(s, id)
  const [prior] = await s.rows<Entry & { payload_hash: string }>(
    ledgerSql + ' AND idempotency_key=?',
    id,
    input.idempotency_key,
  )
  if (prior) {
    requireThat(prior.payload_hash === hash(input), 409, 'receipt_conflict')
    await s.audit('stock.duplicate', prior.entry_id)
    return { ...prior, duplicate: true }
  }
  const { from_state, to_state, qty } = input
  const stock = await balance(s, b)
  // Only a listing receipt can create saleable units directly from pre-listing stock.
  const beforeListing = from_state === 'pending_putaway' || from_state === 'in_transit'
  requireThat(
    from_state !== to_state &&
      to_state !== 'in_transit' &&
      to_state !== 'pending_putaway' &&
      (!beforeListing || (to_state === 'return_inspection' && stock.gap !== null)),
    422,
    'invalid_move',
  )
  requireThat(stock.balances[from_state] >= qty, 409, 'stock_short')
  return appendEntry(s, b, input)
}

const claimSql = `SELECT c.*,to_char(c.evidence_deadline,'YYYY-MM-DD') AS evidence_deadline,
  b.sent_qty,b.unit_cost_cny::text AS unit_cost_cny FROM claims c
  JOIN shipment_batches b ON @s.b AND b.batch_id=c.batch_id WHERE @s.c`
const eventSql = `SELECT *,to_char(event_date,'YYYY-MM-DD') AS event_date,amount_cny::text AS amount_cny
  FROM claim_events WHERE @s`
async function readClaims(s: Session, id?: string) {
  const rows = await s.rows<Data<'claim'>>(
    claimSql + (id ? ' AND c.claim_id=?' : '') + ' ORDER BY c.created_at DESC,c.claim_id',
    id,
  )
  const history = await s.rows<Data<'claim'>['events'][number]>(
    eventSql + (id ? ' AND claim_id=?' : '') + ' ORDER BY created_at,event_id',
    id,
  )
  return rows.map((row) => {
    const events = history.filter((e) => e.claim_id === row.claim_id)
    const amount = (status: (typeof events)[number]['status']) =>
      events.find((e) => e.status === status)?.amount_cny ?? null
    const requested = amount('requested'),
      confirmed = String(row.confirmed_missing_qty)
    const result = warehouse(
      String(row.sent_qty),
      String(row.listed_qty),
      row.unit_cost_cny,
      String(row.inspection_qty),
      requested === null
        ? undefined
        : { confirmed, requested, approved: amount('approved'), received: amount('received') },
    )
    return { ...row, ...result, events, missingCost: extendedCost(confirmed, row.unit_cost_cny) }
  })
}
export async function claims(s: Session) {
  const list = await readClaims(s)
  await s.audit('claim.read', null)
  return list
}

export async function createClaim(s: Session, input: ReturnType<typeof ClaimInput.parse>) {
  const { batch_id, inspection_qty, confirmed_missing_qty, inspection_reason, evidence_ref } = input
  const b = await batch(s, batch_id)
  const rows = await receipts(s, batch_id)
  const snapshot = await balance(s, b, rows)
  requireThat(
    snapshot.gap !== null &&
      sumNode(rows, 'forwarder_handed') &&
      sumNode(rows, 'warehouse_received'),
    422,
    'nodes_incomplete',
  )
  requireThat(!snapshot.confirmed_missing_qty, 409, 'claim_locked')
  requireThat(inspection_qty + confirmed_missing_qty === Number(snapshot.gap), 422, 'gap_mismatch')
  const claim_id = uid()
  // Only pre-listing pieces can be part of the gap. Customer returns from saleable stock are unrelated.
  const { pending_putaway, in_transit } = snapshot.balances
  const reserved = Number(snapshot.gap) - pending_putaway - in_transit
  requireThat(reserved <= inspection_qty, 422, 'gap_mismatch')
  let remaining = inspection_qty - reserved
  for (const from_state of ['pending_putaway', 'in_transit'] as const) {
    const qty = Math.min(remaining, snapshot.balances[from_state])
    if (!qty) continue
    await appendEntry(s, b, {
      from_state,
      to_state: 'return_inspection',
      qty,
      reason: inspection_reason!,
      evidence_ref,
      idempotency_key: 'system:' + claim_id + ':' + from_state,
    })
    remaining -= qty
  }
  const missing_from_transit = Math.min(in_transit, confirmed_missing_qty)
  await s.insert('claims', {
    ...input,
    claim_id,
    listed_qty: snapshot.listed_qty,
    missing_from_transit,
    missing_from_pending: confirmed_missing_qty - missing_from_transit,
  })
  await s.audit('claim.create', claim_id)
  return (await readClaims(s, claim_id))[0]
}

export async function addClaimEvent(
  s: Session,
  id: string,
  input: ReturnType<typeof ClaimEventInput.parse>,
) {
  const [row] = await readClaims(s, id)
  requireThat(row, 403, 'scope_denied')
  const expected = ['requested', 'approved', 'received'][row.events.length]
  requireThat(input.status === expected, 409, 'claim_sequence')
  if (input.status === 'received') {
    const conflict = await s.rows(
      "SELECT 1 FROM bank_entries WHERE @s AND bank_ref=? AND entry_type<>'claim_payout'",
      input.settlement_ref,
    )
    requireThat(!conflict.length, 409, 'claim_mismatch')
  }
  const previous = row.events.at(-1)
  requireThat(
    previous ? input.event_date >= previous.event_date : input.event_date <= row.evidence_deadline,
    422,
    'claim_date',
  )
  const event_id = uid()
  await s.insert('claim_events', { ...input, claim_id: id, event_id })
  await s.audit('claim.' + input.status, id, 'ok', { version_id: event_id })
  return (await readClaims(s, id))[0]
}

const decisionSql = `SELECT d.*,b.batch_no FROM fulfillment_decisions d JOIN shipment_batches b
  ON @s.b AND b.batch_id=d.batch_id WHERE @s.d`
export async function retrospective(s: Session) {
  const groups =
    await s.rows(`SELECT b.warehouse_name,b.packaging_spec,b.carrier_name,COUNT(*)::int AS batch_count,
    SUM(c.confirmed_missing_qty)::text AS confirmed_missing_qty,
    SUM(c.confirmed_missing_qty*b.unit_cost_cny)::text AS confirmed_cost_cny,
    SUM(e.amount_cny)::text AS received_cny,COUNT(*) FILTER(WHERE e.event_id IS NULL)::int AS pending_count,
    CASE WHEN COUNT(e.event_id)=COUNT(*) THEN SUM(c.confirmed_missing_qty*b.unit_cost_cny-e.amount_cny)::text END AS net_cny
    FROM claims c JOIN shipment_batches b ON @s.b AND b.batch_id=c.batch_id
    LEFT JOIN claim_events e ON @s.e AND e.claim_id=c.claim_id AND e.status='received'
    WHERE @s.c GROUP BY b.warehouse_name,b.packaging_spec,b.carrier_name ORDER BY 1,2,3`)
  const decisions = await s.rows(decisionSql + ' ORDER BY d.created_at DESC,d.decision_id')
  await s.audit('retrospective.read', null)
  return { groups, decisions }
}
export async function decideFulfillment(s: Session, input: ReturnType<typeof DecisionInput.parse>) {
  await s.one('SELECT 1 FROM claims WHERE @s AND batch_id=?', input.batch_id)
  const decision_id = uid()
  await s.insert('fulfillment_decisions', { ...input, decision_id })
  await s.audit('retrospective.create', decision_id)
  return s.one(decisionSql + ' AND decision_id=?', decision_id)
}
