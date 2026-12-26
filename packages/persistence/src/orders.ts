import type { Data, OrderInput, DocumentInput, MilestoneInput } from '@ftw/contracts'
import { extendedCost } from '../../calculation'
import { hash, requireThat, Session, uid } from './db'
import { activeLead } from './inquiries'
import { quoteHead } from './quotes'

const projection = `SELECT o.*, o.qty::text AS qty, o.unit_price_usd::text AS unit_price_usd,
  c.confirmation_ref, v.version_no AS quote_version_no, p.sku, pv.name_zh AS product_name,
  u.display_name AS releaser_name
  FROM orders o
  JOIN quote_versions v ON @s.v AND v.version_id=o.quote_version_id
  JOIN quote_decisions c ON @s.c AND c.version_id=v.version_id AND c.decision='customer_confirmed'
  JOIN products p ON @e.p AND p.product_id=o.product_id
  JOIN product_versions pv ON @e.pv AND pv.version_id=o.product_version_id
  LEFT JOIN users u ON @e.u AND u.user_id=o.shipment_released_by
  WHERE @s.o`
const milestoneSql = `SELECT m.*,to_char(m.due_date,'YYYY-MM-DD') AS due_date,u.display_name AS acceptor_name
  FROM order_milestones m LEFT JOIN users u ON @e.u AND u.user_id=m.accepted_by WHERE @s.m`

async function readOrders(s: Session, id?: string) {
  const list = await s.rows<Data<'order'>>(
    projection + (id ? ' AND o.order_id=?' : '') + ' ORDER BY o.created_at DESC,o.order_id',
    id,
  )
  const milestones = await s.rows<Data<'milestone'>>(
    milestoneSql + (id ? ' AND m.order_id=?' : '') + ' ORDER BY m.due_date,m.created_at',
    id,
  )
  return list.map((o) => ({
    ...o,
    milestones: milestones.filter((m) => m.order_id === o.order_id),
  }))
}
async function order(s: Session, id: string) {
  const [row] = await readOrders(s, id)
  requireThat(row, 403, 'scope_denied')
  return row
}
export async function orders(s: Session) {
  const rows = await readOrders(s)
  await s.audit('order.read', null)
  return rows
}

export async function createOrder(s: Session, input: ReturnType<typeof OrderInput.parse>) {
  const { quote_version_id, sample_ref, artwork_ref, inspection_method } = input
  const { quote_id } = await s.one<{ quote_id: string }>(
    'SELECT quote_id FROM quote_versions WHERE @s AND version_id=?',
    quote_version_id,
  )
  const v = await quoteHead(s, quote_id)
  requireThat(
    v.version_id === quote_version_id && v.production_handover_ready,
    409,
    'quote_not_confirmed',
  )
  requireThat(!v.artwork_ref || v.artwork_ref === artwork_ref, 409, 'artwork_changed')
  await activeLead(s, v.lead_id)
  const order_id = uid()
  await s.insert('orders', {
    order_id,
    order_no: input.order_no ?? 'SO-' + order_id.slice(0, 8).toUpperCase(),
    quote_id,
    quote_version_id,
    lead_id: v.lead_id,
    product_id: v.product_id,
    product_version_id: v.product_version_id,
    qty: v.qty,
    unit_price_usd: v.unit_price_usd,
    currency: 'USD',
    sample_ref,
    artwork_ref,
    inspection_method,
    handover_status: 'in_production',
  })
  await s.rows("UPDATE leads SET status='won' WHERE @s AND lead_id=?", v.lead_id)
  await s.audit('order.create', order_id, 'ok', { version_id: quote_version_id })
  await generateDocument(s, order_id, { doc_type: 'PRODUCTION_HANDOVER', note: null })
  return order(s, order_id)
}

export async function documents(s: Session, id: string) {
  await s.one('SELECT 1 FROM orders WHERE @s AND order_id=?', id)
  const list = await s.rows<Data<'document'>>(
    'SELECT * FROM document_versions WHERE @s AND order_id=? ORDER BY created_at DESC,version_no DESC,version_id',
    id,
  )
  await s.audit('document.read', id)
  return list
}

export async function generateDocument(
  s: Session,
  id: string,
  { doc_type, note }: ReturnType<typeof DocumentInput.parse>,
) {
  // Never re-resolve the current product or quote. The order pins both original versions.
  const o = await order(s, id)
  const terms = await s.one(
    `SELECT v.incoterms,v.payment_terms,v.lead_days,v.packing_terms,
    c.created_by AS customer_confirmed_by,c.created_at AS customer_confirmed_at,a.created_by AS approved_by
    FROM quote_versions v
    JOIN quote_decisions c ON @s.c AND c.version_id=v.version_id AND c.decision='customer_confirmed'
    LEFT JOIN quote_decisions a ON @s.a AND a.version_id=v.version_id AND a.decision='approved'
    WHERE @s.v AND v.version_id=?`,
    o.quote_version_id,
  )
  const [previous] = await s.rows<Data<'document'>>(
    'SELECT version_id,version_no FROM document_versions WHERE @s AND order_id=? AND doc_type=? ORDER BY version_no DESC LIMIT 1',
    id,
    doc_type,
  )
  const priced = doc_type === 'PI' || doc_type === 'CI'
  const payload = {
    ...terms,
    doc_type,
    order_no: o.order_no,
    quote_id: o.quote_id,
    quote_version_id: o.quote_version_id,
    quote_version_no: o.quote_version_no,
    confirmation_ref: o.confirmation_ref,
    product_id: o.product_id,
    product_version_id: o.product_version_id,
    sku: o.sku,
    product_name: o.product_name,
    lead_id: o.lead_id,
    sample_ref: o.sample_ref,
    artwork_ref: o.artwork_ref,
    inspection_method: o.inspection_method,
    qty: o.qty,
    unit_price_usd: priced ? o.unit_price_usd : null,
    currency: priced ? o.currency : null,
    total_usd: priced ? extendedCost(o.qty, o.unit_price_usd) : null,
    note,
  }
  const version_id = uid(),
    previous_version_id = previous?.version_id ?? null
  await s.insert('document_versions', {
    order_id: id,
    doc_type,
    version_id,
    previous_version_id,
    version_no: (previous?.version_no ?? 0) + 1,
    payload,
    snapshot_hash: hash(payload),
  })
  await s.audit('document.version', id, 'ok', { version_id, previous_version_id })
  return s.one('SELECT * FROM document_versions WHERE @s AND version_id=?', version_id)
}

export async function addMilestone(
  s: Session,
  id: string,
  input: ReturnType<typeof MilestoneInput.parse>,
) {
  const o = await order(s, id)
  requireThat(
    !o.shipment_released_at || input.milestone_type === 'payment',
    409,
    'shipment_released',
  )
  const milestone_id = uid()
  await s.insert('order_milestones', { ...input, milestone_id, order_id: id })
  if (o.handover_status === 'ready_to_ship' && input.milestone_type !== 'payment')
    await s.rows("UPDATE orders SET handover_status='in_production' WHERE @s AND order_id=?", id)
  await s.audit('milestone.create', milestone_id)
  return s.one(milestoneSql + ' AND milestone_id=?', milestone_id)
}

export async function acceptMilestone(s: Session, id: string, milestone: string, evidence: string) {
  const o = await order(s, id)
  const m = o.milestones.find((row) => row.milestone_id === milestone)
  requireThat(m && m.acceptor_role === s.actor.role, 403, 'scope_denied')
  requireThat(m.status === 'pending', 409, 'already_confirmed')
  await s.one(
    `UPDATE order_milestones SET status='accepted',evidence_ref=?,accepted_by=?,accepted_at=now()
    WHERE @s AND order_id=? AND milestone_id=? AND status='pending' RETURNING milestone_id`,
    evidence,
    s.userId,
    id,
    milestone,
  )
  if (
    !o.shipment_released_at &&
    o.milestones.every(
      (row) =>
        row.milestone_id === milestone ||
        row.status === 'accepted' ||
        row.milestone_type === 'payment',
    )
  )
    await s.rows("UPDATE orders SET handover_status='ready_to_ship' WHERE @s AND order_id=?", id)
  await s.audit('milestone.accept', milestone)
  return s.one(milestoneSql + ' AND milestone_id=?', milestone)
}

export async function releaseShipment(s: Session, id: string, note: string) {
  requireThat(s.actor.role === '负责人', 403, 'scope_denied')
  const o = await order(s, id)
  requireThat(!o.shipment_released_at, 409, 'shipment_released')
  requireThat(
    o.sample_ref &&
      o.artwork_ref &&
      o.inspection_method &&
      (await s.rows('SELECT 1 FROM document_versions WHERE @s AND order_id=? LIMIT 1', id)).length,
    422,
    'handover_incomplete',
  )
  requireThat(
    o.milestones.every((m) => m.status === 'accepted' || m.milestone_type === 'payment'),
    409,
    'milestone_pending',
  )
  await s.one(
    `UPDATE orders SET handover_status='released',shipment_released_by=?,shipment_released_at=now(),shipment_release_note=?
    WHERE @s AND order_id=? AND shipment_released_at IS NULL RETURNING order_id`,
    s.userId,
    note,
    id,
  )
  await s.audit('shipment.release', id, 'ok', { version_id: o.quote_version_id })
  return order(s, id)
}
