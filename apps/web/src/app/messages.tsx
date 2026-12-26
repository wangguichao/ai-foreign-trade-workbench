import { useState } from 'react'
import type { LeadMessage } from '@ftw/contracts'
import { Icon } from './icons'
import { stamp } from './labels'
import { channelLabels, field, split, useList, type Desk } from './inquiry-data'

export function Messages({ workspace: w, lead }: Desk) {
  const path = 'leads/' + lead.lead_id + '/messages'
  const { rows, refresh, error, loading } = useList(w.api, path, 'messages')
  const [open, show] = useState(false)
  const archived = lead.status === 'archived'
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="mail" />
          往来沟通 <small>{rows.length}</small>
        </h2>
        {!archived && (
          <button disabled={w.busy} onClick={() => show(!open)}>
            {open ? '取消登记' : '登记沟通'}
          </button>
        )}
      </div>
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            void w.run(async () => {
              await w.api(path, 'message', {
                ...Object.fromEntries(f),
                missing_fields: split(field(f, 'missing_fields')),
              })
              show(false)
              refresh()
            })
          }}
        >
          <div className="form-grid">
            <label>
              往来方向
              <select name="direction">
                <option value="inbound">买家来信</option>
                <option value="outbound">我方拟回复</option>
              </select>
            </label>
            <label>
              沟通渠道
              <select name="channel" defaultValue={lead.channel}>
                {Object.entries(channelLabels).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              原文位置
              <input required name="source_ref" placeholder="邮件、会话或记录编号" />
            </label>
          </div>
          <label>
            原文内容
            <textarea
              rows={3}
              required
              name="original_text"
              placeholder="保留原话，仅录入获授权内容"
            />
          </label>
          <label>
            未授权或缺失字段
            <input name="missing_fields" placeholder="留缺，多个字段用逗号分隔" />
          </label>
          <button className="primary" disabled={w.busy}>
            保存沟通记录
          </button>
        </form>
      )}
      {loading ? (
        <p>正在查阅往来…</p>
      ) : error ? (
        <p role="alert">
          {error}
          <button onClick={refresh}>重试</button>
        </p>
      ) : (
        !rows.length && !open && <p>登记一条买家来信，即可对照原文核对译稿，并在报价变更中引用。</p>
      )}
      {rows.map((m) => (
        <MessageCard key={m.version_id} message={m} workspace={w} lead={lead} refresh={refresh} />
      ))}
    </section>
  )
}

function MessageCard({ message: m, workspace: w, lead, refresh }: Desk & { message: LeadMessage }) {
  const path = 'leads/' + lead.lead_id + '/messages/' + m.message_id
  const expected = { expected_version_id: m.version_id }
  const live = w.ai?.text.ready
  const [authorized, allow] = useState(false)
  const archived = lead.status === 'archived'
  return (
    <article className="timeline stack">
      <div className="bar">
        <b>
          {m.direction === 'inbound' ? '买家来信' : '我方拟稿'} · {channelLabels[m.channel]}
        </b>
        <small>
          {stamp(m.recorded_at, w.settings.default_timezone)} · {m.source_ref}
        </small>
      </div>
      <p className="verbatim">{m.original_text}</p>
      {!!m.missing_fields.length && <small>原件留缺 · {m.missing_fields.join('、')}</small>}
      {m.security_alert && (
        <p className="note warn">涉及收款信息，请通过原有独立渠道核实。系统不会改写收款资料。</p>
      )}
      {m.status === 'received' && !archived && (
        <div className="bar">
          {live ? (
            <label>
              <input
                type="checkbox"
                checked={authorized}
                onChange={(e) => allow(e.target.checked)}
              />
              已脱敏并获准向当前文本模型提供这段原文
            </label>
          ) : (
            <small>本地模拟 · 译文仅供复核</small>
          )}
          <button
            disabled={w.busy || (!!live && !authorized)}
            onClick={() =>
              w.run(async () => {
                await w.api(path + '/analyze', 'message', { authorized })
                refresh()
              })
            }
          >
            <Icon name="studio" />
            生成 AI 译稿
          </button>
        </div>
      )}
      {m.ai_translation && (
        <div className="translation stack">
          <div className="bar">
            <h3>
              <Icon name="studio" />
              {m.ai_intent}
            </h3>
            <small>{m.ai_mode === 'mock' ? '离线模拟 · 要点译文' : 'AI 译文'} · 请核对原件</small>
          </div>
          <div className="pair">
            <div>
              <small>中文</small>
              {m.ai_translation.zh}
            </div>
            <div>
              <small>English</small>
              {m.ai_translation.en}
            </div>
          </div>
          {!!m.ai_missing_fields.length && (
            <small>建议补问 · {m.ai_missing_fields.join('、')}</small>
          )}
        </div>
      )}
      {m.status === 'draft' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            void w.run(async () => {
              await w.api(path + '/approve', 'message', {
                ...expected,
                reply_text: field(f, 'reply'),
                independent_check_ref: field(f, 'check') || undefined,
              })
              refresh()
            })
          }}
        >
          <label>
            回复草稿
            <textarea
              readOnly={!w.access.owner || archived}
              name="reply"
              required
              rows={3}
              defaultValue={m.ai_reply_draft ?? m.original_text}
            />
          </label>
          {w.access.owner && !archived && (
            <label>
              {m.security_alert ? '独立核验凭证' : '涉及收款变更时填写独立核验凭证'}
              <input
                name="check"
                required={m.security_alert}
                placeholder="仅登记核实记录编号，不填写收款账号"
              />
            </label>
          )}
          {!archived && (
            <div className="bar">
              <small>仅经负责人确认后可导出，不会自动发送。</small>
              {w.access.owner && (
                <button className="primary" disabled={w.busy}>
                  确认外发回复
                </button>
              )}
            </div>
          )}
        </form>
      )}
      {m.reply_text && (
        <div className="stack">
          <b className="success">
            <Icon name="check" />
            负责人已确认{m.status === 'sent' ? ' · 已登记发送' : ''}
          </b>
          <p className="verbatim">{m.reply_text}</p>
          <div className="bar">
            <small>
              {m.approver_name ?? m.approved_by} ·{' '}
              {stamp(m.approved_at!, w.settings.default_timezone)}
            </small>
            {!archived && m.status === 'approved' && (
              <div className="row">
                <button
                  onClick={() =>
                    w.run(async () => {
                      const { text } = await w.api(path + '/export', 'replyExport', expected)
                      const link = document.createElement('a')
                      link.href = URL.createObjectURL(
                        new Blob([text], { type: 'text/plain;charset=utf-8' }),
                      )
                      link.download = 'reply-' + m.message_id + '.txt'
                      link.click()
                      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
                    })
                  }
                  disabled={w.busy}
                >
                  导出回复
                </button>
                <button
                  disabled={w.busy}
                  onClick={() => {
                    if (window.confirm('确认已在原渠道人工发送这份回复？'))
                      void w.run(async () => {
                        await w.api(path + '/sent', 'message', expected)
                        refresh()
                      })
                  }}
                >
                  登记已发送
                </button>
              </div>
            )}
          </div>
          {m.ai_reply_draft && m.ai_reply_draft !== m.reply_text && (
            <details>
              <summary>查看原始建议稿</summary>
              <p>{m.ai_reply_draft}</p>
            </details>
          )}
        </div>
      )}
    </article>
  )
}
