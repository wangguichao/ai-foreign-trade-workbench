import { useRef } from 'react'
import { ContentRevision, editableCopy } from '@ftw/contracts'
import type { Workspace } from './use-workspace'
import { fieldName } from './labels'
import { Icon } from './icons'
import { inspectCopy } from './compliance-radar'

export function CopyEditor({ workspace }: { workspace: Workspace }) {
  const { content, edit, setEdit, access, busy, dirty, revise, preview } = workspace
  const textarea = useRef<HTMLTextAreaElement>(null)
  const titleLabel = {
    x: '标题 · 首行',
    facebook_page: '标题 · Caption',
    email: '主题 · Subject',
    facebook_group: '开场白 · Intro',
    facebook_profile: '开场白 · Intro',
    catalogue: '封面 · Cover',
    wordpress: '标题 · Title',
  }[content.channel]
  function insert(value: string) {
    const node = textarea.current
    if (!edit || !node) return
    const left = edit.body.slice(0, node.selectionStart)
    const right = edit.body.slice(node.selectionEnd)
    const prefix = left + (left && !/\s$/.test(left) ? ' ' : '') + value
    const body = prefix + (right && !/^\s/.test(right) ? ' ' : '') + right
    setEdit({ ...edit, body })
    requestAnimationFrame(() => {
      node.focus()
      node.setSelectionRange(prefix.length, prefix.length)
    })
  }
  const valid = ContentRevision.safeParse(edit).success
  const risks = edit ? inspectCopy(workspace) : []
  return (
    <div className="stack copy-editor" id="copy-editor">
      <div className="bar">
        <b>商品事实</b>
        {access.operator && (
          <button
            disabled={busy}
            className="link"
            aria-pressed={!!edit}
            onClick={() => setEdit(edit ? null : editableCopy(content.payload))}
          >
            <Icon name={edit ? 'close' : 'edit'} size={16} />
            {edit ? (dirty ? '放弃微调' : '返回预览') : '微调编辑'}
          </button>
        )}
      </div>
      <div className="row facts">
        {content.evidence_map.map((item) => {
          const label = fieldName(item.key) + ' · ' + item.translation
          return edit ? (
            <button
              key={item.key}
              disabled={busy}
              title={'插入正文 · ' + item.source_ref}
              onClick={() => insert(item.translation)}
            >
              <Icon name="plus" size={13} />
              {label}
            </button>
          ) : (
            <span key={item.key}>{label}</span>
          )
        })}
        {!content.evidence_map.length && <small>暂无可引用的已核实参数</small>}
      </div>
      {edit && (
        <>
          <small>点击参数插入正文。系统自动添加追踪链接。</small>
          <label>
            {titleLabel}
            <input
              lang="en"
              disabled={busy}
              value={edit.title}
              maxLength={240}
              onChange={(e) => setEdit({ ...edit, title: e.target.value })}
            />
          </label>
          <label>
            正文 ·{' '}
            {content.channel === 'x'
              ? 'Text'
              : content.channel === 'facebook_page'
                ? 'Message'
                : 'Body'}
            <textarea
              ref={textarea}
              rows={5}
              lang="en"
              disabled={busy}
              value={edit.body}
              maxLength={4000}
              onChange={(e) => setEdit({ ...edit, body: e.target.value })}
            />
          </label>
          {preview.channel === 'x' && (
            <div className="bar">
              <progress aria-label="X 加权字数" max={280} value={preview.weighted_length} />
              <b className={preview.weighted_length > 280 ? 'badge bad' : ''}>
                {preview.weighted_length} / 280
              </b>
            </div>
          )}
          {!!risks.length && (
            <a className="radar-link" href="#radar">
              查看防雷雷达 · {risks.length} 项待处理
            </a>
          )}
          {dirty && (
            <div className="note stack warn">
              {workspace.error && <b>{workspace.error}</b>}
              <small>
                {valid
                  ? '保存会复位旧审批，需重新预检。切换前请保存或放弃微调。'
                  : '标题和正文均须填写，最多分别为 240 和 4000 字。'}
              </small>
              <button
                className="primary"
                disabled={busy || !valid}
                onClick={() => revise(edit.title, edit.body)}
              >
                保存微调版本
              </button>
            </div>
          )}
          <h3 className="divider">
            <Icon name="eye" />
            实时预览
          </h3>
        </>
      )}
    </div>
  )
}
