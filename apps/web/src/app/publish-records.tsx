import { useState } from 'react'
import { editableCopy, type Content } from '@ftw/contracts'
import { channels, reasons, statuses, stamp, zones, type Attempt } from './labels'
import { Icon, Platform } from './icons'
import type { Workspace } from './use-workspace'
import { usePreview } from './use-preview'

const phases: Record<string, string> = {
  scheduled: '到期自动复核审批、素材和渠道授权。进入队列后无法取消。',
  cancelled: '已取消排期，未向渠道提交。可返回工作室重新排期。',
  queued: '任务已受理，正在排队提交',
  submit: '已向渠道提交，正在等待回复',
  lookup: '正在查证平台回执',
  confirmed: '已收到平台发布回执',
}
function historical(row: Attempt) {
  return row.receipt_ref?.startsWith('mock-')
}
function explain(row: Attempt) {
  if (historical(row)) return '历史离线记录，未对外发送。'
  if (row.status === 'pending_receipt' && row.phase === 'blocked')
    return '查证受阻，请运营核实授权和原回执，避免重发'
  return phases[row.phase] || reasons[row.error_code || row.phase] || '请核对平台记录后再操作'
}
function headline(content?: Content) {
  if (!content) return '正在读取文案…'
  const p = content.payload
  return p.channel === 'x' ? p.text.split('\n')[0] : editableCopy(p).title
}

type RecordView = { workspace: Workspace; timeZone: string }
const recordTime = (row: Attempt) => row.scheduled_for ?? row.submitted_at
function RecordCard({
  workspace,
  row,
  timeZone,
  expanded,
}: RecordView & { row: Attempt; expanded?: boolean }) {
  const { api, records, busy, access, run } = workspace
  const content = records.contents[row.content_version_id]
  const { image } = usePreview(api, content?.payload.images[0])
  function reconcile() {
    void run(async () => {
      const result = await api('publish-attempts/' + row.attempt_id + '/reconcile', 'attempt', {})
      records.update(result)
    }, '已请求查证原发布记录，请等待回执更新。')
  }
  const [label, tone] = historical(row) ? ['本地记录', 'info'] : statuses[row.status]
  return (
    <article className={'record stack record-' + tone}>
      <details open={expanded}>
        <summary>
          <div className="bar">
            <h3>
              {content ? (
                <>
                  <Platform channel={content.channel} />
                  {channels[content.channel]}
                </>
              ) : (
                '直发渠道'
              )}
            </h3>
            <span className={'badge ' + tone}>{label}</span>
          </div>
          <div className="record-brief">
            {image && <img alt="发布商品图" src={image} />}
            <div>
              <b>{headline(content)}</b>
              <small>
                {row.scheduled_for ? '排期时间' : '提交时间'} · {stamp(recordTime(row), timeZone)}
              </small>
            </div>
          </div>
          <small className="detail-toggle" />
        </summary>
        <p>{explain(row)}</p>
        {row.scheduled_for && <small>创建于 {stamp(row.submitted_at, timeZone)}</small>}
        {row.status === 'scheduled' &&
          (access.dispatch ? (
            <button
              className="cancel-schedule"
              disabled={busy}
              onClick={() => workspace.cancelAttempt(row)}
            >
              取消排期
            </button>
          ) : (
            <small>请运营或负责人取消排期。</small>
          ))}
        <p>
          尝试编号 · {row.attempt_id}
          <br />
          内容版本 · {row.content_version_id}
          <br />
          平台对象 · {row.external_post_id || '暂无'}
          <br />
          回执凭证 · {row.receipt_ref || '暂无'}
          <br />
          渠道地址 · {historical(row) ? '无外链' : row.external_url || '暂无'}
        </p>
      </details>
      {row.status === 'pending_receipt' && (
        <>
          <button
            className="primary"
            disabled={
              busy || !access.dispatch || ['queued', 'submit', 'lookup'].includes(row.phase)
            }
            onClick={reconcile}
          >
            立即查证回执
          </button>
          {!access.dispatch && <small>请运营或负责人查证回执。</small>}
          {row.next_check_at && <small>下次核查 · {stamp(row.next_check_at, timeZone)}</small>}
        </>
      )}
      {row.status === 'succeeded' &&
        row.external_url &&
        /^https:\/\/(www\.facebook\.com|x\.com)\//.test(row.external_url) && (
          <a href={row.external_url} rel="noopener noreferrer" target="_blank">
            查看原帖 ↗
          </a>
        )}
    </article>
  )
}

const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
function Calendar({ workspace, timeZone }: RecordView) {
  const [selected, select] = useState('')
  const { items, contents } = workspace.records
  const [anchorTime, setAnchorTime] = useState(() => {
    const next = items.filter((r) => r.status === 'scheduled').sort(byTime)[0]
    return next ? Date.parse(recordTime(next)) : Date.now()
  })
  const calendar = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const time = new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const today = calendar.format(new Date())
  // Anchor an ISO calendar date in UTC so the browser's time zone cannot shift a column.
  const anchor = new Date(calendar.format(anchorTime) + 'T00:00:00Z')
  const monday = anchor.getTime() - ((anchor.getUTCDay() + 6) % 7) * 86400000
  const days = weekdays.map((weekday, i) => {
    const date = new Date(monday + i * 86400000).toISOString().slice(0, 10)
    return { date, weekday, rows: [] as Attempt[] }
  })
  for (const row of [...items].sort(byTime)) {
    const date = calendar.format(new Date(recordTime(row)))
    days.find((day) => day.date === date)?.rows.push(row)
  }
  const active = items.find((row) => row.attempt_id === selected)
  function shift(next: number) {
    setAnchorTime(next ? monday + (next * 7 + 3) * 86400000 : Date.now())
    select('')
  }
  return (
    <div className="stack">
      <div className="bar">
        <h3>
          {days[0].date} — {days[6].date}
        </h3>
        <div className="row">
          <button onClick={() => shift(-1)}>上一周</button>
          <button onClick={() => shift(0)}>本周</button>
          <button onClick={() => shift(1)}>下一周</button>
        </div>
      </div>
      <div className="week">
        {days.map(({ date, weekday, rows }) => (
          <section key={date} className={date === today ? 'today' : ''}>
            <h3>
              {weekday}
              <time dateTime={date}>{date.slice(5).replace('-', '/')}</time>
            </h3>
            {rows.map((row) => {
              const content = contents[row.content_version_id]
              const [label, tone] = historical(row) ? ['本地记录', 'info'] : statuses[row.status]
              return (
                <button
                  key={row.attempt_id}
                  aria-pressed={row === active}
                  className={'slot ' + tone}
                  onClick={() => {
                    setAnchorTime(Date.parse(recordTime(row)))
                    select(row === active ? '' : row.attempt_id)
                  }}
                >
                  <span className="row">
                    {content && <Platform channel={content.channel} />}
                    {time.format(new Date(recordTime(row)))}
                  </span>
                  <b>{headline(content)}</b>
                  <small>{label}</small>
                </button>
              )
            })}
          </section>
        ))}
      </div>
      {active && (
        <RecordCard
          key={active.attempt_id}
          row={active}
          workspace={workspace}
          timeZone={timeZone}
          expanded
        />
      )}
      {!days.some((day) => day.rows.length > 0) && (
        <p className="empty">这周还没有发布记录。切换周次查看其他日期。</p>
      )}
    </div>
  )
}
function byTime(a: Attempt, b: Attempt) {
  return Date.parse(recordTime(a)) - Date.parse(recordTime(b))
}
export function PublishRecords({ workspace }: { workspace: Workspace }) {
  const { records, space } = workspace
  const [calendar, setCalendar] = useState(false)
  const [timeZone, setTimeZone] = useState(workspace.settings.default_timezone)
  return (
    <section className="panel stack history">
      <div className="bar">
        <div>
          <h2>
            <Icon name="records" />
            {space} 渠道发布
          </h2>
          <small>
            共 {records.items.length} 条 ·{' '}
            {records.items.filter((item) => item.status === 'pending_receipt').length} 条等待回执 ·
            {records.items.filter((item) => item.status === 'scheduled').length} 条定时待发
          </small>
        </div>
        <label>
          显示时区
          <select value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
            {zones(workspace.settings.default_timezone).map(({ zone, label }) => (
              <option key={zone} value={zone}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="segments" role="group" aria-label="发布视图">
          <button aria-pressed={!calendar} onClick={() => setCalendar(false)}>
            <Icon name="grid" size={16} />
            卡片视图
          </button>
          <button aria-pressed={calendar} onClick={() => setCalendar(true)}>
            <Icon name="calendar" size={16} />
            周日历视图
          </button>
        </div>
      </div>
      {records.failure && (
        <p role="alert" className="note warn">
          发布记录同步异常，当前显示可能有延迟。<button onClick={records.retry}>重试</button>
        </p>
      )}
      {calendar ? (
        <Calendar workspace={workspace} timeZone={timeZone} />
      ) : !records.items.length ? (
        <div className="empty">
          <Icon name="send" size={30} />
          <p>
            {records.ready ? '尚无发布记录，确认并提交后可在这里追踪回执。' : '正在同步发布记录…'}
          </p>
        </div>
      ) : (
        <div className="cards">
          {records.items.map((row) => (
            <RecordCard key={row.attempt_id} row={row} workspace={workspace} timeZone={timeZone} />
          ))}
        </div>
      )}
    </section>
  )
}
