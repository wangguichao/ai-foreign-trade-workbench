import { useState } from 'react'
import type { Data, QuoteVersion } from '@ftw/contracts'
import { Icon } from './icons'
import { useList } from './inquiry-data'
import { stamp } from './labels'
import { matches } from './sheet-tools'
import { EvidenceAttachments } from './evidence-attachments'
import { Field, Options, submit, digits } from './fulfillment-fields'
import type { Workspace } from './use-workspace'

type Order = Data<'order'>
type Focus = { w: Workspace; o: Order; refresh: () => void }
const types = {
  PRODUCTION_HANDOVER: '生产交接单',
  PI: 'PI 形式发票',
  CI: 'CI 商业发票',
  PL: 'PL 装箱单',
}
const stages = { production: '生产', inspection: '验货', loading: '装柜', payment: '收款' }
const status = {
  draft: '草稿',
  in_production: '生产中',
  ready_to_ship: '待放行',
  released: '已放行',
  completed: '已完成',
}

export function OrdersDesk({
  w,
  orders,
  refresh,
}: {
  w: Workspace
  orders: Order[]
  refresh: () => void
}) {
  const quotes = useList(w.api, w.access.operator ? 'quotes' : '', 'quotes')
  const [selected, select] = useState(w.focus?.focus_id ?? '')
  const [creating, create] = useState(false)
  const [query, search] = useState(''),
    [state, filter] = useState('')
  const visible = orders.filter(
    (item) => matches(query, item.order_no, item.sku) && (!state || state === item.handover_status),
  )
  const o = visible.find((item) => item.order_id === selected) ?? visible[0]
  const available = quotes.rows.filter(
    (v) =>
      v.production_handover_ready && !orders.some((item) => item.quote_version_id === v.version_id),
  )
  return (
    <>
      {quotes.error && (
        <p role="alert">
          {quotes.error} <button onClick={quotes.refresh}>重试</button>
        </p>
      )}
      <div className="bar panel f-picker">
        <div className="sheet-search">
          <input
            type="search"
            aria-label="搜索生产订单"
            placeholder="订单号或 SKU"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select aria-label="筛选订单状态" value={state} onChange={(e) => filter(e.target.value)}>
            <option value="">全部状态</option>
            {Object.entries(status).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {o ? (
          <label>
            生产订单
            <select
              value={o.order_id}
              disabled={w.busy}
              onChange={(e) => {
                select(e.target.value)
                create(false)
              }}
            >
              {visible.map((item) => (
                <option key={item.order_id} value={item.order_id}>
                  {item.order_no} · {item.product_name} · {status[item.handover_status]}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <h2>
            <Icon name="sheet" />
            {orders.length ? '暂无匹配订单' : '尚无生产订单'}
          </h2>
        )}
        {w.access.operator && (
          <div className="row">
            <small>{available.length} 份已确认报价可交接</small>
            {o && (
              <button disabled={w.busy} onClick={() => create(!creating)}>
                <Icon name={creating ? 'close' : 'plus'} />
                {creating ? '返回订单' : '从报价建单'}
              </button>
            )}
          </div>
        )}
      </div>
      {(!orders.length || creating) && w.access.operator ? (
        quotes.loading ? (
          <p>正在读取确认版…</p>
        ) : available.length ? (
          <OrderForm
            w={w}
            options={available}
            saved={(id) => {
              filter('')
              search('')
              select(id)
              create(false)
              refresh()
              quotes.refresh()
            }}
          />
        ) : (
          <div className="panel f-paper stack">
            <h2>待补客户书面确认</h2>
            <p>请负责人在最新报价中完成必要审批并登记客户书面确认号。已转单的报价不会重复列出。</p>
            <div>
              <button className="primary" onClick={() => w.navigate('quote')}>
                前往询盘与报价 <Icon name="arrow" />
              </button>
            </div>
          </div>
        )
      ) : (
        o && (
          <div className="stack" key={o.order_id}>
            <section className="panel f-summary stack">
              <div className="bar">
                <h2>
                  {o.product_name} <small>{o.sku}</small>
                </h2>
                <span className="badge ok">{status[o.handover_status]}</span>
              </div>
              <div className="f-key">
                <div>
                  <small>客户确认 · 报价 V{o.quote_version_no}</small>
                  <b>{o.confirmation_ref}</b>
                </div>
                <div>
                  <small>数量 × 美元单价</small>
                  <b>
                    {digits(o.qty)} 件 × ${o.unit_price_usd}
                  </b>
                </div>
                <div>
                  <small>确认样品</small>
                  <b>{o.sample_ref}</b>
                </div>
                <div>
                  <small>确认图稿</small>
                  <b>{o.artwork_ref}</b>
                </div>
                <div>
                  <small>约定验货方法</small>
                  <b>{o.inspection_method}</b>
                </div>
              </div>
            </section>
            <EvidenceAttachments w={w} type="order_handover" id={o.order_id} expanded />
            <div className="f-columns">
              <DocumentDesk o={o} w={w} />
              <div className="stack">
                <Milestones w={w} o={o} refresh={refresh} />
                <Release w={w} o={o} refresh={refresh} />
              </div>
            </div>
          </div>
        )
      )}
    </>
  )
}

function OrderForm({
  w,
  options,
  saved,
}: {
  w: Workspace
  options: QuoteVersion[]
  saved: (id: string) => void
}) {
  const [version, select] = useState('')
  const v = options.find((item) => item.version_id === version) ?? options[0]
  return (
    <form
      className="panel stack"
      onSubmit={submit(w, async (data) => {
        const o = await w.api('orders', 'order', { ...data, order_no: data.order_no || undefined })
        saved(o.order_id)
        w.tell('订单与首版生产交接单已生成')
      })}
    >
      <h2>从确认版转生产</h2>
      <label>
        书面确认报价
        <select
          name="quote_version_id"
          value={v.version_id}
          onChange={(e) => select(e.target.value)}
        >
          {options.map((q) => (
            <option key={q.version_id} value={q.version_id}>
              {q.sku} · V{q.version_no} · {q.confirmation_ref} · {digits(q.qty)} 件
            </option>
          ))}
        </select>
      </label>
      <div key={v.version_id} className="f-fields">
        <Field label="订单号" name="order_no" optional hint="留空自动生成" />
        <Field label="确认样品版本" name="sample_ref" />
        <Field
          label="确认图稿版本"
          name="artwork_ref"
          initial={v.artwork_ref ?? ''}
          locked={!!v.artwork_ref}
        />
        <Field label="双方验货方法" name="inspection_method" />
      </div>
      <div className="bar">
        <p>
          {v.product_name} · USD {v.unit_price_usd} / 件 · {v.incoterms} · 交期 {v.lead_days} 天
        </p>
        <button className="primary" disabled={w.busy}>
          转生产并生成交接单
        </button>
      </div>
    </form>
  )
}

function DocumentDesk({ w, o }: Pick<Focus, 'w' | 'o'>) {
  const path = 'orders/' + o.order_id + '/documents'
  const list = useList(w.api, path, 'documents')
  const [type, choose] = useState<Data<'document'>['doc_type']>('PRODUCTION_HANDOVER')
  const [version, select] = useState('')
  const versions = list.rows
    .filter((d) => d.doc_type === type)
    .sort((a, b) => b.version_no - a.version_no)
  const d = versions.find((doc) => doc.version_id === version) ?? versions[0],
    p = d?.payload
  return (
    <section className="stack panel">
      <div className="bar">
        <h2>
          <Icon name="sheet" />
          生产单证
        </h2>
        <small>草稿 · 保留每次生成的快照</small>
      </div>
      <div className="f-doc-tabs">
        {(Object.keys(types) as (keyof typeof types)[]).map((k) => (
          <button
            key={k}
            aria-pressed={type === k}
            disabled={w.busy}
            onClick={() => {
              choose(k)
              select('')
            }}
          >
            {types[k]}
          </button>
        ))}
      </div>
      {list.error ? (
        <p role="alert">
          {list.error}
          <button onClick={list.refresh}>重试</button>
        </p>
      ) : list.loading ? (
        <p>正在读取单证…</p>
      ) : d ? (
        <article className="f-paper stack">
          <div className="bar">
            <h2>{types[type]}</h2>
            <button
              className="primary"
              disabled={w.busy}
              onClick={() =>
                w.file(
                  path + '/' + d.version_id + '/pdf',
                  type + '-' + p.order_no + '-V' + d.version_no + '.pdf',
                )
              }
            >
              <Icon name="sheet" />
              导出 PDF
            </button>
          </div>
          <div className="bar">
            <b>
              {p.order_no} / {p.sku}
            </b>
            <select
              aria-label="单证版本"
              value={d.version_id}
              onChange={(e) => select(e.target.value)}
            >
              {versions.map((doc) => (
                <option key={doc.version_id} value={doc.version_id}>
                  V{doc.version_no} ·{' '}
                  {doc.version_no === versions[0].version_no ? '最新版' : '历史版'}
                </option>
              ))}
            </select>
          </div>
          <small>{stamp(d.created_at, w.settings.default_timezone)}</small>
          <div className="f-doc-line">
            <b>{p.product_name}</b>
            <strong>{digits(p.qty)} 件</strong>
          </div>
          {p.total_usd && (
            <div className="bar">
              <span>USD {p.unit_price_usd} / 件</span>
              <b>合计 USD {digits(p.total_usd)}</b>
            </div>
          )}
          <dl className="f-defs">
            <dt>包装约定</dt>
            <dd>
              {p.packing_terms?.zh ?? '待业务补证'}
              <small>{p.packing_terms?.en}</small>
            </dd>
            <dt>交货条件</dt>
            <dd>
              {p.incoterms} · {p.lead_days} 天
            </dd>
            {p.total_usd && (
              <>
                <dt>付款条件</dt>
                <dd>{p.payment_terms}</dd>
              </>
            )}
            <dt>样品与图稿</dt>
            <dd>
              {p.sample_ref} · {p.artwork_ref}
            </dd>
            <dt>验货方法</dt>
            <dd>{p.inspection_method}</dd>
            <dt>客户书面确认</dt>
            <dd>
              {p.confirmation_ref} · 报价 V{p.quote_version_no}
            </dd>
            {p.note && (
              <>
                <dt>版本说明</dt>
                <dd>{p.note}</dd>
              </>
            )}
          </dl>
          <details>
            <summary>核对来源与版本指纹</summary>
            <p>
              源报价 {p.quote_version_id}
              <br />
              客户确认登记人 {p.customer_confirmed_by} ·{' '}
              {stamp(p.customer_confirmed_at, w.settings.default_timezone)}
              <br />
              制单人 {d.created_by}
              <br />
              前版 {d.previous_version_id ?? '首版'}
              <br />
              本版 {d.version_id}
              <br />
              SHA-256 {d.snapshot_hash}
            </p>
          </details>
        </article>
      ) : (
        <p className="note">尚未生成{types[type]}，将从订单绑定的确认版提取资料。</p>
      )}
      <form
        key={type}
        className="row f-inline"
        onSubmit={submit(w, async ({ note }, form) => {
          const doc = await w.api(path, 'document', { doc_type: type, note: note || null })
          form.reset()
          select(doc.version_id)
          list.refresh()
          w.tell('单证已追加 V' + doc.version_no)
        })}
      >
        <input
          aria-label="版本说明"
          name="note"
          placeholder="版本说明或补充装箱信息（选填）"
          maxLength={240}
        />
        <button disabled={w.busy || list.loading} className="primary">
          <Icon name="plus" />
          生成{types[type]}
        </button>
      </form>
    </section>
  )
}

function Milestones({ w, o, refresh }: Focus) {
  const path = 'orders/' + o.order_id + '/milestones'
  const rows = o.milestones
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="calendar" />
          交付里程碑
        </h2>
        <span className="badge ok">
          已签收 {rows.filter((m) => m.status === 'accepted').length} / {rows.length}
        </span>
      </div>
      {!rows.length && <p>安排生产、验货、装柜和收款节点，由指定岗位凭证签收。</p>}
      {rows.map((m) => (
        <div key={m.milestone_id} className="f-step stack">
          <div className="bar">
            <strong>
              {stages[m.milestone_type]} · {m.due_date}
            </strong>
            <span className={'badge ' + (m.accepted_at ? 'ok' : 'warn')}>
              {m.acceptor_role} · {m.accepted_at ? '已签收' : '待签收'}
            </span>
          </div>
          <EvidenceAttachments w={w} type="order_milestone" id={m.milestone_id} />
          {m.accepted_at ? (
            <small>
              {m.evidence_ref} · {stamp(m.accepted_at, w.settings.default_timezone)} ·{' '}
              <span title={m.accepted_by ?? undefined}>{m.acceptor_name ?? m.accepted_by}</span>
            </small>
          ) : (
            m.acceptor_role === w.role && (
              <form
                className="row f-inline"
                onSubmit={submit(w, async (data) => {
                  await w.api(path + '/' + m.milestone_id + '/accept', 'milestone', data)
                  refresh()
                  w.tell('交付节点已签收')
                })}
              >
                <input
                  required
                  name="evidence_ref"
                  maxLength={240}
                  aria-label="签收凭证"
                  placeholder="验收单或回单编号"
                />
                <button disabled={w.busy}>签收</button>
              </form>
            )
          )}
        </div>
      ))}
      {w.access.operator && (
        <details>
          <summary>＋ 安排里程碑</summary>
          <form
            className="f-fields"
            onSubmit={submit(w, async (data, form) => {
              await w.api(path, 'milestone', data)
              form.reset()
              form.closest('details')?.removeAttribute('open')
              refresh()
              w.tell('已登记交付节点')
            })}
          >
            <label>
              交付节点
              <select name="milestone_type">
                <Options labels={o.shipment_released_at ? { payment: '收款' } : stages} />
              </select>
            </label>
            <Field label="截止日期" name="due_date" type="date" />
            <label>
              验收岗位
              <select name="acceptor_role">
                <option>负责人</option>
                <option>运营</option>
                <option>资料员</option>
              </select>
            </label>
            <button disabled={w.busy}>保存里程碑</button>
          </form>
        </details>
      )}
    </section>
  )
}

function Release({ w, o, refresh }: Focus) {
  const pending = o.milestones.some((m) => m.milestone_type !== 'payment' && m.status === 'pending')
  return (
    <section className="panel stack">
      <h2>
        <Icon name="audit" />
        发货放行
      </h2>
      {o.shipment_released_at ? (
        <div className="note ok">
          <b>负责人已放行 · {stamp(o.shipment_released_at, w.settings.default_timezone)}</b>
          <p>{o.shipment_release_note}</p>
          <small title={o.shipment_released_by ?? undefined}>
            放行人 {o.releaser_name ?? o.shipment_released_by}
          </small>
        </div>
      ) : !w.access.owner ? (
        <p>仅负责人可以确认发货放行。</p>
      ) : (
        <form
          className="stack"
          onSubmit={submit(w, async (data) => {
            await w.api('orders/' + o.order_id + '/release-shipment', 'order', data)
            refresh()
            w.tell('发货已放行，可关联发运批次')
          })}
        >
          {pending && <p className="note warn">请先完成生产、验货及装柜节点签收。</p>}
          <Field label="负责人放行说明" name="shipment_release_note" hint="记录核对结果及依据" />
          <label>
            <input required type="checkbox" />
            我已核对样品、图稿、验货约定及单证
          </label>
          <button className="primary" disabled={w.busy || pending}>
            确认发货放行
          </button>
        </form>
      )}
    </section>
  )
}
