import { z } from 'zod'
import { id, page } from './common'

const ref = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((v) => !v.includes('\0'))
const optional = ref.nullish().default(null)
const recorded = { created_by: z.string(), created_at: z.string() }
const count = z.int().min(0).max(2147483647)
const qty = count.positive()
const decimal = z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,8})?$/)
const amount = decimal.refine((s) => /[1-9]/.test(s))
const exact = z.string().regex(/^-?\d+(\.\d+)?$/)
const date = z.iso.date().refine((v) => v.slice(0, 4) !== '0000')
export const OrderInput = z.strictObject({
  quote_version_id: id,
  order_no: ref.optional(),
  sample_ref: ref,
  artwork_ref: ref,
  inspection_method: ref,
})
export const ReleaseInput = z.strictObject({ shipment_release_note: ref })
export const MilestoneInput = z.strictObject({
  milestone_type: z.enum(['production', 'inspection', 'loading', 'payment']),
  due_date: date,
  acceptor_role: z.enum(['负责人', '运营', '资料员']),
})
export const Acceptance = z.strictObject({ evidence_ref: ref })
const milestone = MilestoneInput.extend({
  ...recorded,
  milestone_id: id,
  order_id: id,
  status: z.enum(['pending', 'accepted']),
  evidence_ref: ref.nullable(),
  accepted_by: z.string().nullable(),
  acceptor_name: z.string().nullable(),
  accepted_at: z.string().nullable(),
}).strip()
const order = OrderInput.extend({
  ...recorded,
  order_id: id,
  order_no: ref,
  quote_id: id,
  quote_version_no: qty,
  confirmation_ref: ref,
  lead_id: id,
  product_id: id,
  product_version_id: id,
  sku: ref,
  product_name: ref,
  qty: exact,
  unit_price_usd: exact,
  currency: z.literal('USD'),
  handover_status: z.enum(['draft', 'in_production', 'ready_to_ship', 'released', 'completed']),
  shipment_released_by: z.string().nullable(),
  releaser_name: z.string().nullable(),
  shipment_released_at: z.string().nullable(),
  shipment_release_note: ref.nullable(),
  milestones: z.array(milestone),
}).strip()
export const DocumentInput = z.strictObject({
  doc_type: z.enum(['PI', 'CI', 'PL', 'PRODUCTION_HANDOVER']),
  note: optional,
})
const document = z.object({
  ...recorded,
  order_id: id,
  doc_type: DocumentInput.shape.doc_type,
  version_id: id,
  version_no: qty,
  previous_version_id: id.nullable(),
  snapshot_hash: z.string().length(64),
  payload: z.object({
    doc_type: DocumentInput.shape.doc_type,
    order_no: ref,
    quote_id: id,
    quote_version_id: id,
    quote_version_no: qty,
    confirmation_ref: ref,
    customer_confirmed_by: z.string(),
    customer_confirmed_at: z.string(),
    approved_by: z.string().nullable(),
    product_id: id,
    product_version_id: id,
    sku: ref,
    product_name: ref,
    lead_id: id,
    sample_ref: ref,
    artwork_ref: ref,
    inspection_method: ref,
    qty: exact,
    incoterms: ref,
    payment_terms: ref,
    lead_days: count,
    packing_terms: z.object({ zh: ref, en: ref }).nullable(),
    unit_price_usd: exact.nullable(),
    currency: z.literal('USD').nullable(),
    total_usd: exact.nullable(),
    note: ref.nullable(),
  }),
})

export const BatchInput = z.strictObject({
  batch_no: ref,
  order_id: id.nullish().default(null),
  product_id: id,
  warehouse_name: ref,
  channel_mode: z.enum([
    'direct_warehouse',
    'full_managed',
    'semi_managed',
    'creator_distribution',
    'dropship',
  ]),
  responsible_party: ref,
  bill_availability: ref,
  unit_cost_cny: amount,
  sent_qty: qty,
  carton_count: qty,
  tracking_no: ref,
  packaging_spec: ref,
  carrier_name: ref,
})
const batch = BatchInput.extend({
  ...recorded,
  batch_id: id,
  sku: ref,
  order_no: ref.nullable(),
}).strip()
export const CustodyInput = z.strictObject({
  node_type: z.enum(['dispatched', 'forwarder_handed', 'warehouse_received', 'listed']),
  external_ref: ref,
  qty,
  unit: z.enum(['件', 'piece', 'pcs']),
  carton_no: optional,
  weight_kg: amount.nullish().default(null),
  occurred_at: z.iso
    .datetime({ offset: true })
    .refine((v) => v.slice(0, 4) !== '0000' && Number.isFinite(Date.parse(v))),
  evidence_ref: ref,
  note: optional,
})
const custody = CustodyInput.extend({
  ...recorded,
  batch_id: id,
  event_id: id,
  duplicate: z.boolean().default(false),
}).strip()
export const StockState = z.enum([
  'in_transit',
  'pending_putaway',
  'sellable',
  'frozen',
  'return_inspection',
])
export const StockMove = z.strictObject({
  from_state: StockState,
  to_state: StockState,
  qty,
  reason: ref,
  evidence_ref: ref,
  idempotency_key: ref.refine((v) => !v.startsWith('system:')),
})
const entry = StockMove.extend({
  ...recorded,
  entry_id: id,
  batch_id: id,
  product_id: id,
  from_state: StockState.nullable(),
  idempotency_key: ref,
  duplicate: z.boolean().default(false),
}).strip()
const stock = z.object({
  batch_id: id,
  balances: z.record(StockState, count),
  entries: z.array(entry),
  dispatched_qty: count,
  listed_qty: count.nullable(),
  gap: exact.nullable(),
  exposure: exact.nullable(),
  total: count,
  confirmed_missing_qty: count,
  missing_from_transit: count,
  missing_from_pending: count,
  reconciled: z.boolean(),
})
export const ClaimInput = z
  .strictObject({
    batch_id: id,
    inspection_qty: count,
    confirmed_missing_qty: qty,
    inspection_reason: optional,
    evidence_ref: ref,
    evidence_deadline: date,
  })
  .refine((v) => !v.inspection_qty || !!v.inspection_reason, { path: ['inspection_reason'] })
const eventBase = { event_date: date, amount_cny: amount, evidence_ref: ref }
export const ClaimEventInput = z.discriminatedUnion('status', [
  z.strictObject({ ...eventBase, status: z.literal('requested') }),
  z.strictObject({ ...eventBase, status: z.literal('approved'), amount_cny: decimal }),
  z.strictObject({ ...eventBase, status: z.literal('received'), settlement_ref: ref }),
])
const claimEvent = z.object({
  ...recorded,
  ...eventBase,
  amount_cny: decimal,
  event_id: id,
  claim_id: id,
  status: z.enum(['requested', 'approved', 'received']),
  settlement_ref: ref.nullable(),
})
const claim = z.object({
  ...recorded,
  ...ClaimInput.shape,
  claim_id: id,
  listed_qty: count,
  sent_qty: qty,
  unit_cost_cny: amount,
  events: z.array(claimEvent),
  gap: exact,
  exposure: exact,
  heldCost: exact,
  missingCost: exact,
  requested: exact.nullable(),
  approved: exact.nullable(),
  received: exact.nullable(),
  net: exact.nullable(),
})
export const DecisionInput = z.strictObject({
  batch_id: id,
  decision: ref,
  owner: ref,
  next_observation: ref,
})
const decision = DecisionInput.extend({ ...recorded, decision_id: id, batch_no: ref }).strip()
const retrospective = z.object({
  groups: z.array(
    z.object({
      warehouse_name: ref,
      packaging_spec: ref,
      carrier_name: ref,
      batch_count: qty,
      confirmed_missing_qty: exact,
      confirmed_cost_cny: exact,
      received_cny: exact.nullable(),
      net_cny: exact.nullable(),
      pending_count: count,
    }),
  ),
  decisions: z.array(decision),
})
export const fulfillmentResponses = {
  order,
  orders: page(order),
  milestone,
  document,
  documents: page(document),
  batch,
  batches: page(batch),
  custody,
  custodyEvents: page(custody),
  entry,
  stock,
  claim,
  claims: page(claim),
  decision,
  retrospective,
}
