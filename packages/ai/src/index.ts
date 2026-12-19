import { Payload, tracking, type Channel, type Pack, type Facts } from '@ftw/contracts'
export function settings(env = process.env) {
  const endpoint = env.OPENAI_BASE_URL || 'https://api.openai.com/v1'
  return {
    endpoint: endpoint === 'https://api.openai.com/v1' ? endpoint : null,
    model: env.OPENAI_TEXT_MODEL || null,
    image: env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst',
    fast: env.OPENAI_IMAGE_FAST_MODEL || 'gpt-image-2.5-flare',
    requested: env.AI_PROVIDER_MODE || 'mock',
    hasCredential: Boolean(env.OPENAI_API_KEY),
    mode: 'mock' as const,
  }
}
const sensitive =
  /(?:sk-|bearer\s|password|secret|token|api[_ -]?key|cost|成本|密钥|@|https?:|[<>]|\b\d{11}\b)/i
function readable(value: Facts[string]['value']) {
  if (Array.isArray(value))
    return value.map(({ model, from, to }) => model + ' (' + from + '-' + to + ')').join(', ')
  if (typeof value === 'object') return value.upper + ' / ' + value.lower + ' mm'
  return String(value)
}
const labels: Record<string, string> = {
  material: 'Material',
  units_per_pack: 'Units per carton',
  oe_no: 'OE number',
  fitments: 'Fitment',
  aftermarket_statement: 'Aftermarket application',
  finish: 'Surface finish',
  tolerance_mm: 'Tolerance',
  installation: 'Installation',
}
export function sanitize(facts: Facts, pack: Pack) {
  return pack.schema.flatMap((field) => {
    const fact = facts[field.key]
    if (!fact || fact.verification !== 'verified' || !fact.allowed || field.ai_policy === 'deny')
      return []
    const original = readable(fact.value)
    if (sensitive.test(original)) return []
    let translation = original
    if (field.ai_policy === 'translate')
      for (const [from, to] of Object.entries(pack.glossary))
        translation = translation.replaceAll(from, to)
    return [{ key: field.key, original, translation }]
  })
}
export type Context = ReturnType<typeof sanitize>
export function generate(
  context: Context,
  channel: Channel,
  product: string,
  version: string,
  images: string[],
  campaign: string,
) {
  const url = tracking(channel, campaign, product, version)
  const specs = Object.fromEntries(context.map((v) => [v.key, v.translation]))
  const heading = specs.oe_no
    ? 'Product details · OE ' + specs.oe_no
    : 'Product details' +
      (specs.material || specs.finish ? ' · ' + (specs.material || specs.finish) : '')
  const title = heading.length <= 240 ? heading : 'Product details'
  const lines = context.map(
    ({ key, translation }) => (labels[key] || 'Specification') + ': ' + translation,
  )
  const body = [title, ...lines, url].join('\n')
  const common = {
    channel,
    locale: 'en',
    images,
    alt_text: images.map(() => title),
    references: context.map((v) => v.key),
    tracking_url: url,
  }
  function fields() {
    switch (channel) {
      case 'wordpress':
        return {
          title,
          slug: 'demo-' + version,
          spec_table: specs,
          body_html: '<p>' + lines.join('<br>') + '</p>',
          seo_title: title,
          meta_description: lines.join(' '),
          featured_image: images[0],
          gallery: images.slice(1),
          cta: url,
        }
      case 'x':
        return {
          text: body,
          hashtags: [],
          weighted_length: Array.from(body.slice(0, -url.length)).reduce(
            (s, c) => s + (c.charCodeAt(0) > 255 ? 2 : 1),
            23,
          ),
        }
      case 'facebook_page':
        return { message: body, link: url, photo: images[0], caption: title }
      case 'catalogue':
        return { cover: title, sections: lines, spec_table: specs, contact_cta: url }
      case 'email':
        return { subject: title, salutation: null, body, signature: null, cta: url }
      default:
        return { intro: title, body, rules_note: '人工核对群规后发布', manifest: images }
    }
  }
  return {
    payload: Payload.parse({ ...common, ...fields() }),
    visual: {
      label: '模拟生成 · 排版草稿',
      layout: channel === 'x' ? '16:9 居中留白' : '1:1 原图等比适配',
      assets: images,
    },
  }
}
export function checkCopy(pack: Pack, shared: string[], payload: Payload, aftermarket: boolean) {
  const copy = JSON.stringify(payload)
  const issues: string[] = []
  if ([...shared, ...pack.banned_terms].some((v) => copy.toLowerCase().includes(v.toLowerCase())))
    issues.push('banned_term')
  if (pack.pack_code === 'auto' && aftermarket && !/\b(Compatible|Replacement)\b/i.test(copy))
    issues.push('aftermarket_statement')
  if (
    (payload.channel === 'x' && (payload.weighted_length > 280 || payload.images.length > 4)) ||
    (payload.channel === 'facebook_page' && payload.images.length > 1)
  )
    issues.push('format_limit')
  if (/100%|绝对保证|guaranteed|certified|认证通过/i.test(copy)) issues.push('unsupported_claim')
  return issues
}
