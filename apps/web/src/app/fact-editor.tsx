import {
  catalogFields,
  fieldTypes,
  type Facts,
  type Pack,
  type CatalogField as Field,
} from '@ftw/contracts'
import { Icon } from './icons'
type Fitment = { model: string; from: string; to: string }
export type Entry = {
  text: string
  rows: Fitment[]
  upper: string
  lower: string
  source: string
  verified: boolean
  allowed: boolean
}
const blank = { model: '', from: '', to: '' }
export function initialEntry(fact: Facts[string] | undefined, current: boolean): Entry {
  const value = fact?.value
  const tolerance = typeof value === 'object' && !Array.isArray(value) ? value : null
  return {
    text: typeof value === 'string' || typeof value === 'number' ? String(value) : '',
    rows: Array.isArray(value)
      ? value.map((row) => ({ model: row.model, from: String(row.from), to: String(row.to) }))
      : [blank],
    upper: tolerance?.upper ?? '',
    lower: tolerance?.lower ?? '',
    source: fact?.source_ref ?? '',
    verified: current && fact?.verification === 'verified',
    allowed: fact?.allowed ?? false,
  }
}
export function hasModel(entry: Entry) {
  return entry.rows.some((row) => row.model.trim() || row.from || row.to)
}
function readValue(field: Field, entry: Entry) {
  if (field.type === 'fitments') {
    const rows = entry.rows.filter((row) => row.model.trim() || row.from || row.to)
    if (!rows.length) return
    return rows.map((row) => ({
      model: row.model.trim(),
      from: Number(row.from),
      to: Number(row.to),
    }))
  }
  if (field.type === 'tolerance')
    return entry.upper.trim() || entry.lower.trim()
      ? { upper: entry.upper.trim(), lower: entry.lower.trim() }
      : undefined
  if (entry.text.trim()) return field.type === 'positive' ? Number(entry.text) : entry.text.trim()
}
const hints = {
  text: '请填写 240 字以内的文字',
  positive: '请输入正整数',
  fitments: '请补全车型和起止年份，范围为 1886 至 2100，结束年不能早于起始年',
  tolerance: '请同时填写非负上偏差与非正下偏差，例如 +0.1 和 -0.1',
}
export function collectFacts(pack: Pack, entries: Record<string, Entry>): Facts | string {
  const facts: Facts = {}
  for (const field of catalogFields(pack)) {
    const entry = entries[field.key]
    const value = readValue(field, entry)
    if (value === undefined) continue
    const parsed = fieldTypes[field.type].safeParse(value)
    if (!parsed.success) return field.label + ' · ' + hints[field.type]
    if (!entry.source.trim()) return field.label + ' · 请在「依据与权限设置」填写证据来源文件'
    facts[field.key] = {
      value: parsed.data,
      source_ref: entry.source.trim(),
      verification: entry.verified ? 'verified' : 'unverified',
      allowed: field.ai_policy !== 'deny' && entry.allowed,
    }
  }
  return facts
}

export function FactEditor({
  field,
  entry,
  required,
  change,
}: {
  field: Field
  entry: Entry
  required: boolean
  change: (value: Entry) => void
}) {
  function edit(update: Partial<Entry>) {
    change({ ...entry, verified: false, ...update })
  }
  const { rows } = entry
  const allowed = entry.allowed && field.ai_policy !== 'deny'
  const filled = readValue(field, entry) !== undefined
  return (
    <div className="fact stack">
      <div className="bar">
        <h3>
          {field.label} {required && <span className="required">发布必填</span>}
        </h3>
        <div className="row">
          <span className={'badge ' + (entry.verified ? 'ok' : 'warn')}>
            {entry.verified ? '已核实' : '待核验'}
          </span>
          <small>{allowed ? '允许 AI 引用' : '仅内部留档'}</small>
        </div>
      </div>
      {field.type === 'fitments' ? (
        <>
          {rows.map((row, index) => (
            <div className="fitment" key={index}>
              {(['model', 'from', 'to'] as const).map((key) => (
                <label key={key}>
                  {{ model: '车型名称', from: '起始年', to: '结束年' }[key]}
                  <input
                    value={row[key]}
                    maxLength={key === 'model' ? 240 : 4}
                    inputMode={key === 'model' ? 'text' : 'numeric'}
                    placeholder={key === 'model' ? '按适配表填写' : '年份'}
                    onChange={(event) => {
                      const value = event.target.value
                      if (key === 'model' || /^\d*$/.test(value))
                        edit({
                          rows: rows.map((item, position) =>
                            position === index ? { ...item, [key]: value } : item,
                          ),
                        })
                    }}
                  />
                </label>
              ))}
              <button
                type="button"
                aria-label={'删除第 ' + (index + 1) + ' 行'}
                onClick={() => edit({ rows: rows.filter((_, position) => position !== index) })}
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="link"
            disabled={rows.length >= 30}
            onClick={() => change({ ...entry, rows: [...rows, blank] })}
          >
            <Icon name="plus" />
            添加适配车型
          </button>
        </>
      ) : field.type === 'tolerance' ? (
        <div className="pair">
          {(['upper', 'lower'] as const).map((key) => (
            <label key={key}>
              {key === 'upper' ? '上偏差' : '下偏差'}（mm）
              <input
                value={entry[key]}
                placeholder={key === 'upper' ? '+0.1' : '-0.1'}
                onChange={(event) => edit({ [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
      ) : (
        <label>
          {field.unit && <small>单位 · {field.unit}</small>}
          <input
            aria-label={field.label}
            type={field.type === 'positive' ? 'number' : 'text'}
            min={1}
            step={1}
            maxLength={240}
            value={entry.text}
            placeholder={field.type === 'positive' ? '请输入正整数' : '待补 · 严禁 AI 编造'}
            onChange={(event) => edit({ text: event.target.value })}
          />
        </label>
      )}
      <details className="settings">
        <summary>依据与权限设置 · {field.owner_role}</summary>
        <label>
          证据来源文件
          <input
            value={entry.source}
            maxLength={240}
            placeholder="文件名与版本"
            onChange={(event) => edit({ source: event.target.value })}
          />
        </label>
        <div className="row">
          <label>
            <input
              type="checkbox"
              checked={entry.verified}
              disabled={!filled || !entry.source.trim()}
              onChange={(event) => edit({ verified: event.target.checked })}
            />
            已核实
          </label>
          {field.ai_policy !== 'deny' && (
            <label>
              <input
                type="checkbox"
                checked={allowed}
                onChange={(event) => change({ ...entry, allowed: event.target.checked })}
              />
              允许 AI 引用
            </label>
          )}
          <small>仅已核实且允许引用的参数可用于生成。</small>
        </div>
      </details>
    </div>
  )
}
