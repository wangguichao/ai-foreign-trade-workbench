import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  Code,
  ProductInput,
  catalogFields,
  fieldTypes,
  packId,
  type Facts,
  type Pack,
  type Data,
  type CatalogField,
} from '@ftw/contracts'
import {
  catalogIndex,
  currentProducts,
  hash,
  packs,
  requireThat,
  saveProduct,
  type Session,
} from '@ftw/persistence'
import { readSheet, type SheetFile } from './spreadsheet'

const columns: Record<string, string[]> = {
  sku: ['SKU', '货号', '产品编码', 'Item No', '产品编号', '商品编码'],
  name_zh: ['中文品名', '中文名', '品名', '产品名称', 'Chinese Name'],
  name_en: ['英文品名', '英文名', 'English Name', 'Product Name'],
  oe_no: ['OE号', 'OE', 'OEM', 'Part No', 'OEM号'],
  fitments: ['适配车型与年份', '适配车型', '车型', 'Fitment', '适配车型及年份'],
  aftermarket_statement: ['售后替换件声明', '售后声明', 'Aftermarket', '售后替换声明'],
  brand_review: ['品牌授权复核', '品牌授权复核依据', 'Brand Review'],
  material: ['材质', 'Material'],
  units_per_pack: ['装箱数', '件/箱', 'PCS/CTN', '装箱量'],
  moq: ['起订量', '最小起订量', 'MOQ (PCS)'],
  lead_days: ['交期(天)', '交期', 'Lead Time', 'Lead Time (days)'],
  shared_banned_terms: ['共用禁用词', '禁用词', 'Banned Terms'],
  specs: ['规格补充', '规格', 'Specifications'],
  finish: ['表面处理', 'Surface Finish'],
  tolerance_mm: ['尺寸公差(mm)', '上下偏差', '公差', 'Tolerance'],
  installation: ['安装说明', '安装', 'Installation Instructions'],
}
const samples: Record<Pack['pack_code'], Record<string, string>[]> = {
  auto: [
    {
      sku: 'AF-1001',
      name_zh: '机油滤芯',
      name_en: 'Oil filter',
      oe_no: '04152-YZZA1',
      fitments: 'Toyota Camry 2018-2024; Lexus ES350 2019-2023',
      aftermarket_statement: '售后替换件',
      brand_review: '示例复核单 A01',
      material: '滤纸',
      units_per_pack: '24',
      moq: '120',
      lead_days: '15',
      shared_banned_terms: '原装',
      specs: '纸盒独立包装',
    },
    {
      sku: 'AF-1002',
      name_zh: '空气滤芯',
      name_en: 'Air filter',
      oe_no: '001807',
      fitments: 'Demo B 2020-2023',
      aftermarket_statement: '售后替换件',
      material: '无纺布',
      units_per_pack: '12',
    },
  ],
  general: [
    {
      sku: 'FL-203',
      name_zh: '法兰',
      name_en: 'Flange',
      material: '不锈钢',
      units_per_pack: '20',
      moq: '100',
      lead_days: '7',
    },
  ],
  hardware_home: [
    {
      sku: 'HD-310',
      name_zh: '橱柜拉手',
      name_en: 'Cabinet handle',
      finish: '拉丝',
      tolerance_mm: '±0.1',
      installation: '按孔距固定螺丝',
      material: '不锈钢',
      units_per_pack: '30',
    },
  ],
}
function fields(pack: Pack) {
  const keys = ['sku', 'name_zh', 'name_en', ...catalogFields(pack).map((f) => f.key)]
  keys.splice(keys.indexOf('specs'), 0, 'shared_banned_terms')
  return keys.map((key) => ({ key, label: columns[key][0] }))
}
function formatFact(v: Facts[string]['value'] | undefined) {
  if (Array.isArray(v)) return v.map((f) => f.model + ' ' + f.from + '-' + f.to).join('; ')
  if (typeof v === 'object') return v.upper.replace(/^\+/, '') + '/' + v.lower
  return String(v ?? '')
}
export async function productTable(
  s: Session,
  code: Pack['pack_code'] | undefined,
  template: boolean,
) {
  const list = (await packs(s)).filter((p) => !code || p.pack_code === code)
  requireThat(list.length && (!template || code), 422, 'pack_not_found')
  const keys = [...new Set(list.flatMap((p) => fields(p).map((f) => f.key)))]
  if (!code) keys.unshift('pack_code')
  const table = [keys.map((k) => (k === 'pack_code' ? '行业模板' : columns[k][0]))]
  if (template && code)
    for (const sample of samples[code]) table.push(keys.map((k) => sample[k] ?? ''))
  else {
    const index = (await catalogIndex(s)).filter(
      (p) => !p.archived && (!code || p.pack_code === code),
    )
    for (const p of await currentProducts(
      s,
      index.map((p) => p.product_id),
    )) {
      if (p.archived || (code && p.pack_code !== code)) continue
      const values: Record<string, string> = {
        sku: p.sku,
        name_zh: p.name_zh,
        name_en: p.name_en,
        pack_code: p.pack_code,
        shared_banned_terms: p.shared_banned_terms.join('; '),
      }
      table.push(keys.map((k) => values[k] ?? formatFact(p.facts[k]?.value)))
    }
    await s.audit('product.export', code ?? null, 'ok', {
      evidence_ref: JSON.stringify({ rows: table.length - 1 }),
    })
  }
  return table
}
const normal = (v: string) =>
  v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_./()-]/g, '')
function mapHeaders(headers: string[], available: ReturnType<typeof fields>, mapping?: string) {
  const result: Record<string, string> = Object.create(null)
  for (const { key } of available) {
    const names = [key, ...columns[key]].map(normal)
    result[key] = headers.find((h) => names.includes(normal(h))) ?? ''
  }
  if (mapping) {
    let data: unknown
    try {
      data = JSON.parse(mapping)
    } catch {
      requireThat(false, 422, 'sheet_mapping')
    }
    for (const [a, b] of Object.entries(z.record(z.string(), z.string()).parse(data))) {
      const [key, header] = Object.hasOwn(result, a) ? [a, b] : [b, a]
      requireThat(
        Object.hasOwn(result, key) && (!header || headers.includes(header)),
        422,
        'sheet_mapping',
      )
      result[key] = header
    }
  }
  const assigned = Object.values(result).filter(Boolean)
  requireThat(new Set(assigned).size === assigned.length, 422, 'sheet_mapping')
  return result
}
export function hasCredential(cells: string[]) {
  return cells.some((v) =>
    /(?:\b(?:bearer\s+\S+|sk-[\w-]{12,}|(?:api[ _-]?key|(?:access[ _-]?|refresh[ _-]?)?token|secret|passw(?:or)?d|authorization)(?:\s*[:=]|\s|$))|密码|口令|密钥|私钥|-----BEGIN .*PRIVATE KEY)/i.test(
      v.normalize('NFKC'),
    ),
  )
}
const parts = (v: string) =>
  v
    .split(/[;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
function parseFact(field: CatalogField, raw: string) {
  let value: unknown = raw
  if (field.type === 'positive') value = /^\d+$/.test(raw) ? Number(raw) : NaN
  if (field.type === 'fitments')
    value = parts(raw).map((v) => {
      const m = /^(.{1,240}?)\s+(\d{4})\s*[-–—~至]\s*(\d{4})$/u.exec(v)
      return m && { model: m[1], from: Number(m[2]), to: Number(m[3]) }
    })
  if (field.type === 'tolerance') {
    const pair = /^(\+?\d+(?:\.\d+)?)\s*\/\s*(-\d+(?:\.\d+)?|0)$/.exec(raw)
    const both = /^(?:±|\+\/-)\s*(\d+(?:\.\d+)?)$/.exec(raw)
    value = pair
      ? { upper: pair[1], lower: pair[2] }
      : both
        ? { upper: '+' + both[1], lower: '-' + both[1] }
        : null
  }
  return fieldTypes[field.type].safeParse(value)
}
type Preview = Data<'importPreview'>
const options = z.object({
  pack_code: Code,
  duplicate_policy: z.enum(['skip', 'append_version']).default('skip'),
  mapping: z.string().optional(),
  preview_id: z.string().optional(),
  change_reason: z.string().trim().max(240).optional(),
})
export async function importProducts(s: Session, body: unknown, file: SheetFile, commit: boolean) {
  const { pack_code, duplicate_policy, mapping, preview_id, change_reason } = options.parse(body)
  const reason = change_reason || '批量表格导入'
  const { headers, rows } = readSheet(file)
  requireThat(
    !hasCredential([...headers, reason]) && !reason.includes('\0'),
    422,
    'sheet_sensitive',
  )
  const pack = (await packs(s)).find((p) => p.pack_code === pack_code)
  requireThat(pack, 422, 'pack_not_found')
  const available = fields(pack),
    schema = catalogFields(pack)
  const mapped = mapHeaders(headers, available, mapping)
  const prior = new Map((await catalogIndex(s)).map((p) => [p.sku, p]))
  const digest = createHash('sha256').update(file.buffer).digest('hex')
  const versions: (string | null)[] = []
  const seen = new Set<string>()
  const details: Preview['rows'] = rows.map(({ cells, line }) => {
    if (hasCredential(cells))
      return {
        line,
        status: 'error',
        normalized: null,
        values: {},
        missing: [],
        reasons: ['疑似包含敏感凭据，请删除后重试'],
      }
    const values: Record<string, string> = Object.fromEntries(
      available.map(({ key }) => [
        key,
        mapped[key] ? (cells[headers.indexOf(mapped[key])] ?? '') : '',
      ]),
    )
    const { sku, name_zh, name_en } = values,
      old = prior.get(sku)
    versions.push(old ? old.version_id + (old.archived ? ':archived' : '') : null)
    const reasons: string[] = [],
      missing: string[] = [],
      facts: Facts = {}
    for (const key of ['sku', 'name_zh', 'name_en'])
      if (!values[key]) reasons.push('缺少' + columns[key][0])
    if (sku && seen.has(sku)) reasons.push('文件内 SKU 重复')
    seen.add(sku)
    for (const f of schema) {
      const v = values[f.key]
      if (!v) {
        missing.push(columns[f.key][0])
        continue
      }
      const result = parseFact(f, v)
      if (!result.success) {
        reasons.push(
          columns[f.key][0] +
            {
              positive: '须为正整数',
              text: '限 240 字',
              fitments: '格式应为「车型 2018-2024」，多条用 ; 分隔',
              tolerance: '示例 ±0.1 或 +0.2/-0.1',
            }[f.type],
        )
        continue
      }
      facts[f.key] = {
        value: result.data,
        verification: 'unverified',
        allowed: false,
        source_ref: '表格 SHA256 ' + digest + ' · 第 ' + line + ' 行',
      }
    }
    const parsed = ProductInput.safeParse({
      pack_code,
      pack_version_id: packId(pack),
      sku,
      name_zh,
      name_en,
      change_reason: reason,
      facts,
      flags: {
        fitment: !!(facts.fitments || facts.oe_no),
        aftermarket: !!facts.aftermarket_statement,
        dimensions: !!(facts.finish || facts.tolerance_mm),
        installation: !!facts.installation,
      },
      shared_banned_terms: [
        ...new Set([...(old?.shared_banned_terms ?? []), ...parts(values.shared_banned_terms)]),
      ],
    })
    if (!parsed.success && !reasons.length) reasons.push('品名、SKU 或单个禁用词超过 240 字')
    if (old?.archived) reasons.push('已归档，请先恢复商品')
    if (reasons.length || !parsed.success)
      return {
        line,
        status: 'error',
        values,
        normalized: null,
        reasons,
        missing,
      }
    const status = !old ? 'create' : duplicate_policy === 'skip' ? 'skip' : 'update'
    if (old)
      reasons.push(
        status === 'skip' ? 'SKU 已存在' : '按表格追加版本，空白参数留缺，保留已有禁用词',
      )
    return { line, status, values, normalized: parsed.data, reasons, missing }
  })
  const stamp = hash({
    digest,
    mapped,
    pack_code,
    duplicate_policy,
    versions,
    scope: s.scope,
    user: s.userId,
  })
  const count = (key: Preview['rows'][number]['status']) =>
    details.filter((r) => r.status === key).length
  if (!commit)
    return {
      preview_id: stamp,
      headers,
      fields: available,
      suggested_mapping: mapped,
      rows: details,
      total_rows: details.length,
      create_count: count('create'),
      update_count: count('update'),
      skip_count: count('skip'),
      error_count: count('error'),
    } satisfies Preview
  requireThat(preview_id === stamp, 409, 'preview_changed')
  const results: Data<'importResult'>['rows'] = []
  for (const { line, normalized, status, values } of details) {
    const sku = values.sku ?? ''
    if (!normalized || status === 'skip') {
      results.push({ line, sku, status })
      continue
    }
    const old = prior.get(sku)
    const item = await saveProduct(s, normalized, old?.product_id, old?.version_id, true)
    results.push({
      line,
      sku,
      status,
      product_id: item.product_id,
      version_id: item.version_id,
    })
  }
  const stats = {
    created: count('create'),
    updated: count('update'),
    skipped: count('skip'),
    errors: count('error'),
  }
  await s.audit('product.batch_import', pack_code, 'ok', {
    evidence_ref: JSON.stringify({ ...stats, digest, duplicate_policy }),
  })
  return { ...stats, rows: results }
}
