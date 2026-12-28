import { useRef, useState } from 'react'
import { csvText, type Data } from '@ftw/contracts'
import { saveFile } from './api'
import { Icon } from './icons'
import { industries } from './labels'
import { PhotoBatch } from './photo-batch'
import { Format, sheetError } from './sheet-tools'
import type { Workspace } from './use-workspace'

type Props = { w: Workspace; industry: string; clear: () => void }
export function ProductBatch({
  w,
  industry,
  clear,
  catalogue,
}: Props & { catalogue: React.ReactNode }) {
  const [open, show] = useState(false),
    [photos, toggle] = useState(!w.access.editor)
  const [format, choose] = useState('xlsx')
  return (
    <section className="panel stack batch">
      <div className="bar">
        <div className="row">
          {w.access.upload && (
            <button
              disabled={w.busy}
              className="primary"
              aria-expanded={open}
              onClick={() => show(!open)}
            >
              <Icon name="upload" />
              批量导入 / 配图
            </button>
          )}
          {catalogue}
          <small>商品档案 · {w.products.length} 个在用 SKU</small>
        </div>
        <div className="row">
          <small>{industries[industry as keyof typeof industries] ?? '全部行业'}</small>
          <Format value={format} change={choose} />
          <button
            disabled={w.busy}
            onClick={() =>
              w.sheet(
                'products/export?format=' + format + (industry ? '&pack_code=' + industry : ''),
                '商品库.' + format,
              )
            }
          >
            <Icon name="sheet" />
            导出表格
          </button>
        </div>
      </div>
      {open && (
        <>
          <div className="batch-tabs" role="group" aria-label="批量操作">
            <button
              disabled={w.busy || !w.access.editor}
              aria-pressed={!photos}
              onClick={() => toggle(false)}
            >
              <Icon name="sheet" />
              Excel / CSV 批量导品
            </button>
            <button disabled={w.busy} aria-pressed={photos} onClick={() => toggle(true)}>
              <Icon name="image" />
              批量按文件名配图
            </button>
          </div>
          {photos ? <PhotoBatch w={w} /> : <Products w={w} industry={industry} clear={clear} />}
        </>
      )}
    </section>
  )
}
const states = {
  create: '新建',
  update: '追加版本',
  skip: '跳过',
  error: '错误',
}
function Products({ w, industry, clear }: Props) {
  const [code, choose] = useState(industry || 'auto'),
    [format, setFormat] = useState('xlsx')
  const input = useRef<HTMLInputElement>(null)
  const [file, pick] = useState<File>()
  const [policy, duplicate] = useState('skip'),
    [reason, change] = useState('批量表格导入')
  const [mapping, map] = useState<Record<string, string>>({})
  const [preview, set] = useState<Data<'importPreview'>>(),
    [result, finish] = useState<Data<'importResult'>>()
  const [dirty, adjust] = useState(false),
    [errorsOnly, filter] = useState(false)
  function form(f: File, mode: string, columns: Record<string, string>) {
    const body = new FormData()
    body.set('file', f)
    body.set('pack_code', code)
    body.set('mapping', JSON.stringify(columns))
    body.set('duplicate_policy', mode)
    return body
  }
  function inspect(f?: File, mode = policy, columns = mapping) {
    if (!f) return
    const error = sheetError(f)
    if (error) return w.caution(error)
    pick(f)
    adjust(true)
    finish(undefined)
    filter(false)
    void w.run(async () => {
      const next = await w.api('products/import/preview', 'importPreview', form(f, mode, columns))
      set(next)
      map(next.suggested_mapping)
      adjust(false)
    })
  }
  function commit() {
    if (!file || !preview || dirty || result) return
    const body = form(file, policy, mapping)
    body.set('preview_id', preview.preview_id)
    body.set('change_reason', reason)
    void w.run(async () => {
      const data = await w.api('products/import/commit', 'importResult', body)
      finish(data)
      clear()
      await w.refreshCatalog(data.rows.find((r) => r.product_id)?.product_id)
    })
  }
  function exportErrors() {
    if (!preview) return
    const table = [
      ['原表行号', '原因', ...preview.fields.map((f) => f.label)],
      ...preview.rows
        .filter((r) => r.status === 'error')
        .map((r) => [
          String(r.line),
          r.reasons.join('、'),
          ...preview.fields.map((f) => r.values[f.key] ?? ''),
        ]),
    ]
    saveFile(new Blob([csvText(table)], { type: 'text/csv;charset=utf-8' }), '商品导入错误行.csv')
  }
  const count = preview ? preview.create_count + preview.update_count : 0
  return (
    <div className="stack">
      <div className="step-block">
        <h3>
          <span>1</span>选行业，下载模板或上传现有表格
        </h3>
        <div className="row sheet-pick">
          <select
            aria-label="导入行业"
            disabled={w.busy}
            value={code}
            onChange={(e) => {
              choose(e.target.value)
              pick(undefined)
              set(undefined)
              finish(undefined)
              map({})
            }}
          >
            {w.packs.map((p) => (
              <option key={p.pack_code} value={p.pack_code}>
                {p.label}
              </option>
            ))}
          </select>
          <Format value={format} change={setFormat} />
          <button
            disabled={w.busy}
            onClick={() =>
              w.sheet(
                'products/import/template?pack_code=' + code + '&format=' + format,
                industries[code as keyof typeof industries] + '模板.' + format,
              )
            }
          >
            下载模板
          </button>
          <button className="primary" disabled={w.busy} onClick={() => input.current?.click()}>
            <Icon name="upload" />
            上传表格
          </button>
          <input
            type="file"
            hidden
            ref={input}
            accept=".xlsx,.csv"
            aria-label="商品表格"
            onChange={(e) => {
              const chosen = e.target.files?.[0]
              e.target.value = ''
              if (chosen) {
                set(undefined)
                finish(undefined)
                pick(undefined)
                map({})
                inspect(chosen, policy, {})
              }
            }}
          />
          {file && <b>{file.name}</b>}
        </div>
        <small>
          仅限授权脱敏数据，首张工作表最多 500 行、5 MiB。请移除示例行，SKU 和 OE
          号用文本格式，多个车型用分号分隔。
        </small>
      </div>
      <div className="step-block">
        <div className="bar">
          <h3>
            <span>2</span>检查列名映射与逐行预检
          </h3>
          <label className="row">
            已有 SKU
            <select
              value={policy}
              disabled={w.busy || !!result}
              onChange={(e) => {
                duplicate(e.target.value)
                inspect(file, e.target.value)
              }}
            >
              <option value="skip">跳过已有商品</option>
              <option value="append_version">追加新版本</option>
            </select>
          </label>
        </div>
        {preview && !result ? (
          <>
            <details className="mapping" open={dirty || undefined}>
              <summary>
                列名映射 · 已识别 {Object.values(mapping).filter(Boolean).length} /{' '}
                {preview.fields.length} 项，点击调整
              </summary>
              <div className="map-grid">
                {preview.fields.map(({ key, label }) => (
                  <label key={key}>
                    {label}
                    <select
                      value={mapping[key]}
                      disabled={w.busy}
                      onChange={(e) => {
                        map({ ...mapping, [key]: e.target.value })
                        adjust(true)
                      }}
                    >
                      <option value="">不导入</option>
                      {preview.headers.filter(Boolean).map((h) => (
                        <option key={h}>{h}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <button disabled={w.busy} onClick={() => inspect(file)}>
                重新预检
              </button>
            </details>
            {dirty ? (
              <p className="note warn">请重新预检后确认映射。</p>
            ) : (
              <>
                <div className="bar sheet-stats">
                  <div className="row">
                    <b>共 {preview.total_rows} 行</b>
                    <span>新建 {preview.create_count}</span>
                    <span>追加 {preview.update_count}</span>
                    <span>跳过 {preview.skip_count}</span>
                    <span>错误 {preview.error_count}</span>
                  </div>
                  {!!preview.error_count && (
                    <div className="row">
                      <label>
                        <input
                          type="checkbox"
                          checked={errorsOnly}
                          onChange={(e) => filter(e.target.checked)}
                        />
                        只看错误
                      </label>
                      <button onClick={exportErrors}>导出错误行</button>
                    </div>
                  )}
                </div>
                <div className="sheet-rows" tabIndex={0} aria-label="逐行预检">
                  {preview.rows
                    .filter((r) => !errorsOnly || r.status === 'error')
                    .map((r) => (
                      <div className="preview-row" key={r.line}>
                        <div className="row">
                          <small>第 {r.line} 行</small>
                          <span className={'badge ' + (r.status === 'error' ? 'warn' : 'ok')}>
                            {states[r.status]}
                          </span>
                        </div>
                        <div>
                          <b>
                            {r.values.sku || '—'} · {r.values.name_zh || '—'}
                          </b>
                          <small>{r.values.name_en}</small>
                        </div>
                        <div>
                          {r.values.oe_no && <b>OE · {r.values.oe_no}</b>}
                          <small>{r.values.fitments || r.values.material}</small>
                        </div>
                        <div>
                          {r.reasons.map((t) => (
                            <p key={t}>{t}</p>
                          ))}
                          {!!r.missing.length && <small>待补 · {r.missing.join('、')}</small>}
                          <details>
                            <summary>查看字段</summary>
                            {preview.fields.map((f) => (
                              <p key={f.key}>
                                {f.label} · {r.values[f.key] || '—'}
                              </p>
                            ))}
                          </details>
                        </div>
                      </div>
                    ))}
                </div>
              </>
            )}
          </>
        ) : (
          <small>
            {result ? '已处理本次表格。' : '上传后自动识别中英文表头，可手动调整字段。'}
          </small>
        )}
      </div>
      <div className="step-block">
        <h3>
          <span>3</span>确认批量入库
        </h3>
        {result ? (
          <div className="note ok" role="status">
            入库完成 · 新建 {result.created} · 追加 {result.updated} · 跳过 {result.skipped} · 错误{' '}
            {result.errors}
            {!!result.errors && (
              <button className="link" onClick={exportErrors}>
                导出错误行
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="bar">
              <label className="row">
                变更原因
                <input value={reason} maxLength={240} onChange={(e) => change(e.target.value)} />
              </label>
              <button className="primary" disabled={dirty || !count || w.busy} onClick={commit}>
                确认批量入库{count && !dirty ? ' · ' + count + ' 行' : ''}
              </button>
            </div>
            <small>
              仅写入合法行，参数均待核验，禁止 AI 引用。
              {policy === 'append_version' && '新版本以表格为准，空白参数留缺，保留原有禁用词。'}
            </small>
          </>
        )}
      </div>
    </div>
  )
}
