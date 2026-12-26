import { useState } from 'react'
import type { Lead } from '@ftw/contracts'
import type { Workspace } from './use-workspace'
import { Icon } from './icons'
import { stamp } from './labels'
import { field, channelLabels, split, today, useList, type Desk } from './inquiry-data'

const parties = [
  ['contracting_party', '签约方'],
  ['paying_party', '付款方'],
  ['receiving_party', '收货方'],
] as const

export function LeadForm({
  workspace: w,
  close,
  saved,
}: {
  workspace: Workspace
  close: () => void
  saved: (id: string) => void
}) {
  const events = useList(w.api, 'source-events', 'sourceEvents')
  const [event, setEvent] = useState('')
  const source = events.rows.find((s) => s.event_id === event)
  const [addSource, showSource] = useState(false)
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="group" />
          新建买家线索
        </h2>
        <button className="quiet" disabled={w.busy} onClick={close}>
          取消
        </button>
      </div>
      <div className="bar">
        <label className="event-select">
          关联回流凭证（可选）
          <select disabled={w.busy} value={event} onChange={(e) => setEvent(e.target.value)}>
            <option value="">无回流凭证 · 待核来源</option>
            {events.rows.map((s) => (
              <option value={s.event_id} key={s.event_id}>
                {s.source_connection_id} · {s.source_event_id} ·{' '}
                {s.match_status === 'matched' ? '已匹配' : s.match_note}
              </option>
            ))}
          </select>
        </label>
        <button disabled={w.busy} onClick={() => showSource(!addSource)}>
          {addSource ? '收起' : '登记回流'}
        </button>
      </div>
      {events.error && <p role="alert">{events.error}</p>}
      {addSource && (
        <form
          className="note stack"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const query = field(f, 'url').split('?').pop()!.split('#')[0]
            const params = new URLSearchParams(query)
            const keys = [
              'utm_source',
              'utm_medium',
              'utm_campaign',
              'product_id',
              'content_version_id',
            ]
            const tracking = Object.fromEntries(
              keys.map((k) => [k, params.getAll(k).length === 1 ? params.get(k) || null : null]),
            )
            void w.run(async () => {
              const result = await w.api('source-events', 'sourceEvent', {
                ...tracking,
                source_connection_id: field(f, 'connection'),
                source_event_id: field(f, 'event'),
                occurred_at: new Date(field(f, 'time')).toISOString(),
              })
              events.refresh()
              setEvent(result.event_id)
              showSource(false)
              w.tell(result.match_note)
            })
          }}
        >
          <div className="form-grid">
            <label>
              来源连接编号
              <input name="connection" required placeholder="渠道账号编号" />
            </label>
            <label>
              回流事件编号
              <input name="event" required />
            </label>
            <label>
              发生时间（本机时区）
              <input type="datetime-local" required name="time" />
            </label>
          </div>
          <label>
            表单回传的追踪链接或参数
            <input name="url" placeholder="仅提取五项追踪参数，缺项留待核实" />
          </label>
          <button disabled={w.busy}>保存回流凭证</button>
        </form>
      )}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          const party = (key: string) => ({
            name: field(f, key) || null,
            country: field(f, key + '_country') || null,
          })
          void w.run(async () => {
            const lead = await w.api('leads', 'lead', {
              source_id: field(f, 'source_id'),
              channel: field(f, 'channel'),
              product_id: field(f, 'product_id') || null,
              source_event_id: source?.source_event_id,
              source_connection_id: source?.source_connection_id,
              info_date: field(f, 'info_date'),
              inquiry_verbatim: field(f, 'inquiry_verbatim'),
              match_basis: field(f, 'match_basis') || null,
              data_gaps: split(field(f, 'data_gaps')),
              single_source: f.has('single_source'),
              contracting_party: party('contracting_party'),
              paying_party: party('paying_party'),
              receiving_party: party('receiving_party'),
            })
            saved(lead.merged_into ?? lead.lead_id)
          })
        }}
      >
        <div className="form-grid">
          <label>
            来源渠道
            <select name="channel" defaultValue="website_form">
              {Object.entries(channelLabels).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            来源编号
            <input
              required
              name="source_id"
              pattern="[a-zA-Z0-9_.:\-]+"
              title="使用字母、数字、下划线、点、冒号或短横线"
              placeholder="表单或展会登记编号"
            />
          </label>
          <label>
            信息日期
            <input
              required
              name="info_date"
              type="date"
              defaultValue={today(w.settings.default_timezone)}
            />
          </label>
        </div>
        <label>
          关联商品
          <select
            name="product_id"
            key={source?.event_id ?? ''}
            defaultValue={source?.match_status === 'matched' ? (source.product_id ?? '') : ''}
          >
            <option value="">商品待确认</option>
            {w.products.map((p) => (
              <option key={p.product_id} value={p.product_id}>
                {p.sku} · {p.name_zh}
              </option>
            ))}
          </select>
        </label>
        <div className="form-grid">
          {parties.map(([key, title]) => (
            <div className="party" key={key}>
              <label>
                {title}名称
                <input name={key} placeholder="未知留空" />
              </label>
              <label>
                {title}国家或地区
                <input name={key + '_country'} />
              </label>
            </div>
          ))}
        </div>
        <label>
          买家原话
          <textarea
            rows={3}
            name="inquiry_verbatim"
            required
            placeholder="粘贴获授权的询盘原文，隐去联系方式和收款资料"
          />
        </label>
        <div className="pair">
          <label>
            匹配依据
            <input name="match_basis" placeholder="市场、业务主体或原件位置" />
          </label>
          <label>
            资料缺口
            <input name="data_gaps" placeholder="多项用逗号分隔" />
          </label>
        </div>
        <div className="bar">
          <label>
            <input type="checkbox" name="single_source" defaultChecked />
            目前只有单一来源
          </label>
          <button className="primary" disabled={w.busy || addSource || (!!event && !source)}>
            保存线索
          </button>
        </div>
      </form>
    </section>
  )
}

export function LeadProfile({
  workspace: w,
  lead,
  all,
  choose,
  refresh,
}: Desk & { all: Lead[]; choose: (id: string) => void }) {
  const [merging, merge] = useState(false)
  const candidates = all.filter(
    (l) =>
      l.lead_id !== lead.lead_id &&
      l.status !== 'archived' &&
      !all.some((other) => other.merged_into === l.lead_id),
  )
  const merged = all.filter((l) => l.merged_into === lead.lead_id)
  const verified = lead.party_review_status === 'verified'
  const archived = lead.status === 'archived'
  const source = lead.source
  return (
    <section className="panel stack profile">
      <div className="bar">
        <h2>
          <Icon name="group" />
          {lead.contracting_party.name || '买家名称待补'}
        </h2>
        {lead.merged_into ? (
          <button className="link" onClick={() => choose(lead.merged_into!)}>
            回到主线索
          </button>
        ) : (
          !archived &&
          !!candidates.length && (
            <button className="quiet" disabled={w.busy} onClick={() => merge(!merging)}>
              {merging ? '取消合并' : '人工合并线索'}
            </button>
          )
        )}
      </div>
      {merging && (
        <form
          className="note stack"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            if (!window.confirm('将所选重复线索归档并保留来源，继续以当前买家为主线索？')) return
            void w.run(async () => {
              await w.api('leads/' + lead.lead_id + '/merge', 'lead', Object.fromEntries(f))
              merge(false)
              refresh()
            })
          }}
        >
          <label>
            并入当前买家的重复线索
            <select required name="duplicate_lead_id">
              <option value="">核对原始凭证后选择</option>
              {candidates.map((c) => (
                <option key={c.lead_id} value={c.lead_id}>
                  {c.contracting_party.name} · {c.source_id} · {c.info_date}
                </option>
              ))}
            </select>
          </label>
          <label>
            合并依据
            <input name="reason" required />
          </label>
          <button disabled={w.busy}>确认合并并保留来源</button>
        </form>
      )}
      <p className="verbatim">{lead.inquiry_verbatim}</p>
      <details>
        <summary>
          {channelLabels[lead.channel]} · {lead.source_id} · 查看匹配依据与资料缺口
        </summary>
        <p>
          {lead.info_date} · {lead.match_basis || '匹配依据待补'} ·{' '}
          {lead.data_gaps.join('、') || '未登记其他缺口'}
        </p>
        {source && (
          <p>
            {source.match_note} · {source.source_connection_id} / {source.source_event_id} · 活动{' '}
            {source.utm_campaign || '待核'} · 内容版本 {source.content_version_id || '待核'} ·
            发布凭证 {source.matched_attempt_id || '待补'}
          </p>
        )}
        {merged.map((l) => (
          <p key={l.lead_id}>
            已并入 {l.source_id} · {l.merge_reason} · {l.inquiry_verbatim}（往来记录见已归档线索）
          </p>
        ))}
      </details>
      <div className="form-grid">
        {parties.map(([key, title]) => (
          <div key={key} className="party">
            <small>{title}</small>
            <b>{lead[key].name || '名称待补'}</b>
            <p>{lead[key].country || '国家待补'}</p>
          </div>
        ))}
      </div>
      {verified ? (
        <div className="success">
          <Icon name="check" />
          已核实 · {lead.party_review_note}
          <small>
            {lead.party_verifier_name ?? lead.party_verified_by} ·{' '}
            {stamp(lead.party_verified_at!, w.settings.default_timezone)}
          </small>
        </div>
      ) : lead.party_review_status === 'pending_review' ? (
        <div className="note warn">三主体信息有差异或缺项，请核对授权与实际收货安排。</div>
      ) : (
        <small>三主体名称与国家一致</small>
      )}
      {!verified && !archived && (
        <form
          className="row verify"
          onSubmit={(e) => {
            e.preventDefault()
            const note = field(new FormData(e.currentTarget), 'note')
            void w.run(async () => {
              await w.api('leads/' + lead.lead_id + '/verify-parties', 'lead', {
                party_review_note: note,
              })
              refresh()
            })
          }}
        >
          <input
            name="note"
            required
            aria-label="核实依据"
            placeholder="登记核实渠道、依据与结论"
          />
          <button disabled={w.busy}>确认已核实</button>
        </form>
      )}
    </section>
  )
}
