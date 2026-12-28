import { z } from 'zod'
import { id, page } from './common'
import { inquiryResponses } from './inquiry'
import { fulfillmentResponses } from './fulfillment'
import { financeResponses } from './finance'
export * from './finance'
export * from './fulfillment'
export { id, page }
export * from './inquiry'
const text = z.string().trim().min(1).max(240)
export const Role = z.enum(['资料员', '运营', '负责人', '管理员', '财务'])
export type Role = z.infer<typeof Role>
export const Channel = z.enum([
  'wordpress',
  'x',
  'facebook_page',
  'facebook_group',
  'facebook_profile',
  'catalogue',
  'email',
])
export type Channel = z.infer<typeof Channel>
export const mediums = {
  wordpress: 'site',
  x: 'social',
  facebook_page: 'social',
  facebook_group: 'social',
  facebook_profile: 'social',
  catalogue: 'pdf',
  email: 'email',
} as const
export const Tracking = z
  .strictObject({
    utm_source: Channel,
    utm_medium: z.enum(['site', 'social', 'pdf', 'email']),
    utm_campaign: id,
    product_id: id,
    content_version_id: id,
  })
  .refine((t) => mediums[t.utm_source] === t.utm_medium)
// Accept only public HTTPS hostnames. URL also normalizes nondecimal IPv4 forms.
export function publicHttps(raw: string) {
  try {
    const u = new URL(raw)
    return (
      /^https:\/\/[^/\\?#@]+(?:[/?]|$)/i.test(raw) &&
      !/[\s\\#]/.test(raw) &&
      !/\.invalid\b/i.test(raw) &&
      !u.username &&
      !u.password &&
      u.protocol === 'https:' &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i.test(u.hostname) &&
      !/\.(localhost|local|invalid|internal|lan|home|arpa)$/i.test(u.hostname) &&
      ![...u.searchParams.keys()].some((k) =>
        /token|password|secret|api[_-]?key|signature/i.test(k),
      )
    )
  } catch {
    return false
  }
}
export const Settings = z.strictObject({
  brand_name: z.string().trim().max(100),
  store_name: text,
  social_handle: z.string().trim().max(100),
  landing_url: z.string().trim().max(1500).refine(publicHttps).nullable(),
  cta_text: text.refine((v) => !/[\r\n<>@]|:\/\/|www\.|\.invalid\b|[\w-]+\.[a-z]{2,}\b/i.test(v)),
  default_timezone: text.refine((timeZone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone })
      return true
    } catch {
      return false
    }
  }),
})
export type Settings = z.infer<typeof Settings>
export const Member = z.object({
  user_id: z.string(),
  email: z.string(),
  display_name: text,
  role: Role,
  must_change_password: z.boolean(),
  status: z.enum(['active', 'disabled']),
})
export type Member = z.infer<typeof Member>
const quotaLimit = z.int().positive().max(2147483647).nullable()
const unitPrice = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/)
  .nullable()
export const QuotaPolicy = z.strictObject({
  daily_text_limit: quotaLimit,
  daily_image_limit: quotaLimit,
  monthly_text_limit: quotaLimit,
  monthly_image_limit: quotaLimit,
  enforce_in_mock: z.boolean(),
  text_unit_cost_cny: unitPrice,
  image_unit_cost_cny: unitPrice,
})
export type QuotaPolicy = z.infer<typeof QuotaPolicy>
const usageCounts = z.object({
  daily_text: z.int(),
  monthly_text: z.int(),
  daily_image: z.int(),
  monthly_image: z.int(),
  total_tokens: z.int().nullable(),
  estimated_cost_cny: z.string().nullable(),
  daily_text_held: z.int(),
  monthly_text_held: z.int(),
  daily_image_held: z.int(),
  monthly_image_held: z.int(),
})
const usageMode = z.enum(['mock', 'live'])
const aiUsage = usageCounts.extend({
  timezone: z.string(),
  text_mode: usageMode,
  image_mode: usageMode,
  policy: QuotaPolicy,
  members: z.array(
    usageCounts.extend({ user_id: z.string(), display_name: z.string(), role: Role }),
  ),
})
export const ManagedChannel = z.enum(['x', 'facebook_page', 'wordpress'])
export type ManagedChannel = z.infer<typeof ManagedChannel>
export const credentialKeys = {
  x: [
    'X_USER_ID',
    'X_OAUTH2_ACCESS_TOKEN',
    'X_OAUTH2_CLIENT_ID',
    'X_OAUTH2_CLIENT_SECRET',
    'X_OAUTH2_REFRESH_TOKEN',
    'X_API_KEY',
    'X_API_SECRET',
    'X_ACCESS_TOKEN',
    'X_ACCESS_TOKEN_SECRET',
  ],
  facebook_page: ['FACEBOOK_PAGE_ID', 'FACEBOOK_PAGE_ACCESS_TOKEN'],
  wordpress: ['WORDPRESS_URL', 'WORDPRESS_USERNAME', 'WORDPRESS_APP_PASSWORD'],
}
export const Connection = z.object({
  channel: ManagedChannel,
  unavailable: z.boolean(),
  source: z.enum(['page', 'environment', 'none']),
  last_test: z.object({ ok: z.boolean(), message: text, at: z.string() }).nullable(),
})
export function tracking(
  channel: Channel,
  campaign: string,
  product: string,
  version: string,
  base: string,
): string
export function tracking(
  channel: Channel,
  campaign: string,
  product: string,
  version: string,
  base?: string | null,
): string | null
export function tracking(
  channel: Channel,
  campaign: string,
  product: string,
  version: string,
  base?: string | null,
) {
  // Legacy CLI probes pass four arguments and reconcile by standalone version ID.
  // Store generation always passes an explicit landing URL or null.
  if (base === undefined) return 'content_version_id=' + id.parse(version)
  if (base === null) return null
  const url = new URL(Settings.shape.landing_url.unwrap().parse(base))
  const t = Tracking.parse({
    utm_source: channel,
    utm_medium: mediums[channel],
    utm_campaign: campaign,
    product_id: product,
    content_version_id: version,
  })
  for (const [key, value] of Object.entries(t)) url.searchParams.set(key, value)
  return url.href
}
export function validateTracking(url: string) {
  if (!publicHttps(url)) return false
  const params = new URL(url).searchParams
  const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'product_id', 'content_version_id']
  return (
    keys.every((key) => params.getAll(key).length === 1) &&
    Tracking.safeParse(Object.fromEntries(keys.map((k) => [k, params.get(k)]))).success
  )
}
export const Code = z.enum(['general', 'auto', 'hardware_home'])
const Fit = z
  .strictObject({
    model: text,
    from: z.number().int().min(1886),
    to: z.number().int().max(2100),
  })
  .refine((v) => v.from <= v.to)
const tolerance = z.strictObject({
  upper: z.string().regex(/^\+?\d+(\.\d+)?$/),
  lower: z.string().regex(/^-\d+(\.\d+)?$|^0$/),
})
export const fieldTypes = {
  text,
  positive: z.number().int().positive(),
  fitments: z.array(Fit).min(1).max(30),
  tolerance,
}
const Field = z.strictObject({
  key: id,
  label: text,
  type: z.enum(['text', 'positive', 'fitments', 'tolerance']),
  unit: text.nullable(),
  required_if: z.enum(['always', 'fitment', 'aftermarket', 'dimensions', 'installation']),
  ai_policy: z.enum(['deny', 'copy', 'translate']),
  source_path: id,
  owner_role: text,
})
export const IndustryPack = z
  .strictObject({
    pack_code: Code,
    label: text,
    version_no: z.string().regex(/^\d+\.\d+$/),
    schema: z.array(Field),
    glossary: z.record(text, text),
    banned_terms: z.array(text),
    checks: z.array(
      z.object({ code: id, trigger: text, severity: z.literal('block'), owner: text }),
    ),
    prompts: z.record(id, text),
    effective_from: z.iso.datetime(),
  })
  .refine((p) => new Set(p.schema.map((f) => f.key)).size === p.schema.length)
export type Pack = z.infer<typeof IndustryPack>
// Shared catalog attributes are independent of immutable industry pack versions.
type PackField = Pack['schema'][number]
export type CatalogField = Omit<PackField, 'required_if'> & {
  required_if: PackField['required_if'] | 'optional'
}
function sharedField(key: string, label: string, unit: string | null): CatalogField {
  return {
    key,
    label,
    unit,
    type: unit ? 'positive' : 'text',
    required_if: 'optional',
    owner_role: '资料员',
    ai_policy: 'deny',
    source_path: key,
  }
}
export function catalogFields(pack: Pack): CatalogField[] {
  return [
    ...pack.schema,
    ...[
      sharedField('material', '材质', null),
      sharedField('units_per_pack', '装箱数', '件/箱'),
      sharedField('moq', '起订量', '件'),
      sharedField('lead_days', '交期(天)', '天'),
      sharedField('specs', '规格补充', null),
    ].filter((f) => !pack.schema.some((d) => d.key === f.key)),
  ]
}
export function packId(p: Pack) {
  return p.pack_code + '_' + p.version_no.replace('.', '_')
}
export const Fact = z.strictObject({
  value: z.union([text, fieldTypes.positive, fieldTypes.fitments, tolerance]),
  source_ref: text,
  verification: z.enum(['verified', 'unverified']),
  allowed: z.boolean(),
})
export type Facts = Record<string, z.infer<typeof Fact>>
export const ProductInput = z.strictObject({
  sku: text,
  name_zh: text,
  name_en: text,
  pack_code: Code,
  pack_version_id: id,
  flags: z.strictObject({
    fitment: z.boolean(),
    aftermarket: z.boolean(),
    dimensions: z.boolean(),
    installation: z.boolean(),
  }),
  facts: z.record(id, Fact),
  shared_banned_terms: z.array(text).default([]),
  change_reason: text,
})
export type ProductInput = z.infer<typeof ProductInput>
export const ProductExtractRequest = z.strictObject({
  pack_code: Code,
  raw_text: z.string().trim().min(5).max(4000),
})
export const ProductExtractResult = z.strictObject({
  sku: text.optional(),
  name_zh: text.optional(),
  name_en: text.optional(),
  flags: ProductInput.shape.flags.partial().optional(),
  facts: z.record(id, Fact.pick({ value: true, source_ref: true })),
})
export type ProductExtractResult = z.infer<typeof ProductExtractResult>
export const Revision = ProductInput.extend({ expected_version_id: id })
export const Review = z
  .strictObject({
    license_ref: text,
    channels: z.array(Channel).min(1),
    regions: z.array(id).min(1),
    valid_from: z.iso.datetime(),
    valid_to: z.iso.datetime(),
    decision: z.enum(['approved', 'revoked']),
  })
  .refine((v) => Date.parse(v.valid_from) < Date.parse(v.valid_to))
export const Draft = z.strictObject({
  brief: z.string().trim().max(400).optional(),
  product_version_id: id,
  pack_version_id: id,
  asset_version_ids: z.array(id).min(1).max(8),
  channels: z
    .array(Channel)
    .min(1)
    .refine((a) => new Set(a).size === a.length),
  market: id,
  locale: z.literal('en'),
  campaign_id: id,
})
export const Quality = z.enum(['low', 'medium', 'high', 'auto'])
export const ImageSize = z.enum(['1024x1024', '1536x1024', '1280x720', '832x1040', 'auto'])
export const EditMode = z.enum([
  'auto',
  'multipart_single',
  'multipart_array',
  'json_images',
  'chat_completions',
])
export const VisualRequest = z.strictObject({
  product_version_id: id,
  pack_version_id: id,
  reference_asset_ids: z
    .array(id)
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length),
  channel: Channel,
  size: ImageSize,
  quality: Quality.optional(),
  style_note: z.string().trim().max(600).optional(),
})
export type VisualRequest = z.infer<typeof VisualRequest>
const engine = z.object({
  ready: z.boolean(),
  host: z.string().nullable(),
  model: text.nullable(),
})
export const AIStatus = z.object({
  mode: z.enum(['mock', 'live']),
  text: engine,
  image: engine.extend({ quality: Quality.nullable(), edit_mode: EditMode }),
})
export const aiErrors = {
  ai_config: 'AI 接口配置有误，请联系管理员',
  ai_auth: 'AI 接口认证失败，请核对授权',
  ai_rate: 'AI 请求已限流或额度不足，请核对后再试',
  ai_gateway: 'AI 服务暂时不可用，请先核对调用记录',
  ai_rejected: 'AI 接口拒绝请求，请核对模型和参数',
  ai_timeout: 'AI 请求超时，请先核对调用记录，避免重复计费',
  ai_network: 'AI 网络连接异常，请先核对调用记录',
  ai_invalid: 'AI 返回格式或内容不合规，未采用该结果',
  ai_url: '已拦截不安全的图片地址',
  ai_size: 'AI 返回内容过大',
  ai_sensitive: '输入内容含敏感信息，请移除后再试',
}
export const Preflight = z.strictObject({ translation_verified: z.boolean() })
export const ContentRevision = z.strictObject({
  title: text,
  body: z.string().trim().min(1).max(4000),
})
export type ContentRevision = z.infer<typeof ContentRevision>
export const Approval = z.strictObject({
  report_id: id,
  payload_hash: id,
  action: z.enum(['publish', 'export']),
  account_id: id,
})
export const Scenario = z.enum(['ok', 'unauthorized', 'timeout_then_reconcile'])
export type Scenario = z.infer<typeof Scenario>
export const Publish = z.strictObject({
  scheduled_for: z.iso.datetime().nullable().optional(),
  content_version_id: id,
  connector_account_id: id,
  action: z.literal('publish'),
  approval_id: id,
  scenario: Scenario,
})
export const PublishRequest = Publish.extend({
  expected_mode: z.enum(['mock', 'live']).optional(),
})
export const ErrorBody = z.object({
  request_id: id,
  code: z.string(),
  field: z.string().nullable(),
  retryable: z.boolean(),
  owner_role: Role,
})
const spec = z.record(z.string(), z.string())
const strings = z.array(z.string())
const shared = {
  locale: text,
  images: strings,
  alt_text: strings,
  references: strings,
  tracking_url: z.string().nullable(),
  cta_text: text.optional(),
}
// Preserve read access to immutable historical payloads. Only current links pass
// admission for new versions and the independent preflight digest check.
const StoredPayload = z.discriminatedUnion('channel', [
  z.object({
    ...shared,
    channel: z.literal('wordpress'),
    title: text,
    slug: text,
    spec_table: spec,
    body_html: z.string(),
    seo_title: text,
    meta_description: z.string(),
    featured_image: id,
    gallery: strings,
    cta: z.string(),
  }),
  z.object({
    ...shared,
    channel: z.literal('x'),
    text: z.string(),
    hashtags: strings,
    weighted_length: z.number(),
  }),
  z.object({
    ...shared,
    channel: z.literal('facebook_page'),
    message: z.string(),
    link: z.string().nullable(),
    photo: id,
    caption: z.string(),
  }),
  z.object({
    ...shared,
    channel: z.enum(['facebook_group', 'facebook_profile']),
    intro: text,
    body: z.string(),
    rules_note: text,
    manifest: strings,
  }),
  z.object({
    ...shared,
    channel: z.literal('catalogue'),
    cover: text,
    sections: strings,
    spec_table: spec,
    contact_cta: z.string(),
  }),
  z.object({
    ...shared,
    channel: z.literal('email'),
    subject: text,
    salutation: text.nullable(),
    body: z.string(),
    signature: text.nullable(),
    cta: z.string(),
  }),
])
export const Payload = StoredPayload.refine(
  (p) => p.tracking_url === null || validateTracking(p.tracking_url),
)
export type Payload = z.infer<typeof Payload>
export function plainBody(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?p>/gi, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
}
export function editableCopy(p: Payload): ContentRevision {
  const strip = (title: string, raw: string) => {
    const body = raw.replaceAll(p.tracking_url ?? p.cta_text ?? '', '').trim()
    return { title, body: body.startsWith(title + '\n') ? body.slice(title.length + 1) : body }
  }
  switch (p.channel) {
    case 'wordpress':
      return { title: p.title, body: plainBody(p.body_html) }
    case 'x':
      return strip(p.alt_text[0] ?? '', p.text)
    case 'facebook_page':
      return strip(p.caption, p.message)
    case 'facebook_group':
    case 'facebook_profile':
      return strip(p.intro, p.body)
    case 'catalogue':
      return { title: p.cover, body: p.sections.join('\n') }
    case 'email':
      return {
        title: p.subject,
        body: p.body.replaceAll(p.tracking_url ?? p.cta_text ?? '', '').trim(),
      }
  }
}
// Check the published words, not serialized JSON (where a newline becomes a literal "\n")
// or metadata such as alt text and the specification table.
export function hasAftermarketStatement(payload: Payload) {
  const copy =
    payload.channel === 'x'
      ? payload.text
      : payload.channel === 'facebook_page'
        ? payload.message
        : Object.values(editableCopy(payload)).join('\n')
  return /\b(Compatible|Replacement)\b/i.test(
    copy.replaceAll(payload.tracking_url ?? payload.cta_text ?? '', ''),
  )
}
// The editor never owns the tracking link. Preview and persistence use the same projection.
export function revisionPayload(
  base: Payload,
  input: ContentRevision,
  tracking_url: string | null,
  cta_text = base.cta_text ?? 'DM us for quote & spec sheet',
): Payload {
  const footer = tracking_url ?? cta_text
  const title = input.title.trim()
  const body = input.body.trim().replace(/\r\n?/g, '\n')
  const shared = { tracking_url, cta_text, alt_text: base.images.map(() => title) }
  const linked = body + '\n' + footer
  switch (base.channel) {
    case 'wordpress': {
      const html = body
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')
        .replaceAll('\n', '<br>')
      return {
        ...base,
        ...shared,
        title,
        seo_title: title,
        meta_description: body,
        body_html: '<p>' + html + '</p>',
        cta: footer,
      }
    }
    case 'x': {
      // X has no separate title field. The opening line is part of the post.
      const copy = title + '\n' + body + '\n'
      const weighted_length = Array.from(tracking_url ? copy : copy + footer).reduce(
        (n, ch) => n + (ch.charCodeAt(0) > 255 ? 2 : 1),
        tracking_url ? 23 : 0,
      )
      return { ...base, ...shared, text: copy + footer, weighted_length }
    }
    case 'facebook_page':
      return {
        ...base,
        ...shared,
        caption: title,
        message: title + '\n' + linked,
        link: tracking_url,
      }
    case 'facebook_group':
    case 'facebook_profile':
      return { ...base, ...shared, intro: title, body: linked }
    case 'catalogue':
      return {
        ...base,
        ...shared,
        cover: title,
        sections: body.split('\n'),
        contact_cta: footer,
      }
    case 'email':
      return { ...base, ...shared, subject: title, body: linked, cta: footer }
  }
}
export const Product = ProductInput.extend({
  archived: z.boolean().default(false),
  product_id: id,
  version_id: id,
  version_no: z.number(),
  partitions: z.record(id, z.record(id, Fact)),
  tasks: z.array(z.object({ field_key: id, owner_id: text, due_at: z.string() })),
}).strip()
export type Product = z.infer<typeof Product>
export const Media = z.object({
  archived: z.boolean().default(false),
  kind: z.enum(['original', 'derived']),
  product_ids: z.array(id).default([]),
  parents: z.array(id).default([]),
  channels: z.array(id).nullish(),
  regions: z.array(id).nullish(),
  version_id: id,
  sha256: id,
  mime: text,
  rights_status: text,
  width_px: z.number(),
  height_px: z.number(),
})
export const Evidence = z.object({
  key: id,
  original: z.string(),
  translation: z.string(),
  source_ref: text,
})
export const Report = z.object({
  report_id: id,
  content_version_id: id,
  checked_at: z.string(),
  rule_version: text,
  findings: z.array(
    z.object({
      code: text,
      path: text,
      severity: text,
      owner: text,
      resolution: text,
      evidence_ref: text,
    }),
  ),
})
export const Content = z.object({
  version_id: id,
  product_version_id: id,
  pack_version_id: id,
  draft_version_id: id,
  market: id,
  channel: Channel,
  account_id: id,
  action: z.enum(['publish', 'export']),
  payload: StoredPayload,
  payload_hash: id,
  tracking_url: z.string().nullable(),
  evidence_map: z.array(Evidence),
  visual: z.object({ label: text, layout: text, assets: strings }),
  approval_id: id.nullable(),
  report: Report.nullable(),
})
export type Content = z.infer<typeof Content>
export const Attempt = z.object({
  attempt_id: id,
  submitted_at: z.string(),
  content_version_id: id,
  scheduled_for: z.string().nullable().default(null),
  status: z.enum([
    'scheduled',
    'pending_receipt',
    'succeeded',
    'failed',
    'draft_fallback',
    'cancelled',
  ]),
  phase: text,
  scenario: Scenario,
  external_post_id: text.nullable(),
  external_url: text.nullable(),
  receipt_ref: text.nullable(),
  error_code: text.nullable(),
  next_check_at: z.string().nullable(),
  query_url: z.string(),
})
export const Audit = z.object({
  event_id: id,
  request_id: id,
  role_id: text,
  action: text,
  result: text,
  reason_code: text.nullable(),
  object_id: z.string().nullable(),
  occurred_at: z.string(),
})
export function csvText(table: string[][]) {
  return (
    '\uFEFF' +
    table
      .map((row) =>
        row
          .map((cell) => {
            const safe = /^[\s\p{Cc}]*[=+@-]/u.test(cell.normalize('NFKC')) ? "'" + cell : cell
            return '"' + safe.replaceAll('"', '""') + '"'
          })
          .join(','),
      )
      .join('\r\n') +
    '\r\n'
  )
}
const rowStatus = z.enum(['create', 'update', 'skip', 'error'])
const line = z.number().int().positive()
export const AttachmentTarget = z.enum([
  'quote_confirmation',
  'order_handover',
  'order_milestone',
  'custody_event',
  'claim_evidence',
  'bank_entry',
  'account_change',
  'compliance_task',
])
export type AttachmentTarget = z.infer<typeof AttachmentTarget>
export const AttachmentInput = z.strictObject({
  target_type: AttachmentTarget,
  target_id: id,
  note: z.string().trim().max(500).nullish(),
})
const attachment = z.object({
  attachment_id: id,
  target_type: AttachmentTarget,
  target_id: id,
  file_name: text,
  byte_size: z.int().positive(),
  mime: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  note: z.string().nullable(),
  created_by: z.string(),
  created_at: z.string(),
})
export const CatalogueInput = z.strictObject({
  title: z.string().trim().min(1).max(100).optional(),
  product_ids: z
    .array(id)
    .min(1)
    .max(30)
    .refine((ids) => new Set(ids).size === ids.length),
  include_unverified: z.literal(false).optional(),
  market: z
    .string()
    .trim()
    .regex(/^[a-zA-Z]{2}$/)
    .toLowerCase()
    .default('us'),
})
export const Responses = {
  attachment,
  attachments: z.array(attachment),
  attachmentPreview: attachment.extend({
    data_url: z.string().nullable(),
    download_path: z.string(),
  }),
  importPreview: z.object({
    preview_id: id,
    headers: z.array(z.string()),
    suggested_mapping: z.record(id, z.string()),
    fields: z.array(z.object({ key: id, label: text })),
    total_rows: z.number(),
    create_count: z.number(),
    update_count: z.number(),
    skip_count: z.number(),
    error_count: z.number(),
    rows: z.array(
      z.object({
        line,
        status: rowStatus,
        values: z.record(id, z.string()),
        normalized: ProductInput.nullable(),
        reasons: z.array(z.string()),
        missing: z.array(z.string()),
      }),
    ),
  }),
  importResult: z.object({
    created: z.number(),
    updated: z.number(),
    skipped: z.number(),
    errors: z.number(),
    rows: z.array(
      z.object({
        line,
        status: rowStatus,
        sku: z.string(),
        product_id: id.optional(),
        version_id: id.optional(),
      }),
    ),
  }),
  ledgerResult: z.object({
    created: z.number(),
    skipped: z.number(),
    duplicate_skipped: z.number(),
    errors: z.array(z.object({ line, code: z.string(), field: z.string().optional() })),
    rows: z.array(
      z.object({
        line,
        status: z.enum(['created', 'skipped', 'duplicate_skipped']),
        ref: z.string(),
        price_per_piece_cny: z.string().optional(),
      }),
    ),
  }),
  ...financeResponses,
  ...fulfillmentResponses,
  ...inquiryResponses,
  authStatus: z.object({ authenticated: z.boolean() }),
  ok: z.object({ ok: z.literal(true) }),
  me: Member.extend({ workspace_settings: Settings, auth_mode: z.enum(['session', 'demo']) }),
  users: z.array(Member),
  resetPassword: z.strictObject({
    temporary_password: z.string(),
    must_change_password: z.literal(true),
  }),
  aiUsage,
  settings: Settings,
  connections: z.array(Connection),
  connection: Connection,
  archived: z.object({ archived: z.boolean() }),
  connectorStatus: z.strictObject({
    mode: z.enum(['mock', 'live']),
    facebook_page: z.strictObject({ ready: z.boolean() }),
    x: z.strictObject({
      ready: z.boolean(),
      auth_mode: z.enum(['oauth1', 'oauth2']).nullable(),
    }),
    wordpress: z.strictObject({ ready: z.literal(false) }),
  }),
  preview: z.string(),
  health: z.object({ status: text, postgres: z.boolean(), redis: z.boolean() }),
  packs: page(IndustryPack),
  pack: IndustryPack,
  product: Product,
  productExtract: ProductExtractResult,
  products: page(Product),
  media: page(Media),
  asset: Media,
  visual: Media,
  aiStatus: AIStatus,
  drafts: z.object({ draft_version_id: id, contents: z.array(Content) }),
  content: Content,
  report: Report,
  approval: z.object({ approval_id: id }),
  attempt: Attempt,
  attempts: page(Attempt),
  audit: page(Audit),
}
export type Data<K extends keyof typeof Responses> = z.infer<(typeof Responses)[K]>
export const envelope = <T extends z.ZodType>(data: T) => z.object({ request_id: id, data })
export function templates() {
  return buildPacks()
}
import { buildPacks } from './packs'
