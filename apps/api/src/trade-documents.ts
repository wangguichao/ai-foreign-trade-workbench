import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { packId, type CatalogueInput, type Data, type Facts, type Settings } from '@ftw/contracts'
import {
  assets,
  currentProducts,
  formalQuote,
  packs,
  requireThat,
  settings,
  type Asset,
  type Session,
} from '@ftw/persistence'
import type { Storage } from './storage'
import { TradePdf, type Photo } from './pdf'

const date = (v: string | Date) => new Date(v).toISOString().slice(0, 10)
const brand = (shop: Settings) => shop.brand_name || shop.store_name
function contact(pdf: TradePdf, shop: Settings) {
  pdf.subtitle(
    [shop.brand_name, shop.store_name, shop.social_handle, shop.landing_url]
      .filter(Boolean)
      .join('   /   '),
  )
}
async function parties(s: Session, version: string, lead: string) {
  return s.one<{ buyer: string | null; name_en: string }>(
    `SELECT p.name AS buyer,v.name_en FROM leads l JOIN parties p ON @s.p AND p.party_id=l.contracting_party
     JOIN product_versions v ON @e.v AND v.version_id=? WHERE @s.l AND l.lead_id=?`,
    version,
    lead,
  )
}
type Goods = Pick<Data<'document'>['payload'], 'sku' | 'qty' | 'unit_price_usd' | 'total_usd'>
function amount(value: string | null) {
  if (!value) return ''
  const [whole, fraction = ''] = value.split('.')
  return whole + '.' + fraction.padEnd(2, '0')
}
function items(pdf: TradePdf, p: Goods, name: string, priced: boolean) {
  pdf.section('01    /    GOODS')
  const widths = priced ? [95, 137, 68, 100, 115] : [135, 270, 110]
  const cells = (values: string[]) =>
    widths.map((width, i) => ({ value: values[i], width, right: i > 1 }))
  pdf.row(cells(['SKU', 'Product', 'Qty (pcs)', 'Unit price (USD)', 'Amount (USD)']), 'header')
  if (priced) requireThat(p.unit_price_usd && p.total_usd, 409, 'handover_incomplete')
  pdf.row(cells([p.sku, name, p.qty, amount(p.unit_price_usd), amount(p.total_usd)]))
  if (priced)
    pdf.row(
      [
        { value: 'Total', width: 300 },
        { value: 'USD ' + amount(p.total_usd), width: 215, right: true },
      ],
      'total',
    )
}

export async function quotationPdf(s: Session, quote: string, version: string) {
  const q = await formalQuote(s, quote, version)
  const shop = await settings(s),
    details = await parties(s, q.product_version_id, q.lead_id)
  const pdf = new TradePdf(brand(shop), 'QUOTATION    /    V' + q.version_no)
  pdf.page()
  pdf.title('Commercial Quotation   /   商业报价单')
  contact(pdf, shop)
  pdf.subtitle(`Quote # ${quote}   /   V${q.version_no}   /   ${date(q.created_at)}`)
  pdf.field('Buyer / 买方', details.buyer || q.lead_id)
  items(pdf, q, details.name_en + ' / ' + q.product_name, true)
  const specs = await s.rows<{ field_key: string; value: string }>(
    `SELECT field_key,value FROM product_facts WHERE @e AND product_version_id=?
      AND field_key IN ('specs','material','oe_no','finish') AND verification='verified' AND allowed ORDER BY field_key`,
    q.product_version_id,
  )
  for (const spec of specs) pdf.field(labels[spec.field_key], spec.value)
  pdf.section('02    /    TERMS & VALIDITY    交易条款')
  pdf.field('Incoterms / 交货条件', q.incoterms)
  pdf.field(
    'Packaging / 包装',
    q.packing_terms ? q.packing_terms.en + ' / ' + q.packing_terms.zh : 'To be confirmed / 待确认',
  )
  pdf.field('Payment / 付款条件', q.payment_terms)
  pdf.field('Lead time / 交期', q.lead_days + ' days / ' + q.lead_days + ' 天')
  pdf.field('Valid through / 有效至', q.valid_to)
  pdf.signatures('Seller signature / 卖方签章', 'Customer acceptance & date / 客户确认及日期')
  return pdf.finish()
}
const titles = {
  PI: 'Proforma Invoice',
  CI: 'Commercial Invoice',
  PL: 'Packing List',
  PRODUCTION_HANDOVER: 'Production Handover Sheet  /  生产交接单',
}
export async function documentPdf(s: Session, order: string, version: string) {
  const d = await s.one<Data<'document'> & { handover_status: string }>(
    `SELECT d.*,o.handover_status FROM document_versions d JOIN orders o ON @s.o AND o.order_id=d.order_id
     WHERE @s.d AND d.order_id=? AND d.version_id=?`,
    order,
    version,
  )
  const p = d.payload,
    type = d.doc_type,
    production = type === 'PRODUCTION_HANDOVER'
  const priced = type === 'PI' || type === 'CI'
  const details = await parties(s, p.product_version_id, p.lead_id)
  const shop = await settings(s)
  const code = production ? 'HANDOVER' : type
  const pdf = new TradePdf(brand(shop), `${code}    /    V${d.version_no}`)
  pdf.page()
  pdf.title(titles[type])
  contact(pdf, shop)
  pdf.subtitle(`${code} # ${d.version_id}   /   V${d.version_no}   /   ${date(d.created_at)}`)
  pdf.field('Order', p.order_no)
  if (!production) pdf.field('Buyer', details.buyer || p.lead_id)
  pdf.field('Confirmed quotation', p.quote_id + '   /   V' + p.quote_version_no)
  pdf.field('Customer confirmation', p.confirmation_ref)
  items(pdf, p, production ? details.name_en + ' / ' + p.product_name : details.name_en, priced)
  pdf.section(priced ? '02    /    TRADE TERMS' : '02    /    PACKING & INSPECTION')
  pdf.field('Incoterms', p.incoterms)
  pdf.field(
    'Packing',
    p.packing_terms
      ? p.packing_terms.en + (production ? ' / ' + p.packing_terms.zh : '')
      : 'To be confirmed',
  )
  if (priced) {
    pdf.field('Payment terms', p.payment_terms)
    pdf.field('Lead time', p.lead_days + ' days')
  } else {
    pdf.field('Approved sample', p.sample_ref)
    pdf.field('Artwork', p.artwork_ref)
    pdf.field('Inspection', p.inspection_method)
  }
  if (production) {
    pdf.section('03    /    CURRENT MILESTONES & RELEASE    当前交付进度')
    pdf.field('Release status / 放行状态', d.handover_status.replaceAll('_', ' '))
    const rows = await s.rows<Data<'milestone'>>(
      'SELECT milestone_type,due_date::text,status FROM order_milestones WHERE @s AND order_id=? ORDER BY due_date,milestone_id',
      order,
    )
    if (!rows.length) pdf.subtitle('No milestones recorded.')
    for (const m of rows) pdf.field(m.milestone_type, m.due_date + '   /   ' + m.status)
  }
  pdf.signatures(
    production ? 'Production lead / 生产负责人' : 'Authorized signature & stamp',
    production ? 'Inspection / 验货签收' : 'Acknowledgement & date',
  )
  return pdf.finish()
}

// Explicit external field allowlist. Never export evidence references, brand review
// notes, other industry partitions, source text or supplier terms.
const labels: Record<string, string> = {
  material: 'Material',
  units_per_pack: 'Units per carton (pcs)',
  moq: 'Minimum order (pcs)',
  lead_days: 'Lead time (days)',
  specs: 'Specifications',
  oe_no: 'OE number',
  fitments: 'Fitment',
  aftermarket_statement: 'Replacement statement',
  finish: 'Finish',
  tolerance_mm: 'Tolerance (mm)',
  installation: 'Installation',
}
function valueOf(v: Facts[string]['value'], glossary: Record<string, string>) {
  if (Array.isArray(v)) return v.map((f) => `${f.model} (${f.from}-${f.to})`).join(' / ')
  if (typeof v === 'object') return v.lower + ' / ' + v.upper
  // Only translate exact industry terms. Preserve surrounding model identifiers verbatim.
  return String(v).replace(/\p{Script=Han}+/gu, (term) =>
    Object.hasOwn(glossary, term) ? glossary[term] : term,
  )
}
function eligible(media: Asset[], market: string) {
  const byId = new Map(media.map((a) => [a.version_id, a]))
  const available = new Map<string, boolean>()
  function permitted(a: Asset): boolean {
    if (available.has(a.version_id)) return available.get(a.version_id)!
    available.set(a.version_id, false)
    if (
      a.archived ||
      a.rights_status !== 'approved' ||
      !a.channels.includes('catalogue') ||
      !a.regions.some((r) => r.toLowerCase() === market)
    )
      return false
    for (const id of a.parents) {
      const parent = byId.get(id)
      if (!parent || !permitted(parent)) return false
    }
    available.set(a.version_id, true)
    return true
  }
  return media.filter(permitted)
}
async function photo(
  store: Storage,
  media: Asset[],
  product: string,
): Promise<(Photo & { version: string }) | undefined> {
  for (const a of media) {
    if (!a.product_ids.includes(product)) continue
    try {
      const bytes = await store.read(a.object_ref)
      if (createHash('sha256').update(bytes).digest('hex') !== a.sha256) continue
      const { data, info } = await sharp(bytes, { limitInputPixels: 32000000, failOn: 'warning' })
        .rotate()
        .resize({ width: 1200, height: 1000, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .toColourspace('srgb')
        .jpeg({ quality: 88 })
        .toBuffer({ resolveWithObject: true })
      return { version: a.version_id, bytes: data, width: info.width, height: info.height }
    } catch {
      // Unavailable original: try the next authorized version, then a neutral placeholder.
      continue
    }
  }
}
type Catalogue = ReturnType<typeof CatalogueInput.parse>
async function catalogueProducts(s: Session, input: Catalogue) {
  const products = await currentProducts(s, input.product_ids)
  requireThat(products.length === input.product_ids.length, 403, 'scope_denied')
  requireThat(
    products.every((p) => !p.archived),
    409,
    'stale_product',
  )
  return products
}
export async function prepareCatalogue(reader: Session, store: Storage, input: Catalogue) {
  const products = await catalogueProducts(reader, input)
  const media = eligible(await assets(reader), input.market)
  // No database lock or connection while fetching and re-encoding up to 30 private images.
  return async () => {
    const photos: Awaited<ReturnType<typeof photo>>[] = []
    for (const p of products) photos.push(await photo(store, media, p.product_id))
    return async (s: Session) => {
      const current = await catalogueProducts(s, input)
      requireThat(
        current.every((p, i) => p.version_id === products[i].version_id),
        409,
        'stale_product',
      )
      const shop = await settings(s),
        definitions = await packs(s)
      const allowed = eligible(await assets(s), input.market)
      const pictures = photos.map((picture, i) =>
        picture &&
        allowed.some(
          (a) => a.version_id === picture.version && a.product_ids.includes(products[i].product_id),
        )
          ? picture
          : undefined,
      )
      return cataloguePdf(input, shop, products, definitions, pictures)
    }
  }
}
function cataloguePdf(
  input: Catalogue,
  shop: Settings,
  products: Data<'product'>[],
  definitions: Awaited<ReturnType<typeof packs>>,
  pictures: (Photo | undefined)[],
) {
  const today = date(new Date())
  const pdf = new TradePdf(brand(shop), 'PRODUCT CATALOGUE    /    ' + today)
  pdf.page()
  pdf.subtitle(
    input.market.toUpperCase() + '    /    ' + products.length + ' PRODUCTS    /    ' + today,
  )
  pdf.title(input.title || 'Product Catalogue')
  contact(pdf, shop)
  pdf.image(pictures.find(Boolean), 360)
  pdf.section('ENQUIRIES')
  pdf.paragraph(shop.cta_text, 16, true)
  if (shop.landing_url) pdf.subtitle(shop.landing_url)
  for (const [i, p] of products.entries()) {
    pdf.page()
    pdf.subtitle(`${String(i + 1).padStart(2, '0')}    /    SKU  ${p.sku}    /    V${p.version_no}`)
    pdf.title(p.name_en)
    pdf.image(pictures[i], 268)
    pdf.section('PRODUCT SPECIFICATIONS')
    const glossary = definitions.find((pack) => packId(pack) === p.pack_version_id)?.glossary ?? {}
    let printed = false
    for (const [key, label] of Object.entries(labels)) {
      const f = p.facts[key]
      if (f?.verification !== 'verified' || f.allowed !== true) continue
      pdf.field(label, valueOf(f.value, glossary))
      printed = true
    }
    if (!printed) pdf.subtitle('Contact us for specification details.')
  }
  pdf.page()
  pdf.title('Product version index')
  pdf.subtitle(`Catalogue edition   /   ${today}   /   ${input.market.toUpperCase()}`)
  for (const p of products)
    pdf.field(p.sku, `V${p.version_no}   /   ${p.version_id}`, products.length > 20)
  pdf.section('CONTACT')
  contact(pdf, shop)
  return pdf.finish()
}
