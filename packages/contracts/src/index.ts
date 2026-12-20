import { z } from 'zod'
export const id = z.string().regex(/^[a-z0-9_-]{1,90}$/)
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
export function tracking(channel: Channel, campaign: string, product: string, version: string) {
  const t = Tracking.parse({
    utm_source: channel,
    utm_medium: mediums[channel],
    utm_campaign: campaign,
    product_id: product,
    content_version_id: version,
  })
  return 'https://example.invalid/p/?' + new URLSearchParams(t)
}
export function validateTracking(url: string) {
  try {
    const u = new URL(url)
    return (
      u.origin === 'https://example.invalid' &&
      !u.username &&
      !u.password &&
      !u.hash &&
      u.searchParams.size === 5 &&
      Tracking.safeParse(Object.fromEntries(u.searchParams)).success
    )
  } catch {
    return false
  }
}
export const Code = z.enum(['general', 'auto', 'hardware_home'])
const Fit = z
  .strictObject({ model: text, from: z.number().int().min(1886), to: z.number().int().max(2100) })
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
  style_note: z.string().trim().max(180).optional(),
})
export type VisualRequest = z.infer<typeof VisualRequest>
const engine = z.object({ ready: z.boolean(), host: z.string().nullable(), model: text.nullable() })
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
  ai_sensitive: '风格说明含敏感信息，请移除后再试',
}
export const Preflight = z.strictObject({ translation_verified: z.boolean() })
export const Approval = z.strictObject({
  report_id: id,
  payload_hash: id,
  action: z.enum(['publish', 'export']),
  account_id: id,
})
export const Scenario = z.enum(['ok', 'unauthorized', 'timeout_then_reconcile'])
export type Scenario = z.infer<typeof Scenario>
export const Publish = z.strictObject({
  content_version_id: id,
  connector_account_id: id,
  action: z.literal('publish'),
  approval_id: id,
  scenario: Scenario,
})
export const PublishRequest = Publish.extend({ expected_mode: z.enum(['mock', 'live']).optional() })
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
  tracking_url: z.string().refine(validateTracking),
}
export const Payload = z.discriminatedUnion('channel', [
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
    link: z.string(),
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
export type Payload = z.infer<typeof Payload>
export const Product = ProductInput.extend({
  product_id: id,
  version_id: id,
  version_no: z.number(),
  partitions: z.record(id, z.record(id, Fact)),
  tasks: z.array(z.object({ field_key: id, owner_id: text, due_at: z.string() })),
}).strip()
export type Product = z.infer<typeof Product>
export const Media = z.object({
  kind: z.enum(['original', 'derived']),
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
  payload: Payload,
  payload_hash: id,
  tracking_url: z.string(),
  evidence_map: z.array(Evidence),
  visual: z.object({ label: text, layout: text, assets: strings }),
  approval_id: id.nullable(),
  report: Report.nullable(),
})
export type Content = z.infer<typeof Content>
export const Attempt = z.object({
  attempt_id: id,
  content_version_id: id,
  status: z.enum(['pending_receipt', 'succeeded', 'failed', 'draft_fallback']),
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
export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().nullable() })
export const Responses = {
  connectorStatus: z.strictObject({
    mode: z.enum(['mock', 'live']),
    facebook_page: z.strictObject({ ready: z.boolean() }),
    x: z.strictObject({ ready: z.boolean(), auth_mode: z.enum(['oauth1', 'oauth2']).nullable() }),
    wordpress: z.strictObject({ ready: z.literal(false) }),
  }),
  preview: z.string(),
  health: z.object({ status: text, postgres: z.boolean(), redis: z.boolean() }),
  packs: page(IndustryPack),
  pack: IndustryPack,
  product: Product,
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
