import { useEffect, useState } from 'react'
import type { Data } from '@ftw/contracts'
import type { Workspace, Decision } from './use-workspace'
import { Icon } from './icons'
import { errorText } from './api'

const icons = ['group', 'quote', 'sheet', 'studio', 'truck', 'wallet'] as const
function deadline(day: string, card: Decision) {
  if (!card.due_date) return '期限待补'
  const days = (Date.parse(card.due_date.slice(0, 10)) - Date.parse(day)) / 86400000
  return (
    card.due_date +
    (days === 0 ? ' · 今天' : days < 0 ? ' · 已逾期 ' + -days + ' 天' : ' · 余 ' + days + ' 天')
  )
}
export function TodayDesk({ w }: { w: Workspace }) {
  const [data, set] = useState<Data<'today'>>()
  const [filter, choose] = useState(-1)
  const [error, fail] = useState('')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let active = true
    fail('')
    w.api('dashboard/today', 'today').then(
      (next) => {
        if (active) set(next)
      },
      (e) => {
        if (active) fail(errorText(e))
      },
    )
    return () => {
      active = false
    }
  }, [w.api, revision])
  if (error)
    return (
      <p role="alert">
        {error} <button onClick={() => refresh(revision + 1)}>重试</button>
      </p>
    )
  if (!data) return <p>正在核对各岗位待办…</p>
  const all = data.groups.flatMap((g) => g.cards)
  const due = all.filter((c) => c.due_date && c.due_date.slice(0, 10) <= data.as_of).length
  return (
    <div className="money stack">
      <section className="panel ledger-head bar">
        <div>
          <small>
            {data.as_of} / {w.space} · {w.settings.store_name}
          </small>
          <h2>
            今日待办 <strong>{all.length}</strong> 项
          </h2>
        </div>
        <div className="day-count">
          <span>
            今天到期或已逾期 <b>{due}</b>
          </span>
          <span>
            需要补证 <b>{all.filter((c) => c.missing_items.length).length}</b>
          </span>
          <button onClick={() => refresh(revision + 1)}>
            <Icon name="repeat" />
            刷新
          </button>
        </div>
      </section>
      <div className="row day-filter" aria-label="岗位筛选">
        <button aria-pressed={filter === -1} onClick={() => choose(-1)}>
          全部岗位
        </button>
        {data.groups.map((g, i) => (
          <button
            key={g.role}
            disabled={!g.visible}
            aria-pressed={filter === i}
            onClick={() => choose(i)}
          >
            {g.role}
          </button>
        ))}
      </div>
      <div className={'day-grid' + (filter >= 0 ? ' focused' : '')}>
        {data.groups.map(
          (g, i) =>
            (filter < 0 || filter === i) && (
              <section key={g.role} className="panel stack day-lane">
                <div className="bar">
                  <h2>
                    <Icon name={icons[i]} />
                    {g.role}
                  </h2>
                  <span className="badge">{g.visible ? g.cards.length + ' 项' : '限权'}</span>
                </div>
                {!g.visible ? (
                  <p>当前账号无该岗位业务权限</p>
                ) : !g.cards.length ? (
                  <p>当前没有待处理事项</p>
                ) : (
                  (filter < 0 ? g.cards.slice(0, 1) : g.cards).map((c) => (
                    <article key={c.section + c.source_id} className="ledger-row stack">
                      <div className="bar">
                        <strong>{c.question}</strong>
                        <b>{c.impact ?? '影响待补'}</b>
                      </div>
                      <small
                        className={c.due_date && c.due_date.slice(0, 10) <= data.as_of ? 'due' : ''}
                      >
                        {deadline(data.as_of, c)} · {c.owner_role}
                      </small>
                      {!!c.missing_items.length && (
                        <p>
                          {c.provider} 补充{c.missing_items.join('、')}
                        </p>
                      )}
                      <div className="bar">
                        <small title={c.source_id}>
                          {c.source_label ?? '来源 #' + c.source_id.slice(0, 8)}
                        </small>
                        <button
                          className="link"
                          disabled={w.busy}
                          onClick={() => w.navigate(c.target, c)}
                        >
                          {c.action}
                          <Icon name="arrow" size={15} />
                        </button>
                      </div>
                    </article>
                  ))
                )}
                {filter < 0 && g.cards.length > 1 && (
                  <button className="quiet" onClick={() => choose(i)}>
                    查看其余 {g.cards.length - 1} 项
                  </button>
                )}
              </section>
            ),
        )}
      </div>
    </div>
  )
}
