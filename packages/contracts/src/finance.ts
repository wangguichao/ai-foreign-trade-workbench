import { z } from 'zod'
import { id } from './common'

const ref = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((v) => !v.includes('\0'))
const safe = ref.refine((v) => !/(?:\d[\s._-]*){7}|@|iban|password|密码/i.test(v.normalize('NFKC')))
const date = z.iso.date().refine((v) => !v.startsWith('0000'))
const period = z.string().regex(/^\d{4}-(0[1-9]|1[012])$/)
const money = z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/)
const positive = money.refine((v) => /[1-9]/.test(v))
const rate = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})(\.\d{1,8})?$/)
  .refine((v) => /[1-9]/.test(v))
const exact = z.string().regex(/^-?\d+(\.\d+)?$/)
const stamp = { created_by: z.string(), created_at: z.string() }
const currency = z.enum(['USD', 'EUR', 'GBP', 'CNY'])
const bank = z.strictObject({
  bank_ref: ref,
  entry_date: date,
  payer_name: ref,
  currency,
  gross_amount: positive,
  bank_fee: money,
  fx_rate_to_cny: rate.nullish().default(null),
  fx_source: ref.nullish().default(null),
  fx_date: date.nullish().default(null),
  entry_type: z.enum(['customer_receipt', 'claim_payout', 'refund']),
  evidence_ref: ref,
})
export const BankInput = bank.extend({ net_amount: money.optional() })
export const RateInput = z.strictObject({ rate, source: ref, rate_date: date })
export const AllocationInput = z.strictObject({
  order_id: id,
  allocated_amount: positive,
  currency: currency.optional(),
  fx_diff_cny: z
    .string()
    .regex(/^-?(0|[1-9]\d{0,13})(\.\d{1,2})?$/)
    .nullish()
    .default(null),
  note: ref.nullish().default(null),
})
const allocation = AllocationInput.extend({ ...stamp, allocation_id: id, entry_id: id }).strip()
const entry = bank
  .extend({
    ...stamp,
    entry_id: id,
    net_amount: money,
    allocated_total: money,
    unallocated: money,
    allocations: z.array(allocation),
  })
  .strip()
export const FeeInput = z.strictObject({
  order_id: id,
  batch_id: id.nullish().default(null),
  category: z.enum(['commission', 'ad', 'freight', 'refund', 'inspection', 'other']),
  base_cost: z.boolean().default(false),
  amount_cny: money,
  already_deducted: z.boolean(),
  accrual_period: period,
  posting_period: period,
  allocation_rule: ref,
  status: z.enum(['estimated', 'billed', 'paid']),
  evidence_ref: ref,
})
const fee = FeeInput.extend({ ...stamp, fee_id: id }).strip()
const layer = z.object({
  income_cny: exact.nullable(),
  cost_cny: exact.nullable(),
  profit_cny: exact.nullable(),
  missing_items: z.array(z.string()),
})
const metrics = {
  quoted_estimated: layer,
  billed: layer,
  actual_received: layer,
  claim_received_cny: exact,
}
export const ProfitGroup = z.enum(['order', 'product', 'site'])
const profit = z.object({
  group_by: ProfitGroup,
  items: z.array(
    z.object({ key: z.string(), label: z.string(), order_ids: z.array(id), ...metrics }),
  ),
  orders: z.array(
    z.object({
      order_id: id,
      order_no: ref,
      product_id: id,
      sku: ref,
      quote_version_id: id,
      ci_version_id: id.nullable(),
      fx_source: ref,
      fx_date: date,
      fx_rate_cny_per_usd: exact,
      ...metrics,
    }),
  ),
  batches: z.array(z.object({ batch_id: id, batch_no: ref, order_id: id.nullable() })),
})

const account = {
  party_name: safe,
  proposed_account_masked: z.string().regex(/^\*{4}\d{4}$/),
  bank_name: safe,
}
export const AccountInput = z.strictObject({
  ...account,
  source_message_id: id.nullish().default(null),
  source_ref: safe,
})
const channel = z.enum(['callback', 'video', 'in_person'])
export const Verification = z
  .strictObject(account)
  .partial()
  .extend({ independent_channel: channel, verification_evidence_ref: safe })
export const AccountDecision = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  decision_note: safe,
})
const change = z.object({
  ...stamp,
  change_id: id,
  source_ref: ref,
  source_message_id: id.nullable(),
  source_lead_id: id.nullable(),
  party_name: ref.nullable(),
  bank_name: ref.nullable(),
  proposed_account_masked: account.proposed_account_masked.nullable(),
  status: z.enum(['pending_independent_verification', 'verified', 'approved', 'rejected']),
  verified_by: z.string().nullable(),
  verifier_name: z.string().nullable(),
  decider_name: z.string().nullable(),
  verified_at: z.string().nullable(),
  independent_channel: channel.nullable(),
  verification_evidence_ref: ref.nullable(),
  decided_by: z.string().nullable(),
  decided_at: z.string().nullable(),
  decision_note: ref.nullable(),
})

const Scenario = z.enum([
  'tax_9810',
  'eu_gpsr_19',
  'eu_low_value_tariff',
  'ip_media_rights',
  'chargeback_dispute',
])
export { Scenario as ComplianceScenario }
const reviewer = z.enum(['负责人', '运营', '资料员', '财务'])
const criteria = { country: ref, category: ref, channel: ref }
export const RuleInput = z.strictObject({
  scenario: Scenario,
  ...criteria,
  effective_from: date,
  effective_to: date.nullish().default(null),
  source_version: ref,
  reviewer_role: reviewer,
  checklist: z.array(ref).min(1).max(30),
})
const rule = RuleInput.extend({ ...stamp, rule_id: id, version_no: z.int() }).strip()
const qty = z.int().nonnegative().max(2147483647)
const facts = z
  .strictObject({
    declaration_line: ref,
    sold: qty,
    unsold: qty,
    returned: qty,
    sales_evidence: ref,
    manufacturer: ref,
    eu_responsible: ref,
    product_identifier: ref,
    market_language: ref,
    safety_warning: ref,
    page_snapshot: ref,
    declaration_method: ref,
    hs_code: ref,
    rate_source: ref,
    unit_tax_eur: money,
    single: qty,
    bundle: qty,
    warehouse: qty,
    media_version_id: id,
    brand_license: ref,
    brand_region: ref,
    brand_channel: ref,
    brand_valid_to: date,
    dispute_reason: ref,
    return_terms: ref,
    additional_evidence: z.array(ref).max(30),
  })
  .partial()
export type ReviewFacts = z.infer<typeof facts>
export const TaskInput = z.strictObject({
  scenario: Scenario,
  ...criteria,
  transaction_date: date,
  source_ref: ref,
  original_location: ref,
  due_date: date,
  order_id: id.nullish().default(null),
  batch_id: id.nullish().default(null),
  facts: facts.default({}),
})
export const ReviewInput = z.strictObject({
  order_id: id.optional(),
  batch_id: id.optional(),
  status: z.enum(['under_review', 'resolved']).default('resolved'),
  evidence_ref: ref,
  facts: facts.default({}),
})
const task = TaskInput.extend({
  ...stamp,
  task_id: id,
  rule_id: id,
  version_no: z.int(),
  reviewer_role: reviewer,
  missing_items: z.array(z.string()),
  status: z.enum(['open', 'under_review', 'blocked_unknown_classification', 'resolved']),
  reviewed_at: z.string().nullable(),
  reviewed_by: z.string().nullable(),
  reviewer_name: z.string().nullable(),
  review_ref: ref.nullable(),
}).strip()
export const TariffInput = z.strictObject({
  country: ref,
  category: ref,
  channel: ref,
  transaction_date: date,
  declaration_method: ref,
  hs_code: ref.nullish(),
  unit_tax_eur: money.nullish(),
  rate_source: ref.nullish(),
  single: qty.optional(),
  bundle: qty.optional(),
  warehouse: qty.optional(),
  source_ref: ref,
  original_location: ref,
  due_date: date,
})
const tariff = z.object({
  tax_amount: exact.nullable(),
  single: exact.nullable(),
  bundle: exact.nullable(),
  warehouse: exact.nullable(),
  notice: ref,
  task_id: id,
  rule_id: id,
  status: task.shape.status,
})
export const PackageInput = z.strictObject({
  task_id: id,
  scenario: Scenario.optional(),
  order_id: id.optional(),
  batch_id: id.optional(),
})
const event = z.strictObject({
  at: z.string(),
  kind: z.string(),
  object_id: z.string(),
  digest: z.string(),
  actor_alias: z.string(),
})
const evidence = z.object({
  ...stamp,
  package_id: id,
  task_id: id,
  redaction_summary: ref,
  package_hash: z.string(),
  manifest: z.strictObject({
    scenario: Scenario,
    rule_id: id,
    version_no: z.int(),
    task_id: id,
    order_id: id.nullable(),
    batch_id: id.nullable(),
    status: task.shape.status,
    missing_count: z.int(),
    timeline: z.array(event),
  }),
})
export const viewpoints = [
  '老板／业务主管',
  '业务员／采购',
  '跟单员／质检',
  '店铺运营／市场',
  '仓储物流／客服',
  '财务／单证',
] as const
const card = z.object({
  question: ref,
  impact: z.string().nullable(),
  due_date: z.string().nullable(),
  owner_role: ref,
  source_id: id,
  source_label: z.string().optional(),
  target: z.enum(['quote', 'truck', 'studio', 'records', 'wallet']),
  focus_id: id,
  section: z.enum([
    'rights',
    'lead',
    'pricing',
    'order',
    'batch',
    'content',
    'release',
    'account',
    'bank',
    'compliance',
  ]),
  missing_items: z.array(z.string()),
  provider: ref,
  action: ref,
})
const today = z.object({
  as_of: date,
  groups: z
    .array(z.object({ role: z.enum(viewpoints), visible: z.boolean(), cards: z.array(card) }))
    .length(6),
})
export const financeResponses = {
  bankEntry: entry,
  bankEntries: z.array(entry),
  fee,
  fees: z.array(fee),
  profitSummary: profit,
  accountChange: change,
  accountChanges: z.array(change),
  rule,
  rules: z.array(rule),
  complianceTask: task,
  complianceTasks: z.array(task),
  tariff,
  evidencePackage: evidence,
  evidencePackages: z.array(evidence),
  today,
}
