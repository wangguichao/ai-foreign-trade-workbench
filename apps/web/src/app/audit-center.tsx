import { useEffect, useState } from 'react'
import type { Data } from '@ftw/contracts'
import { roles, stamp, reasons, statuses } from './labels'
import { Icon } from './icons'
import type { Workspace } from './use-workspace'

const actions: Record<string, string> = {
  document: '访问订单与单证',
  fulfillment: '访问仓配与索赔',
  'order.read': '查阅订单',
  'order.create': '登记订单与交付节点',
  'document.read': '查阅单证',
  'document.version': '追加单证版本',
  'milestone.create': '登记交付节点',
  'milestone.accept': '签收交付节点',
  'shipment.release': '确认发货放行',
  'batch.read': '查阅发运批次',
  'batch.create': '登记发运批次',
  'custody.read': '查阅交接记录',
  'custody.record': '登记交接回执',
  'custody.duplicate': '重复回执去重',
  'stock.read': '核对五态库存',
  'stock.move': '库存记账',
  'stock.duplicate': '库存流水去重',
  'claim.read': '查阅索赔',
  'claim.create': '确认短少与待检',
  'claim.requested': '登记索赔申请',
  'claim.approved': '登记索赔批复',
  'claim.received': '核销赔付流水',
  'retrospective.read': '查阅历史损失',
  'retrospective.create': '记录整改决定',
  inquiry: '访问询盘与沟通',
  quote: '访问比价与报价',
  'source.record': '登记回流来源',
  'source.read': '查看回流来源',
  'source.duplicate': '回流事件去重',
  'lead.read': '查看询盘',
  'lead.create': '登记线索',
  'lead.merge': '人工合并线索',
  'lead.verify': '核实三方主体',
  'lead.duplicate': '线索去重',
  'message.read': '查阅往来记录',
  'message.create': '登记沟通',
  'message.analyze': '分析来信并起草回复',
  'message.approve': '确认外发回复',
  'message.export': '导出已确认回复',
  'message.sent': '登记人工发送',
  'supplier.create': '登记供应商回价',
  'supplier.read': '查阅比价',
  'quote.read': '查询报价',
  'quote.history': '查阅历史报价',
  'quote.version': '保存报价版本',
  'quote.approve': '审批报价',
  'quote.confirm': '登记客户书面确认',
  'content.revise': '人工微调营销文案',
  'rights.review': '素材授权复核',
  'auth.login': '登录',
  'auth.logout': '退出登录',
  'auth.password': '修改密码',
  'user.create': '新增成员',
  'user.status': '调整成员状态',
  'settings.update': '更新店铺设置',
  'connector.configure': '配置渠道',
  'connector.test': '测试渠道',
  'media.download': '下载高清图',
  'media.archive': '素材归档管理',
  'product.archive': '商品归档管理',
  'product.extract': '提取商品建档草稿',
  'mock.generate': '本地生成营销草稿',
  'ai.generate': 'AI 生成营销草稿',
  'ai.visual': 'AI 生成营销配图',
  'mock.visual': '本地生成营销配图',
  preflight: '执行发布前预检',
  approve: '负责人确认定稿',
  'publish.queued': '提交发布任务',
  'publish.scheduled': '预约定时发布',
  'publish.cancelled': '取消定时排期',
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
  matched: '匹配成功',
  unverified: '待核实',
  conflict: '来源冲突',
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
