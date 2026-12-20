import { channels, reasons, statuses, stamp, type Attempt } from './labels'
import { Icon } from './icons'
import type { Workspace } from './use-workspace'
const phases: Record<string, string> = {
  queued: '任务已受理，正在排队提交',
  submit: '已向渠道提交，正在等待回复',
  lookup: '正在查证平台回执',
  confirmed: '已收到平台发布回执',
}
function explain(row: Attempt) {
  if (row.status === 'pending_receipt' && row.phase === 'blocked')
    return '查证受阻，请运营核实授权和原回执，避免重发'
  return phases[row.phase] || reasons[row.error_code || row.phase] || '请核对平台记录后再操作'
}
export function PublishRecords({ workspace }: { workspace: Workspace }) {
  const { api, records, busy, access, run, space } = workspace
  function reconcile(row: Attempt) {
    void run(async () => {
      const result = await api('publish-attempts/' + row.attempt_id + '/reconcile', 'attempt', {})
      records.update(result)
    }, '已请求查证原发布记录，请等待回执更新。')
  }
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="records" />
          {space} 渠道发布
        </h2>
        <small>
          共 {records.items.length} 条 ·{' '}
          {records.items.filter((item) => item.status === 'pending_receipt').length} 条等待回执
        </small>
      </div>
      {records.failure && (
        <p role="alert" className="note warn">
          发布记录同步异常，当前显示可能有延迟。<button onClick={records.retry}>重试</button>
        </p>
      )}
      {!records.items.length && !records.failure && (
        <p className="empty">
          {records.ready ? '尚无发布记录，确认并提交后可在这里追踪回执。' : '正在同步发布记录…'}
        </p>
      )}
      {records.items.map((row) => {
        const channel = records.channels[row.content_version_id]
        return (
          <article key={row.attempt_id} className="record stack">
            <div className="bar">
              <div className="row">
                <h3>{channel ? channels[channel] : '直发渠道'}</h3>
                <span className={'badge ' + statuses[row.status][1]}>
                  {statuses[row.status][0]}
                </span>
              </div>
              {row.status === 'pending_receipt' && (
                <button
                  className="primary"
                  disabled={
                    busy || !access.dispatch || ['queued', 'submit', 'lookup'].includes(row.phase)
                  }
                  onClick={() => reconcile(row)}
                >
                  立即查证回执
                </button>
              )}
            </div>
            <p>{explain(row)}</p>
            {row.status === 'pending_receipt' && !access.dispatch && (
              <small>请运营或负责人查证回执。</small>
            )}
            {row.next_check_at && <small>下次核查 · {stamp(row.next_check_at)}</small>}
            <details>
              <summary>查看回执与技术详情</summary>
              <p>
                尝试编号 · {row.attempt_id}
                <br />
                内容版本 · {row.content_version_id}
                <br />
                平台对象 · {row.external_post_id || '暂无'}
                <br />
                回执凭证 · {row.receipt_ref || '暂无'}
                <br />
                渠道地址 ·{' '}
                {row.external_url &&
                /^https:\/\/(www\.facebook\.com|x\.com)\//.test(row.external_url) ? (
                  <a href={row.external_url} target="_blank" rel="noopener noreferrer">
                    查看原帖 · {row.external_url}
                  </a>
                ) : (
                  row.external_url || '暂无'
                )}
              </p>
            </details>
          </article>
        )
      })}
    </section>
  )
}
