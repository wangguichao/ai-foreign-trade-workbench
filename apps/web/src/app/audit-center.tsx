import { useEffect, useState } from 'react'
import type { Data } from '@ftw/contracts'
import { roles, stamp, reasons, statuses } from './labels'
import { Icon } from './icons'
import type { Workspace } from './use-workspace'

const actions: Record<string, string> = {
  'rights.review': '素材授权复核',
  'mock.generate': '模拟生成营销草稿',
  'ai.generate': 'AI 生成营销草稿',
  'ai.visual': 'AI 生成营销配图',
  'mock.visual': '模拟生成营销配图',
  preflight: '执行发布前预检',
  approve: '负责人确认定稿',
  'publish.queued': '提交发布任务',
  'publish.deduplicated': '拦截重复发布',
  'worker.submit': '向渠道提交内容',
  reconcile: '发起回执查证',
  'worker.lookup': '查证渠道回执',
  'worker.blocked': '拦截渠道操作',
  'approval.reset': '撤销旧版确认',
  'product.version': '保存商品版本',
  'media.upload': '上传商品素材',
  preview: '查阅素材预览',
  read: '查阅业务资料',
  request: '提交业务请求',
  catalog: '维护商品档案',
  upload: '上传商品素材',
  review: '素材授权复核',
  generate: '生成营销草稿',
  check: '执行发布前预检',
  publish: '提交发布或查证',
  audit: '查询审计记录',
}
const results: Record<string, string> = {
  ok: '已完成',
  approved: '已授权',
  revoked: '已撤销',
  pending_review: '待复核',
  passed: '已通过',
  blocked: '已拦截',
  locked: '已定稿',
  denied: '操作已拦截',
  ...Object.fromEntries(Object.entries(statuses).map(([key, value]) => [key, value[0]])),
}
export function AuditCenter({ workspace }: { workspace: Workspace }) {
  const { role, api, refreshAudit } = workspace
  const [events, setEvents] = useState<Data<'audit'>['items']>([])
  const [cursor, setCursor] = useState('')
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, warn] = useState(false)
  useEffect(() => {
    let active = true
    void api('audit-events?business=1' + (cursor ? '&cursor=' + cursor : ''), 'audit')
      .then((page) => {
        if (!active) return
        setEvents((previous) => [...previous, ...page.items])
        setNext(page.next_cursor)
      })
      .catch(() => {
        if (active) warn(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [cursor, api])
  return (
    <div className="stack">
      <section className="panel stack">
        <h2>
          <Icon name="user" />
          岗位职责与权限
        </h2>
        <div className="matrix">
          {Object.entries(roles).map(([name, description]) => (
            <div className={'note ' + (role === name ? 'ok' : '')} key={name}>
              <b>
                {name}
                {role === name ? ' · 当前' : ''}
              </b>
              <p>{description}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="panel stack">
        <div className="bar">
          <h2>
            <Icon name="audit" />
            合规操作时间线
          </h2>
          <button onClick={refreshAudit} disabled={loading}>
            刷新记录
          </button>
        </div>
        {error && (
          <p className="note warn" role="alert">
            同步失败，请刷新记录。
          </p>
        )}
        {!error && !loading && !events.length && <p>暂无合规操作记录。</p>}
        {events.map((event) => {
          const blocked = ['denied', 'blocked', 'failed'].includes(event.result)
          const denied = event.reason_code === 'scope_denied'
          return (
            <article className="timeline stack" key={event.event_id}>
              <div className="bar">
                <b>{actions[event.action] || '业务操作'}</b>
                <span
                  className={
                    'badge ' +
                    (blocked
                      ? 'bad'
                      : event.result.startsWith('pending')
                        ? 'warn'
                        : event.result === 'draft_fallback'
                          ? 'info'
                          : 'ok')
                  }
                >
                  {denied ? '权限不足已拦截' : results[event.result] || '已记录'}
                </span>
              </div>
              <small>
                {stamp(event.occurred_at)} ·{' '}
                {event.action.startsWith('worker.') ? '渠道服务' : event.role_id}
              </small>
              {event.reason_code && !denied && (
                <p>{reasons[event.reason_code] || '请联系管理员核查原因'}</p>
              )}
              <details>
                <summary>查看请求与对象编号</summary>
                <p>
                  请求 ID · {event.request_id}
                  <br />
                  对象编号 · {event.object_id || '未关联'}
                </p>
              </details>
            </article>
          )
        })}
        {loading ? (
          <p>正在读取记录…</p>
        ) : (
          next &&
          !error && (
            <button
              onClick={() => {
                setLoading(true)
                setCursor(next)
              }}
            >
              查看更多记录
            </button>
          )
        )}
      </section>
    </div>
  )
}
