import { useEffect, useRef, useState } from 'react'
import type { AttachmentTarget, Data } from '@ftw/contracts'
import { errorText } from './api'
import { Icon } from './icons'
import type { Workspace } from './use-workspace'
import './documents.css'

const titles: Record<AttachmentTarget, string> = {
  quote_confirmation: '客户书面确认件 / 图稿附件',
  order_handover: '封样与图稿附件',
  order_milestone: '里程碑签收附件',
  custody_event: '箱单 / 签收照附件',
  claim_evidence: '批复函 / 赔付回单附件',
  bank_entry: '银行水单附件',
  account_change: '独立核验凭证附件',
  compliance_task: '合规原件附件',
}
const accepted = 'application/pdf,image/png,image/jpeg,image/webp'
type Props = { w: Workspace; type: AttachmentTarget; id: string; expanded?: boolean }
type FileRow = Data<'attachment'>
const size = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? (n / 1024).toFixed(1) + ' KiB'
      : (n / 1048576).toFixed(1) + ' MiB'
const path = (a: FileRow) => 'attachments/' + a.attachment_id

export function EvidenceAttachments(props: Props) {
  return <Panel key={[props.w.space, props.type, props.id].join('/')} {...props} />
}
function Panel({ w, type, id, expanded }: Props) {
  const [open, toggle] = useState(!!expanded),
    [drag, highlight] = useState(false)
  const [rows, setRows] = useState<FileRow[]>(),
    [error, fail] = useState('')
  const [revision, reload] = useState(0)
  const [preview, show] = useState<Data<'attachmentPreview'>>()
  const input = useRef<HTMLInputElement>(null),
    note = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null)
  const { api } = w
  useEffect(() => {
    if (!open) return
    let active = true
    fail('')
    setRows(undefined)
    api('attachments?target_type=' + type + '&target_id=' + id, 'attachments')
      .then((list) => {
        if (active) setRows(list)
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
    }
  }, [api, id, type, revision, open])
  useEffect(() => {
    if (preview) dialog.current?.showModal()
  }, [preview])
  function upload(file?: File) {
    if (!file || !rows || w.busy) return
    if (!accepted.split(',').includes(file.type) || !file.size || file.size > 15 * 1024 * 1024) {
      fail('请选择 15 MiB 以内的 PDF、PNG、JPEG 或 WebP 文件。')
      return
    }
    const body = new FormData()
    body.set('target_type', type)
    body.set('target_id', id)
    body.set('file', file)
    if (note.current?.value.trim()) body.set('note', note.current.value.trim())
    fail('')
    void w.run(async () => {
      const result = await api('attachments', 'attachment', body)
      setRows([result, ...rows])
      if (note.current) note.current.value = ''
    }, '已保存原件并登记 SHA-256 指纹')
  }
  const download = (row: FileRow) => w.file(path(row) + '/download', row.file_name)
  return (
    <section className="evidence-files" aria-label={titles[type]}>
      <button
        type="button"
        className="evidence-toggle"
        disabled={w.busy}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <Icon name="audit" size={17} />
        {titles[type]}
        {open && rows ? ' · ' + rows.length : ''}
        <i aria-hidden="true">{open ? '−' : '＋'}</i>
      </button>
      {open && (
        <div className="evidence-body">
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" className="link" onClick={() => reload((n) => n + 1)}>
                重新读取
              </button>
            </p>
          )}
          {!rows && !error && <small>正在读取附件…</small>}
          {rows && (
            <>
              <div className="evidence-entry">
                <input
                  ref={input}
                  type="file"
                  hidden
                  accept={accepted}
                  aria-label={'上传' + titles[type]}
                  disabled={w.busy}
                  onChange={(e) => {
                    upload(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <button
                  type="button"
                  className="evidence-drop"
                  data-drag={drag}
                  disabled={w.busy}
                  onClick={() => input.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault()
                    highlight(true)
                  }}
                  onDragLeave={() => highlight(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    highlight(false)
                    if (e.dataTransfer.files.length !== 1) fail('请每次上传一份附件。')
                    else upload(e.dataTransfer.files[0])
                  }}
                >
                  <Icon name="upload" size={17} />
                  点击或拖入原件 <small>PDF / 图片 · ≤ 15 MiB</small>
                </button>
                <input
                  ref={note}
                  disabled={w.busy}
                  maxLength={500}
                  aria-label={titles[type] + '说明'}
                  placeholder="上传前可填写说明"
                />
              </div>
              {rows.map((a) => (
                <div key={a.attachment_id} className="evidence-row">
                  <div className="evidence-name">
                    <Icon name={a.mime === 'application/pdf' ? 'sheet' : 'image'} />
                    <div>
                      <b>{a.file_name}</b>
                      <small title={a.sha256}>
                        {size(a.byte_size)} · SHA-256 {a.sha256.slice(0, 12)}
                      </small>
                      {a.note && <small>{a.note}</small>}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      disabled={w.busy}
                      onClick={() =>
                        w.run(async () =>
                          show(await api(path(a) + '/preview', 'attachmentPreview')),
                        )
                      }
                    >
                      <Icon name="eye" size={15} />
                      预览
                    </button>
                    <button type="button" disabled={w.busy} onClick={() => download(a)}>
                      安全下载
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      disabled={w.busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            '归档后将从附件列表移除，原件仍会留存。确认归档 ' + a.file_name + '？',
                          )
                        )
                          void w.run(async () => {
                            await api(path(a) + '/archive', 'ok', {})
                            setRows(rows.filter((f) => f !== a))
                          }, '已归档，原件保留')
                      }}
                    >
                      归档
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {preview && (
        <dialog
          className="evidence-modal"
          aria-label="附件预览"
          ref={dialog}
          onClose={() => show(undefined)}
        >
          <div className="stack">
            <div className="bar">
              <b>{preview.file_name}</b>
              <button type="button" onClick={() => dialog.current?.close()}>
                关闭预览
              </button>
            </div>
            {preview.data_url ? (
              <img alt={preview.file_name} src={preview.data_url} />
            ) : (
              <p>PDF 原件已通过完整性校验。请下载后在本机阅读。</p>
            )}
            <small>
              {size(preview.byte_size)} · SHA-256 {preview.sha256}
            </small>
            <button
              type="button"
              className="primary"
              disabled={w.busy}
              onClick={() => {
                dialog.current?.close()
                void download(preview)
              }}
            >
              安全下载原件
            </button>
          </div>
        </dialog>
      )}
    </section>
  )
}
