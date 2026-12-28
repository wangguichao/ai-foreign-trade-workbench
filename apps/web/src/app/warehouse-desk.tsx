import { useEffect, useState } from 'react'
import type { Data } from '@ftw/contracts'
import { Icon } from './icons'
import { stamp } from './labels'
import { errorText } from './api'
import { useList } from './inquiry-data'
import { matches, SheetTools } from './sheet-tools'
import { Field, Options, submit, digits } from './fulfillment-fields'
import { ClaimDesk, History } from './claim-desk'
import { EvidenceAttachments } from './evidence-attachments'
import type { Workspace } from './use-workspace'

type Batch = Data<'batch'>
type Props = { w: Workspace; orders: Data<'order'>[] }
const modes = {
  direct_warehouse: '自营海外仓',
  full_managed: '全托管',
  semi_managed: '半托管',
  creator_distribution: '达人分销',
  dropship: '一件代发',
}
const nodes = {
  dispatched: '发货箱单',
  forwarder_handed: '货代交接',
  warehouse_received: '仓库签收',
  listed: '首批上架',
}
const states = {
  in_transit: '在途',
  pending_putaway: '待上架',
  sellable: '可售',
  frozen: '冻结',
  return_inspection: '退件待检',
}
const stateKeys = Object.keys(states) as (keyof typeof states)[]
const nodeKeys = Object.keys(nodes) as (keyof typeof nodes)[]

export function WarehouseDesk({ w, orders }: Props) {
  const list = useList(w.api, 'batches', 'batches')
  const [selected, select] = useState(w.focus?.focus_id ?? '')
  const [creating, create] = useState(false)
  const [query, search] = useState(''),
    [mode, filter] = useState('')
  const visible = list.rows.filter(
    (item) =>
      matches(query, item.batch_no, item.warehouse_name, item.sku, item.order_no) &&
      (!mode || mode === item.channel_mode),
  )
  const b = visible.find((row) => row.batch_id === selected) ?? visible[0]
  if (list.error)
    return (
      <p role="alert">
        {list.error} <button onClick={list.refresh}>重试</button>
      </p>
    )
  if (list.loading) return <p>正在加载发运批次…</p>
  if (!list.rows.length || creating)
    return (
      <BatchForm
        w={w}
        orders={orders.filter((o) => o.shipment_released_at)}
        cancel={b ? () => create(false) : undefined}
        saved={(id) => {
          search('')
          filter('')
          select(id)
          create(false)
          list.refresh()
        }}
      />
    )
  return (
    <>
      <div className="panel stack f-picker">
        <div className="sheet-search">
          <input
            type="search"
            aria-label="搜索发运批次"
            placeholder="批次号、仓库、订单号或 SKU"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select value={mode} aria-label="筛选仓配模式" onChange={(e) => filter(e.target.value)}>
            <option value="">全部模式</option>
            {Object.entries(modes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {!b ? (
          <small>暂无匹配批次</small>
        ) : (
          <>
            <div className="bar">
              <label>
                发运批次
                <select
                  disabled={w.busy}
                  value={b.batch_id}
                  onChange={(e) => select(e.target.value)}
                >
                  {visible.map((item) => (
                    <option key={item.batch_id} value={item.batch_id}>
                      {item.batch_no} · {item.warehouse_name} · {modes[item.channel_mode]} ·{' '}
                      {item.responsible_party} · {item.bill_availability}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={w.busy} onClick={() => create(true)}>
                <Icon name="plus" />
                新建批次
              </button>
            </div>
            <div className="bar">
              <div className="row">
                <span className="badge ok">{modes[b.channel_mode]}</span>
                <b>
                  {b.sku} · {digits(b.sent_qty)} 件 / {b.carton_count} 箱
                </b>
                <span>
                  {b.carrier_name} · {b.tracking_no}
                </span>
              </div>
              <small>
                {b.order_no ?? '独立零售批次'} · 责任方 {b.responsible_party} · 账单{' '}
                {b.bill_availability}
              </small>
            </div>
          </>
        )}
      </div>
      {b && <BatchDetail key={b.batch_id} w={w} b={b} />}
    </>
  )
}

function BatchForm({
  w,
  orders,
  cancel,
  saved,
}: Props & { cancel?: () => void; saved: (id: string) => void }) {
  const [order, choose] = useState('')
  const bound = orders.find((o) => o.order_id === order)
  return (
    <form
      className="stack panel"
      onSubmit={submit(w, async (data) => {
        const b = await w.api('batches', 'batch', {
          ...data,
          order_id: order || null,
          product_id: bound?.product_id ?? data.product_id,
          sent_qty: Number(data.sent_qty),
          carton_count: Number(data.carton_count),
        })
        saved(b.batch_id)
        w.tell('发运批次已建立，请登记交接回执')
      })}
    >
      <div className="bar">
        <h2>
          <Icon name="truck" />
          新建发运批次
        </h2>
        {cancel && (
          <button type="button" onClick={cancel}>
            返回批次
          </button>
        )}
      </div>
      <div className="f-fields f-wide">
        <Field name="batch_no" label="批次号" />
        <label>
          关联已放行订单
          <select name="order_id" value={order} onChange={(e) => choose(e.target.value)}>
            <option value="">独立零售批次</option>
            {orders.map((o) => (
              <option key={o.order_id} value={o.order_id}>
                {o.order_no} · {o.sku}
              </option>
            ))}
          </select>
        </label>
        {bound ? (
          <label>
            商品
            <input readOnly value={bound.sku + ' · ' + bound.product_name} />
          </label>
        ) : (
          <label>
            商品
            <select name="product_id" required>
              {w.products.map((p) => (
                <option key={p.product_id} value={p.product_id}>
                  {p.sku} · {p.name_zh}
                </option>
              ))}
            </select>
          </label>
        )}
        <Field name="warehouse_name" label="仓库" />
        <label>
          履约模式
          <select name="channel_mode">
            <Options labels={modes} />
          </select>
        </label>
        <Field name="responsible_party" label="责任方" />
        <Field name="bill_availability" label="账单可得状态" />
        <Field name="unit_cost_cny" label="采购单价（元 / 件）" type="money" />
        <Field name="sent_qty" label="发货数量（件）" type="number" />
        <Field name="carton_count" label="箱数" type="number" />
        <Field name="packaging_spec" label="包装规格" />
        <Field name="carrier_name" label="承运人" />
        <Field name="tracking_no" label="运单号" />
      </div>
      <div>
        <button className="primary" disabled={w.busy}>
          保存发运批次
        </button>
      </div>
    </form>
  )
}

type Detail = { w: Workspace; b: Batch; refresh: () => void }
function BatchDetail({ w, b }: Omit<Detail, 'refresh'>) {
  const path = 'batches/' + b.batch_id
  const receipts = useList(w.api, path + '/custody', 'custodyEvents')
  const claims = useList(w.api, 'claims', 'claims')
  const [data, set] = useState<{ stock: Data<'stock'>; history: Data<'retrospective'> }>()
  const [revision, reload] = useState(0)
  const [failure, fail] = useState('')
  useEffect(() => {
    let active = true
    void Promise.all([
      w.api(path + '/stock', 'stock'),
      w.api('fulfillment/retrospective', 'retrospective'),
    ])
      .then(([stock, history]) => {
        if (active) {
          set({ stock, history })
          fail('')
        }
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
    }
  }, [path, w.api, revision])
  function refresh() {
    receipts.refresh()
    claims.refresh()
    reload((n) => n + 1)
  }
  const error = receipts.error || claims.error || failure
  if (error)
    return (
      <p role="alert">
        {error} <button onClick={refresh}>重试</button>
      </p>
    )
  if (!data || claims.loading || receipts.loading) return <p>正在核对库存账本…</p>
  const props = { w, b, refresh }
  const claim = claims.rows.find((c) => c.batch_id === b.batch_id)
  return (
    <>
      <Custody {...props} rows={receipts.rows} locked={!!claim} />
      <Stock {...props} stock={data.stock} />
      <div className="f-columns">
        <ClaimDesk
          {...props}
          claim={claim}
          stock={data.stock}
          complete={nodeKeys.every((n) => receipts.rows.some((r) => r.node_type === n))}
        />
        <History {...props} claimed={!!claim} history={data.history} />
      </div>
    </>
  )
}

function Custody({
  w,
  b,
  refresh,
  rows,
  locked,
}: Detail & { rows: Data<'custody'>[]; locked: boolean }) {
  const next = nodeKeys.find((k) => !rows.some((e) => e.node_type === k)) ?? 'listed'
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="truck" />
          四节点交接
        </h2>
        <small>相同节点与回执号仅入账一次，内容冲突须核实</small>
      </div>
      <SheetTools
        w={w}
        path={'batches/' + b.batch_id + '/custody'}
        refresh={refresh}
        editable={!locked}
      />
      <ol className="f-route">
        {nodeKeys.map((key, i) => {
          const events = rows.filter((r) => r.node_type === key)
          return (
            <li key={key} data-done={!!events.length}>
              <div>
                <span>{events.length ? <Icon name="check" size={15} /> : i + 1}</span>
                <b>{nodes[key]}</b>
              </div>
              <strong>
                {events.length ? digits(events.reduce((n, r) => n + r.qty, 0)) + ' 件' : '待补回执'}
              </strong>
              {events.map((r) => (
                <details key={r.event_id}>
                  <summary>{r.external_ref}</summary>
                  <small>
                    {r.qty} {r.unit} · {stamp(r.occurred_at, w.settings.default_timezone)}
                    <br />
                    箱号 {r.carton_no ?? '待补'} · {r.weight_kg ? r.weight_kg + ' kg' : '重量待补'}
                    <br />
                    {r.evidence_ref} {r.note}
                  </small>
                  <EvidenceAttachments w={w} type="custody_event" id={r.event_id} />
                </details>
              ))}
            </li>
          )
        })}
      </ol>
      {!locked && (
        <details>
          <summary>＋ 登记交接回执</summary>
          <form
            key={next}
            className="f-fields f-wide"
            onSubmit={submit(w, async (data, form) => {
              const result = await w.api('batches/' + b.batch_id + '/custody', 'custody', {
                ...data,
                qty: Number(data.qty),
                unit: '件',
                occurred_at: new Date(data.occurred_at).toISOString(),
                weight_kg: data.weight_kg || null,
                carton_no: data.carton_no || null,
                note: data.note || null,
              })
              if (result.duplicate) w.tell('重复回执已识别，库存未增加')
              else {
                refresh()
                w.tell('回执已登记并核对库存')
              }
              form.closest('details')?.removeAttribute('open')
            })}
          >
            <label>
              节点
              <select name="node_type" defaultValue={next}>
                <Options labels={nodes} />
              </select>
            </label>
            <Field name="external_ref" label="外部回执号" />
            <Field name="qty" label="数量（件）" type="number" max={b.sent_qty} />
            <Field name="occurred_at" label="发生时间（本机时区）" type="datetime-local" />
            <Field name="carton_no" label="箱号（选填）" optional />
            <Field name="weight_kg" label="重量（kg，选填）" type="money" optional />
            <Field name="evidence_ref" label="原始凭证" />
            <Field name="note" label="备注（选填）" optional />
            <button className="primary" disabled={w.busy}>
              保存回执
            </button>
          </form>
        </details>
      )}
    </section>
  )
}

function Stock({ w, b, refresh, stock: s }: Detail & { stock: Data<'stock'> }) {
  const [from, select] = useState<keyof typeof states>('sellable')
  const pre = from === 'in_transit' || from === 'pending_putaway'
  return (
    <section className="panel f-summary stack">
      <div className="bar">
        <h2>
          五态库存分账 <small>单位 · 件</small>
        </h2>
        <span className="badge">
          {s.reconciled ? '账本已平衡' : '待核对'} {digits(s.total)} 库存 ＋{' '}
          {s.confirmed_missing_qty} 短少 ＝ {digits(s.dispatched_qty)} 已发
        </span>
      </div>
      <div className="f-key">
        {stateKeys.map((k) => (
          <div key={k} className={k}>
            <small>{states[k]}</small>
            <strong>{digits(s.balances[k])}</strong>
          </div>
        ))}
      </div>
      <div className="bar">
        <span className="f-caution">冻结与退件待检均不计入可售，检验后凭结论转出。</span>
        <div className="row">
          <button onClick={() => document.getElementById('stock-log')?.toggleAttribute('open')}>
            对账明细
          </button>
          <button onClick={() => document.getElementById('stock-move')?.toggleAttribute('open')}>
            <Icon name="repeat" size={15} />
            库存流转
          </button>
        </div>
      </div>
      <details id="stock-log" className="f-fold">
        <summary>收起账本</summary>
        {s.entries.map((e) => (
          <div key={e.entry_id} className="bar f-line">
            <b>
              {e.from_state ? states[e.from_state] : '发货'} → {states[e.to_state]} ·{' '}
              {digits(e.qty)} 件
            </b>
            <small>
              {e.reason} · {e.evidence_ref} · {stamp(e.created_at, w.settings.default_timezone)}
            </small>
          </div>
        ))}
        {!!s.confirmed_missing_qty && (
          <div>
            确认短少扣出 · 在途 {s.missing_from_transit} 件，待上架 {s.missing_from_pending} 件
          </div>
        )}
      </details>
      <details id="stock-move" className="f-fold">
        <summary>收起流转单</summary>
        <form
          className="f-fields f-wide"
          onSubmit={submit(w, async (data, form) => {
            const entry = await w.api('batches/' + b.batch_id + '/stock-moves', 'entry', {
              ...data,
              qty: Number(data.qty),
            })
            form.reset()
            select('sellable')
            form.closest('details')?.removeAttribute('open')
            refresh()
            w.tell(entry.duplicate ? '相同流水已记账，库存未变' : '库存流转已记账')
          })}
        >
          <label>
            转出状态
            <select
              name="from_state"
              value={from}
              onChange={(e) => select(e.target.value as typeof from)}
            >
              <Options labels={states} />
            </select>
          </label>
          <label>
            转入状态
            <select key={from} name="to_state">
              {stateKeys
                .filter(
                  (k) =>
                    k !== from &&
                    (pre
                      ? k === 'return_inspection'
                      : !['in_transit', 'pending_putaway'].includes(k)),
                )
                .map((k) => (
                  <option key={k} value={k}>
                    {states[k]}
                  </option>
                ))}
            </select>
          </label>
          <Field name="qty" label="流转数量（件）" type="number" max={s.balances[from]} />
          <Field name="reason" label="原因或检验结论" />
          <Field name="evidence_ref" label="流转凭证" />
          <Field name="idempotency_key" label="唯一流水号" hint="重试沿用同一编号" />
          <button className="primary" disabled={w.busy}>
            确认流转
          </button>
        </form>
      </details>
    </section>
  )
}
