import { useState } from 'react'
import type { Lead } from '@ftw/contracts'
import { channels } from './labels'
import { Icon } from './icons'
import { LeadForm, LeadProfile } from './lead-profile'
import { Messages } from './messages'
import { QuoteDesk } from './quote-desk'
import { useList, statuses, channelLabels } from './inquiry-data'
import type { Workspace } from './use-workspace'
import './inquiry.css'
import { matches } from './sheet-tools'

function sourceLabel(lead: Lead) {
  const source = lead.source
  if (source?.match_status === 'matched') {
    const channel = channels[source.utm_source as keyof typeof channels]
    return '来自 ' + channel + ' · 已匹配内容版本'
  }
  return (
    channelLabels[lead.channel] +
    ' · ' +
    (source?.match_status === 'conflict' ? '来源冲突' : '待核来源')
  )
}

export function InquiryCenter({ workspace: w }: { workspace: Workspace }) {
  const list = useList(w.api, 'leads', 'leads')
  const [selected, select] = useState(w.focus?.focus_id ?? '')
  const [filter, setFilter] = useState('')
  const [creating, create] = useState(false)
  const [quoting, quote] = useState(w.focus?.section === 'pricing')
  const [query, search] = useState('')
  const visible = list.rows.filter(
    (l) =>
      (filter ? l.status === filter : !l.merged_into) &&
      matches(query, l.contracting_party.name, l.source_id, l.inquiry_verbatim),
  )
  const lead = visible.find((l) => l.lead_id === selected) ?? visible[0]
  function choose(id: string) {
    search('')
    setFilter('')
    select(id)
    create(false)
    list.refresh()
  }
  const desk = lead && { workspace: w, lead, refresh: list.refresh }
  return (
    <div className="stack inquiry">
      <div className="bar">
        <div className="segments" role="group" aria-label="询盘视图">
          <button aria-pressed={!quoting} disabled={w.busy} onClick={() => quote(false)}>
            <Icon name="quote" />
            线索与沟通
          </button>
          <button
            aria-pressed={quoting}
            disabled={w.busy}
            onClick={() => {
              create(false)
              if (lead && !lead.merged_into) {
                select(lead.lead_id)
                setFilter('')
              }
              quote(true)
            }}
          >
            <Icon name="sheet" />
            比价与多版本报价
          </button>
        </div>
        {quoting ? (
          <label className="buyer-picker">
            当前买家
            <select
              disabled={w.busy}
              value={lead?.lead_id ?? ''}
              onChange={(e) => select(e.target.value)}
            >
              {visible.map((l) => (
                <option key={l.lead_id} value={l.lead_id}>
                  {l.contracting_party.name || '名称待补'} · {l.source_id}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <button className="primary" disabled={w.busy || creating} onClick={() => create(true)}>
            <Icon name="plus" />
            新建线索
          </button>
        )}
      </div>
      {list.error ? (
        <div className="note bad">
          {list.error} <button onClick={list.refresh}>重试</button>
        </div>
      ) : list.loading ? (
        <p>正在核对线索…</p>
      ) : quoting ? (
        desk ? (
          <QuoteDesk key={lead.lead_id} {...desk} />
        ) : (
          <p className="panel">请先在线索与沟通中选择买家。</p>
        )
      ) : (
        <div className="lead-grid">
          <section className="panel stack lead-list">
            <div className="bar">
              <h2>
                买家线索 <small>{visible.length}</small>
              </h2>
              <button className="quiet" disabled={w.busy} onClick={list.refresh}>
                <Icon name="repeat" size={15} />
                刷新
              </button>
            </div>
            <input
              type="search"
              aria-label="搜索线索"
              placeholder="买家、来源编号或询盘原话"
              disabled={w.busy || creating}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="筛选线索状态"
              value={filter}
              disabled={w.busy || creating}
              onChange={(e) => {
                setFilter(e.target.value)
                select('')
              }}
            >
              <option value="">全部主线索</option>
              {Object.entries(statuses).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
            <div className="buyer-list stack">
              {!visible.length && <p>暂无符合条件的线索</p>}
              {visible.map((item) => (
                <button
                  key={item.lead_id}
                  className="choice"
                  disabled={w.busy || creating}
                  aria-pressed={!creating && lead === item}
                  onClick={() => select(item.lead_id)}
                >
                  <span className="bar">
                    <b>{item.contracting_party.name || '名称待补'}</b>
                    <span className="badge">{statuses[item.status]}</span>
                  </span>
                  <small>
                    {item.info_date} · {item.source_id}
                  </small>
                  <small className={item.source?.match_status === 'matched' ? 'success' : ''}>
                    {sourceLabel(item)}
                  </small>
                  <span className="row">
                    {item.single_source && <span className="badge">单一来源</span>}
                    {item.party_review_status === 'pending_review' && (
                      <span className="badge warn">三主体待核实</span>
                    )}
                    {item.merged_into && <span className="badge">已并入主线索</span>}
                  </span>
                </button>
              ))}
            </div>
          </section>
          {creating ? (
            <LeadForm workspace={w} close={() => create(false)} saved={choose} />
          ) : desk ? (
            <div className="stack" key={lead.lead_id}>
              <LeadProfile {...desk} all={list.rows} choose={choose} />
              <Messages {...desk} />
            </div>
          ) : (
            <section className="panel empty stack">
              <h2>从一条授权询盘开始</h2>
              <p>保留买家原话和来源编号，后续的译稿、比价与报价会归在同一条线索下。</p>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
