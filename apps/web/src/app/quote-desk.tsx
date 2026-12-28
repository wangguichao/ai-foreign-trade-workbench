import { useState } from 'react'
import type { QuoteVersion, SupplierQuote } from '@ftw/contracts'
import { Icon } from './icons'
import { stamp } from './labels'
import { useList, type Desk, field } from './inquiry-data'
import { QuoteEditor } from './quote-editor'
import { SupplierPanel } from './supplier-panel'
import { ImpactPanel } from './quote-impact'
import { EvidenceAttachments } from './evidence-attachments'

export function QuoteDesk(desk: Desk) {
  const { workspace: w, lead } = desk
  const [sku, select] = useState(lead.product_id ?? w.product?.product_id ?? '')
  const [chosen, choose] = useState('')
  const [editing, edit] = useState<'new' | QuoteVersion>()
  const [view, show] = useState('')
  const product = w.products.find((p) => p.product_id === sku)
  const suppliers = useList(w.api, sku ? 'supplier-quotes?product_id=' + sku : '', 'supplierQuotes')
  const list = useList(w.api, 'quotes?lead_id=' + lead.lead_id, 'quotes')
  const rows = list.rows.filter((q) => q.product_id === sku)
  const current =
    rows.find((q) => q.quote_id === chosen) ??
    rows.find((q) => q.version_id === w.focus?.source_id) ??
    rows[0]
  const history = useList(
    w.api,
    current ? 'quotes/' + current.quote_id + '/versions' : '',
    'quotes',
  )
  const data = history.rows
  const v = data.find((q) => q.version_id === view) ?? data[0]
  const editable = lead.status !== 'archived'
  const error = list.error || history.error || suppliers.error
  function saved(q: QuoteVersion) {
    choose(q.quote_id)
    show('')
    edit(undefined)
    history.refresh()
    list.refresh()
    desk.refresh()
  }
  return (
    <div className="stack">
      <div className="bar desk-toolbar">
        <label>
          商品
          <select
            value={sku}
            disabled={!!lead.product_id || !!editing || w.busy}
            onChange={(e) => {
              select(e.target.value)
              choose('')
              show('')
            }}
          >
            {[...w.products, ...w.hiddenProducts].map((p) => (
              <option key={p.product_id} value={p.product_id}>
                {p.sku} · {p.name_zh}
                {p.archived ? '（归档）' : ''}
              </option>
            ))}
          </select>
        </label>
        {!!current && (
          <label>
            报价单
            <select
              value={current.quote_id}
              disabled={!!editing || w.busy}
              onChange={(e) => {
                choose(e.target.value)
                show('')
              }}
            >
              {rows.map((q) => (
                <option value={q.quote_id} key={q.quote_id}>
                  {q.quote_id.slice(0, 8)} · V{q.version_no} · {q.change_reason}
                </option>
              ))}
            </select>
          </label>
        )}
        {editable && !editing && (
          <button
            className="primary"
            disabled={w.busy || !product || suppliers.loading}
            onClick={() => edit('new')}
          >
            <Icon name="plus" />
            新建报价
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="note bad">
          {error}{' '}
          <button
            onClick={() => {
              history.refresh()
              list.refresh()
              suppliers.refresh()
            }}
          >
            重试
          </button>
        </p>
      )}
      {!product && <p className="note warn">请在商品中心建立或恢复商品后再报价。</p>}
      {sku && (
        <SupplierPanel
          key={sku}
          workspace={w}
          product={sku}
          rows={suppliers.rows}
          refresh={suppliers.refresh}
          editable={editable && !!product && !editing}
        />
      )}
      {editing && product ? (
        <QuoteEditor
          {...desk}
          product={product}
          previous={editing === 'new' ? undefined : editing}
          suppliers={suppliers.rows}
          saved={saved}
          cancel={() => edit(undefined)}
        />
      ) : list.loading || history.loading ? (
        <p>正在读取报价版本…</p>
      ) : !v ? (
        <div className="panel stack">
          <h2>报价版本与变更影响测算</h2>
          <p>还没有这款商品的报价。首版保存后，可以根据来信追加变更并对比利润。</p>
        </div>
      ) : (
        <section className="panel stack">
          <div className="bar">
            <h2>
              <Icon name="sheet" />
              报价版本与变更影响测算
            </h2>
            {v.is_current && editable && product && (
              <button disabled={w.busy || suppliers.loading} onClick={() => edit(v)}>
                <Icon name="edit" />
                基于现版发起变更
              </button>
            )}
          </div>
          <div className="tabs">
            {data.map((row) => (
              <button
                key={row.version_id}
                disabled={w.busy}
                aria-pressed={row === v}
                onClick={() => show(row.version_id)}
              >
                V{row.version_no}
                {row.is_current ? ' · 当前' : ''}
              </button>
            ))}
          </div>
          <div className="bar">
            <h3>
              V{v.version_no} · {v.change_reason}
            </h3>
            <small>
              {v.qty} 件 × ${v.unit_price_usd} · 汇率 {v.fx_rate_cny_per_usd} · 交期 {v.lead_days}{' '}
              天
            </small>
          </div>
          <ImpactPanel
            impact={v}
            previous={data.find((q) => q.version_id === v.previous_version_id)}
            fees={v.extra_fees}
            floor={v.margin_floor}
          />
          <div className="quote-evidence">
            <Evidence v={v} suppliers={suppliers.rows} zone={w.settings.default_timezone} />
            <Decision key={v.version_id} {...desk} v={v} saved={saved} />
          </div>
          <EvidenceAttachments w={w} type="quote_confirmation" id={v.version_id} />
          {v.bilingual_quote_en && (
            <div className="stack divider">
              <h3>
                {v.is_current ? '正式双语报价' : '历史双语报价'} · V{v.version_no}
              </h3>
              <div className="pair">
                <p>{v.bilingual_quote_zh}</p>
                <p lang="en">{v.bilingual_quote_en}</p>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function Decision({
  v,
  saved,
  workspace: w,
  lead,
}: Desk & { v: QuoteVersion; saved: (v: QuoteVersion) => void }) {
  const locked = v.approval_required && !v.approved_by
  const canAct = v.is_current && w.access.owner && lead.status !== 'archived'
  const status = v.production_handover_ready ? '已解锁' : v.is_current ? '待解锁' : '历史版本'
  function submit(ref?: string) {
    return w.run(async () => {
      const next = await w.api(
        'quotes/' + v.quote_id + (ref ? '/customer-confirm' : '/approve'),
        'quote',
        { expected_version_id: v.version_id, confirmation_ref: ref },
      )
      saved(next)
    })
  }
  return (
    <section className="decision stack">
      <h3>
        <Icon name="audit" />
        审批与交接{' '}
        <span className={'badge ' + (v.production_handover_ready ? 'ok' : '')}>
          生产交接单 · {status}
        </span>
      </h3>
      <button
        className="primary"
        disabled={w.busy || locked || v.cost_cny === null || !!v.missing_fees.length}
        onClick={() =>
          w.file(
            'quotes/' + v.quote_id + '/versions/' + v.version_id + '/pdf',
            'Quotation-' + v.quote_id.slice(0, 8) + '-V' + v.version_no + '.pdf',
          )
        }
      >
        <Icon name="sheet" />
        导出正式报价单 PDF
      </button>
      {v.cost_cny === null ? (
        <p>卖方费用未齐，补证后请保存为新版本。</p>
      ) : locked ? (
        <>
          <b className="risk">需负责人审批，正式双语报价尚未开放。</b>
          {canAct && (
            <button className="primary" disabled={w.busy} onClick={() => submit()}>
              批准当前报价
            </button>
          )}
        </>
      ) : (
        <>
          <p>
            {v.approved_by
              ? '负责人已批准 · ' +
                (v.approver_name ?? v.approved_by) +
                ' · ' +
                stamp(v.approved_at!, w.settings.default_timezone)
              : '本版无需额外审批'}
          </p>
          {v.confirmation_ref ? (
            <div>
              <b>书面确认 · {v.confirmation_ref}</b>
              <small>
                {v.confirmer_name ?? v.customer_confirmed_by} ·{' '}
                {stamp(v.customer_confirmed_at!, w.settings.default_timezone)}
              </small>
            </div>
          ) : canAct ? (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                const ref = field(new FormData(e.currentTarget), 'ref')
                if (ref) void submit(ref)
              }}
            >
              <label>
                客户书面确认凭证
                <input required name="ref" placeholder="邮件编号、签字回传件或原件位置" />
              </label>
              <button className="primary" disabled={w.busy}>
                登记客户书面确认
              </button>
            </form>
          ) : (
            <p>未登记客户书面确认。</p>
          )}
        </>
      )}
    </section>
  )
}
function Evidence({
  v,
  suppliers,
  zone,
}: {
  v: QuoteVersion
  suppliers: SupplierQuote[]
  zone: string
}) {
  const supplier = suppliers.find((s) => s.supplier_quote_id === v.supplier_quote_id)
  return (
    <div className="stack">
      <h3>本版依据</h3>
      {v.packing_terms && (
        <p>
          包装 · {v.packing_terms.zh} / {v.packing_terms.en}
        </p>
      )}
      {v.source_text ? (
        <div>
          <p className="verbatim">{v.source_text}</p>
          <small>客户原话 · {v.source_ref}</small>
        </div>
      ) : (
        <p>未关联来信</p>
      )}
      <small>
        {v.artwork_ref || '未附图稿'} · {v.conflict_notes || '未登记冲突单据'}
      </small>
      <details>
        <summary>核对成本、交易条件与版本记录</summary>
        <p>
          {v.product_name} · {v.sku} · 商品版本 {v.product_version_id}
        </p>
        <p>
          {v.incoterms} · {v.payment_terms} · 有效至 {v.valid_to}
        </p>
        <p>
          汇率 {v.fx_rate_cny_per_usd} · {v.fx_date} · {v.fx_source}
        </p>
        <p>
          原成本 ¥{v.base_variable_cost_cny} · 包装增量 ¥{v.packaging_delta_cny_per_unit}/件
        </p>
        {supplier && (
          <p>
            回价 · {supplier.supplier_name} · {supplier.source_ref} · ¥
            {supplier.price_per_piece_cny}/件
          </p>
        )}
        {v.extra_fees.map((f, i) => (
          <p key={i}>
            {f.label} · {f.amount === null ? '待询价' : '¥' + f.amount} ·{' '}
            {f.payer === 'seller' ? '卖方' : '买方'}
            {f.alreadyDeducted ? ' · 已扣' : ''} ·{' '}
            {{ verified: '已核实', estimated: '预估', missing: '待补' }[f.status]} · {f.owner_role}{' '}
            · {f.source_ref}
          </p>
        ))}
        <p>
          {v.created_by} · {stamp(v.created_at, zone)} · 版本 {v.version_id}
        </p>
      </details>
    </div>
  )
}
