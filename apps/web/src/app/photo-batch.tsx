import { useEffect, useMemo, useRef, useState } from 'react'
import type { Product } from '@ftw/contracts'
import type { Workspace } from './use-workspace'
import { errorText } from './api'
import { Icon } from './icons'

const normalize = (s: string) => s.normalize('NFKC').toUpperCase().replace(/[-\s]/g, '')
function match(name: string, products: Product[]) {
  let stem = name
    .replace(/\.[^.]+$/, '')
    .normalize('NFKC')
    .trim()
  // Test the full name first: the last digits can be part of the SKU itself.
  while (stem) {
    const key = normalize(stem)
    if (!key) break
    const hits = products.filter(
      (p) => normalize(p.sku) === key || normalize(String(p.facts.oe_no?.value ?? '')) === key,
    )
    if (hits.length > 1) return { target: '', badge: '存在多个候选，请手动确认' }
    if (hits.length === 1)
      return {
        target: hits[0].product_id,
        badge: normalize(hits[0].sku) === key ? '匹配 SKU' : '匹配 OE',
      }
    const next = stem
      .replace(
        /(?:[\s_-]+(?:\d{1,3}|front|main|side|back|rear|detail|left|right|top|bottom|主图|正面)|\s*\(\d+\))$/i,
        '',
      )
      .trim()
    if (next === stem) break
    stem = next
  }
  return { target: '', badge: '待手动指定' }
}
type Photo = {
  file: File
  target: string
  badge: string
  state: '待上传' | '上传中' | '已绑定' | '失败'
  error?: string
}

function Thumbnail({ file }: { file: File }) {
  const [url, set] = useState('')
  useEffect(() => {
    const src = URL.createObjectURL(file)
    set(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return url ? <img src={url} width={68} height={68} alt="" loading="lazy" /> : <span />
}

async function dropped(files: File[], entries: (FileSystemEntry | null)[]) {
  if (!entries.some((item) => item?.isDirectory)) return files
  const result: File[] = []
  async function walk(item: FileSystemEntry, depth: number) {
    if (result.length > 50) return
    if (depth > 16) throw Error()
    if (item.isFile) {
      const f = await new Promise<File>((resolve, reject) =>
        (item as FileSystemFileEntry).file(resolve, reject),
      )
      if (/\.(png|jpe?g|webp)$/i.test(f.name)) result.push(f)
    } else if (item.isDirectory) {
      const reader = (item as FileSystemDirectoryEntry).createReader()
      while (result.length <= 50) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        )
        if (!batch.length) break
        for (const entry of batch) await walk(entry, depth + 1)
      }
    }
  }
  for (const item of entries) if (item) await walk(item, 0)
  return result
}

export function PhotoBatch({ w }: { w: Workspace }) {
  const [rows, set] = useState<Photo[]>([])
  const [owned, confirm] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null)
  const [progress, update] = useState({ total: 0, done: 0 })
  const targets = useMemo(
    () =>
      w.products.map((p) => (
        <option key={p.product_id} value={p.product_id}>
          {p.sku} · {p.name_zh}
          {p.facts.oe_no ? ' · ' + p.facts.oe_no.value : ''}
        </option>
      )),
    [w.products],
  )
  function add(files: File[]) {
    if (w.busy) return
    const valid = files.filter(
      (f) =>
        ['image/png', 'image/jpeg', 'image/webp'].includes(f.type) &&
        f.size > 0 &&
        f.size <= 10485760,
    )
    if (valid.length + rows.length > 50) return w.caution('每批最多 50 张，请分批选择。')
    if (!valid.length || valid.length !== files.length)
      w.caution('仅添加非空且不超过 10 MiB 的 PNG、JPEG 或 WebP 图片。')
    if (!valid.length) return
    confirm(false)
    update({ total: 0, done: 0 })
    set([
      ...rows,
      ...valid.map((file) => ({
        file,
        ...match(file.name, w.products),
        state: '待上传' as const,
      })),
    ])
  }
  const queue = rows.filter((r) => r.state !== '已绑定' && r.target)
  function upload() {
    if (!owned || !queue.length) return
    void w.run(async () => {
      const next = [...rows]
      let done = 0
      update({ total: queue.length, done })
      for (const row of queue) {
        const i = rows.indexOf(row)
        next[i] = { ...row, state: '上传中', error: undefined }
        set([...next])
        try {
          const data = new FormData()
          data.set('file', row.file)
          await w.api('media?product_id=' + encodeURIComponent(row.target), 'asset', data)
          next[i] = { ...row, state: '已绑定', error: undefined }
        } catch (e) {
          next[i] = { ...row, state: '失败', error: errorText(e) }
        }
        set([...next])
        update({ total: queue.length, done: ++done })
      }
      if (queue.some((r) => r.target === w.product?.product_id)) await w.refreshImages()
    })
  }
  const missing = rows.filter((r) => !r.target).length
  return (
    <div className="stack">
      <div
        className="picture-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (w.busy) return
          void dropped(
            [...e.dataTransfer.files],
            [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.() ?? null),
          ).then(add, () => w.caution('无法读取文件夹，请改用选择文件夹。'))
        }}
      >
        <Icon name="image" size={32} />
        <div>
          <h3>拖入图片或整个文件夹</h3>
          <small>按 SKU、OE 号匹配，自动识别 _1、-2、_front、_main 等后缀</small>
          <small>PNG / JPEG / WebP · 单张 ≤ 10 MiB · 每批 ≤ 50 张</small>
        </div>
        <div className="row">
          <button disabled={w.busy} onClick={() => input.current?.click()}>
            选择图片
          </button>
          <button disabled={w.busy} className="primary" onClick={() => folder.current?.click()}>
            选择文件夹
          </button>
        </div>
        {[input, folder].map((ref, i) => (
          <input
            hidden
            key={i}
            type="file"
            aria-label={i ? '图片文件夹' : '多张商品图'}
            multiple
            accept="image/png,image/jpeg,image/webp"
            {...(i ? { webkitdirectory: '' } : {})}
            ref={ref}
            onChange={(e) => {
              add(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
        ))}
      </div>
      {!!rows.length && (
        <>
          <div className="bar">
            <h3>配图清单 · {rows.length} 张</h3>
            <small>
              待指定 {missing} · 已绑定 {rows.filter((r) => r.state === '已绑定').length} · 失败{' '}
              {rows.filter((r) => r.state === '失败').length}
            </small>
          </div>
          <div className="sheet-rows photo-list">
            {rows.map((row, i) => (
              <div className="photo-row" key={i}>
                <Thumbnail file={row.file} />
                <div>
                  <b>{row.file.name}</b>
                  <small>{(row.file.size / 1024).toFixed(1)} KiB</small>
                </div>
                <span className={'badge ' + (row.target ? 'ok' : 'warn')}>{row.badge}</span>
                <select
                  aria-label={row.file.name + ' 目标商品'}
                  value={row.target}
                  disabled={w.busy || row.state === '已绑定'}
                  onChange={(e) => {
                    const target = e.target.value
                    set(
                      rows.map((item, j) =>
                        j === i
                          ? {
                              file: item.file,
                              target,
                              state: '待上传',
                              badge: target ? '手动指定' : '待手动指定',
                            }
                          : item,
                      ),
                    )
                    confirm(false)
                  }}
                >
                  <option value="">选择目标商品</option>
                  {targets}
                </select>
                <span className={row.state === '已绑定' ? 'success' : ''}>
                  {row.state}
                  {row.error && <small>{row.error}</small>}
                </span>
                <button
                  disabled={w.busy}
                  className="quiet"
                  onClick={() => {
                    set(rows.filter((_, j) => i !== j))
                    update({ total: 0, done: 0 })
                  }}
                >
                  移除
                </button>
              </div>
            ))}
          </div>
          <div className="bar">
            <label>
              <input
                disabled={w.busy}
                type="checkbox"
                checked={owned}
                onChange={(e) => confirm(e.target.checked)}
              />
              确认图片为自有素材，已核对目标商品
            </label>
            <button
              className="primary"
              disabled={w.busy || !owned || !queue.length || !!missing}
              onClick={upload}
            >
              开始批量上传并绑定
            </button>
          </div>
          {!!missing && <small>请为未匹配的图片指定商品，或移除后再上传。</small>}
          {!!progress.total && (
            <div className="queue-progress" role="status">
              <progress aria-label="批量上传进度" value={progress.done} max={progress.total} />
              {progress.done === progress.total ? '处理完成' : '正在上传'} · {progress.done} /{' '}
              {progress.total}
            </div>
          )}
        </>
      )}
    </div>
  )
}
