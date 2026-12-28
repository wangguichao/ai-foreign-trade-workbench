import { useRef, useState } from 'react'
import type { Data } from '@ftw/contracts'
import { reasons } from './labels'
import type { Workspace } from './use-workspace'
import './sheet.css'

export function matches(query: string, ...values: (string | undefined | null)[]) {
  const term = query.trim().normalize('NFKC').toLowerCase()
  return !term || values.some((v) => v?.normalize('NFKC').toLowerCase().includes(term))
}
export function sheetError(file: File) {
  if (!file.size || !/\.(xlsx|csv)$/i.test(file.name)) return reasons.invalid_sheet
  if (file.size > 5 * 1024 * 1024) return reasons.sheet_size
}
export function Format({ value, change }: { value: string; change: (v: string) => void }) {
  return (
    <select
      aria-label="下载格式"
      className="sheet-format"
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      <option value="xlsx">Excel</option>
      <option value="csv">CSV</option>
    </select>
  )
}
export function SheetTools({
  w,
  path,
  refresh,
  editable = true,
}: {
  w: Workspace
  path: string
  refresh: () => void
  editable?: boolean
}) {
  const [format, choose] = useState('xlsx')
  const input = useRef<HTMLInputElement>(null)
  const [result, set] = useState<Data<'ledgerResult'>>()
  const download = (action: string) =>
    w.sheet(
      path + '/' + action + '?format=' + format,
      path.split('/').at(-1) + '-' + action + '.' + format,
    )
  function submit(file?: File) {
    if (!file) return
    const error = sheetError(file)
    if (error) return w.caution(error)
    if (
      !window.confirm('确认将「' + file.name + '」中的合法行写入当前台账？请先移除示例和敏感信息。')
    )
      return
    const form = new FormData()
    form.set('file', file)
    void w.run(async () => {
      set(undefined)
      const data = await w.api(path + '/import', 'ledgerResult', form)
      set(data)
      if (data.created) refresh()
    })
  }
  return (
    <div className="sheet-tools">
      <div className="row">
        <Format value={format} change={choose} />
        <button disabled={w.busy} onClick={() => download('template')}>
          模板
        </button>
        <button disabled={w.busy || !editable} onClick={() => input.current?.click()}>
          导入
        </button>
        <button disabled={w.busy} onClick={() => download('export')}>
          导出
        </button>
        <input
          type="file"
          hidden
          ref={input}
          accept=".xlsx,.csv"
          onChange={(e) => {
            submit(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <small>{path === 'supplier-quotes' ? '全部 SKU · ' : ''}最多 500 行 · 5 MiB</small>
      </div>
      {result && (
        <div className="sheet-feedback" role="status">
          新增 {result.created} · 重复跳过 {result.skipped + result.duplicate_skipped} · 错误{' '}
          {result.errors.length}
          {!!result.errors.length && (
            <details open>
              <summary>检查错误行</summary>
              {result.errors.map(({ line, field, code }) => (
                <p key={line}>
                  第 {line} 行 · {field} {reasons[code] ?? '请核对原始凭证'}
                </p>
              ))}
            </details>
          )}
          {!!result.rows.length && (
            <details>
              <summary>查看写入明细</summary>
              {result.rows.map((r) => (
                <p key={r.line}>
                  第 {r.line} 行 · {r.ref} · {r.status === 'created' ? '已写入' : '重复跳过'}{' '}
                  {r.price_per_piece_cny && '¥' + r.price_per_piece_cny + ' / 件'}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
    </div>
  )
}
