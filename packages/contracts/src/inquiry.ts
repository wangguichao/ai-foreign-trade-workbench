import { z } from 'zod'
import { id, page } from './common'

const words = (max = 240) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes('\0'))
const ref = words()
const evidence = { created_at: z.string(), created_by: z.string() }
const gaps = z.array(ref).max(40).default([])
const optionalKey = words(120).nullish().default(null)
const sourceId = z.string().regex(/^[A-Za-z0-9_.:-]{1,140}$/)
export const SourceInput = z.strictObject({
  source_connection_id: sourceId,
  source_event_id: sourceId,
  occurred_at: z.iso.datetime({ offset: true }),
  utm_source: optionalKey,
  utm_medium: optionalKey,
  utm_campaign: optionalKey,
  product_id: optionalKey,
  content_version_id: optionalKey,
  raw_payload: z.union([words(500), z.record(z.string(), z.unknown())]).optional(),
})
const source = SourceInput.omit({ raw_payload: true })
  .extend({
    ...evidence,
    event_id: id,
    match_status: z.enum(['matched', 'unverified', 'conflict']),
    matched_attempt_id: id.nullable(),
    match_note: ref,
    raw_payload: z.object({ digest: z.string() }),
  })
  .strip()
export type SourceEvent = z.infer<typeof source>
export const MessageChannel = z.enum(['email', 'whatsapp', 'x_dm', 'website_form', 'exhibition'])
export const LeadStatus = z.enum(['new', 'qualified', 'quoting', 'won', 'archived'])
const party = z.strictObject({ name: ref.nullable(), country: words(90).nullable() })
export const LeadInput = z.strictObject({
  source_id: sourceId,
  channel: MessageChannel,
  source_connection_id: sourceId.nullish().default(null),
  source_event_id: sourceId.nullish().default(null),
  product_id: id.nullish().default(null),
  inquiry_verbatim: words(6000),
  match_basis: words(600).nullable(),
  info_date: z.iso.date(),
  data_gaps: gaps,
  single_source: z.boolean().default(true),
  contracting_party: party,
  paying_party: party,
  receiving_party: party,
  status: LeadStatus.default('new'),
})
export const VerifyParties = z.strictObject({ party_review_note: words(600) })
export const MergeLead = z.strictObject({ duplicate_lead_id: id, reason: ref })
const lead = LeadInput.extend({
  ...evidence,
  lead_id: id,
  party_review_status: z.enum(['consistent', 'pending_review', 'verified']),
  party_verified_by: z.string().nullable(),
  party_verifier_name: z.string().nullish(),
  party_verified_at: z.string().nullable(),
  party_review_note: z.string().nullable(),
  merged_into: id.nullable(),
  merge_reason: z.string().nullable(),
  source: source.nullable(),
}).strip()
export type Lead = z.infer<typeof lead>

export const MessageInput = z.strictObject({
  direction: z.enum(['inbound', 'outbound']),
  channel: MessageChannel,
  original_text: words(6000),
  source_ref: ref,
  missing_fields: gaps,
})
export const ExpectedVersion = z.strictObject({ expected_version_id: id })
export const ApproveReply = ExpectedVersion.extend({
  reply_text: words(6000).optional(),
  independent_check_ref: ref.optional(),
})
export const Analysis = z.strictObject({
  ai_intent: words(400),
  ai_translation: z.strictObject({ zh: words(10000), en: words(10000) }),
  ai_reply_draft: words(6000),
  ai_missing_fields: z.array(ref).max(20),
})
const approval = {
  approved_by: z.string().nullable(),
  approved_at: z.string().nullable(),
  approver_name: z.string().nullish(),
}
const message = MessageInput.extend({
  ...evidence,
  ...approval,
  message_id: id,
  lead_id: id,
  version_id: id,
  version_no: z.number(),
  ai_intent: z.string().nullable(),
  ai_translation: Analysis.shape.ai_translation.nullable(),
  ai_reply_draft: z.string().nullable(),
  ai_missing_fields: gaps,
  ai_mode: z.enum(['mock', 'live']).nullable(),
  security_alert: z.boolean(),
  independent_check_ref: z.string().nullable(),
  reply_text: z.string().nullable(),
  status: z.enum(['received', 'draft', 'approved', 'sent']),
  recorded_at: z.string(),
}).strip()
export type LeadMessage = z.infer<typeof message>

const money = z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,8})?$/)
const positive = money.refine((v) => /[1-9]/.test(v))
const days = z.number().int().min(0).max(36500)
export const SupplierInput = z.strictObject({
  product_id: id,
  supplier_name: ref,
  quote_unit: z.enum(['piece', 'carton', 'set']),
  units_per_pack: z.number().int().min(1).max(100000000),
  unit_price_cny: positive,
  tax_included: z.boolean().nullable(),
  freight_included: z.boolean().nullable(),
  freight_cny: money.nullable(),
  lead_days: days,
  valid_to: z.iso.date(),
  source_ref: ref,
})
const supplier = SupplierInput.extend({
  ...evidence,
  supplier_quote_id: id,
  price_per_piece_cny: z.string(),
}).strip()
export type SupplierQuote = z.infer<typeof supplier>

export const ExtraFee = z
  .strictObject({
    label: ref,
    amount: money.nullable(),
    payer: z.enum(['seller', 'buyer']),
    alreadyDeducted: z.boolean().optional(),
    owner_role: ref,
    source_ref: ref,
    status: z.enum(['estimated', 'verified', 'missing']),
  })
  .refine((v) => (v.amount === null) === (v.status === 'missing'))
export type ExtraFee = z.infer<typeof ExtraFee>
export const QuoteInput = z.strictObject({
  lead_id: id,
  product_id: id,
  product_version_id: id,
  source_message_id: id.nullish().default(null),
  supplier_quote_id: id.nullish().default(null),
  change_reason: words(600),
  qty: z.string().regex(/^[1-9]\d{0,9}$/),
  unit_price_usd: positive,
  fx_rate_cny_per_usd: positive,
  fx_source: ref,
  fx_date: z.iso.date(),
  base_variable_cost_cny: money,
  packaging_delta_cny_per_unit: money,
  extra_fees: z.array(ExtraFee).max(60),
  margin_floor: z
    .string()
    .regex(/^0(\.\d{1,8})?$/)
    .default('0.15'),
  incoterms: ref,
  payment_terms: ref,
  lead_days: days,
  valid_to: z.iso.date(),
  artwork_ref: ref.nullish().default(null),
  packing_terms: z.strictObject({ zh: ref, en: ref }).nullish().default(null),
  conflict_notes: words(1200).nullish().default(null),
})
export type QuoteInput = z.infer<typeof QuoteInput>
export const QuoteRevision = QuoteInput.extend(ExpectedVersion.shape)
export const CustomerConfirm = ExpectedVersion.extend({ confirmation_ref: ref })
const optionalValue = z.string().nullable()
const version = QuoteInput.extend({
  ...evidence,
  ...approval,
  quote_id: id,
  version_id: id,
  version_no: z.number(),
  previous_version_id: id.nullable(),
  income_cny: z.string(),
  cost_cny: optionalValue,
  profit_cny: optionalValue,
  margin_pct: optionalValue,
  margin_delta_pp: optionalValue,
  min_usd_price: optionalValue,
  missing_fees: z.array(ExtraFee),
  sensitivity: optionalValue,
  approval_required: z.boolean(),
  approval_reasons: z.array(z.string()),
  confirmation_ref: optionalValue,
  customer_confirmed_at: optionalValue,
  customer_confirmed_by: optionalValue,
  confirmer_name: optionalValue,
  production_handover_ready: z.boolean(),
  bilingual_quote_en: optionalValue,
  bilingual_quote_zh: optionalValue,
  is_current: z.boolean(),
  sku: ref,
  product_name: ref,
  source_text: optionalValue,
  source_ref: optionalValue,
}).strip()
export type QuoteVersion = z.infer<typeof version>
export const inquiryResponses = {
  sourceEvent: source,
  sourceEvents: page(source),
  lead,
  leads: page(lead),
  message,
  messages: page(message),
  replyExport: z.object({ text: z.string() }),
  supplierQuote: supplier,
  supplierQuotes: page(supplier),
  quote: version,
  quotes: page(version),
}
