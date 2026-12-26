import { useState } from 'react'
import {
  QuoteInput,
  type Product,
  type QuoteVersion,
  type ExtraFee,
  type SupplierQuote,
} from '@ftw/contracts'
import { quoteImpact } from '../../../../packages/calculation/src'
import { Icon } from './icons'
import { type Desk, useList, today } from './inquiry-data'
import { ImpactPanel } from './quote-impact'

type Props = Desk & {
  product: Product
  previous?: QuoteVersion
  suppliers: SupplierQuote[]
  cancel: () => void
  saved: (q: QuoteVersion) => void
}
const amountFields = [
  ['qty', '数量（件）'],
  ['unit_price_usd', '美元单价'],
  ['fx_rate_cny_per_usd', '汇率（元 / 美元）'],
  ['base_variable_cost_cny', '原变动成本（元 / 单）'],
  ['packaging_delta_cny_per_unit', '包装增量（元 / 件）'],
  ['margin_floor', '利润率底线（0.15 即 15%）'],
] as const
const emptyFee: ExtraFee = {
  label: '',
  amount: null,
  payer: 'seller',
  owner_role: '',
  source_ref: '',
  status: 'missing',
}

export function QuoteEditor({
  workspace: w,
  lead,
  product,
  previous: p,
  suppliers,
  saved,
  cancel,
}: Props) {
  const messages = useList(w.api, 'leads/' + lead.lead_id + '/messages', 'messages')
  const [values, set] = useState({
    qty: p?.qty ?? '',
    unit_price_usd: p?.unit_price_usd ?? '',
    fx_rate_cny_per_usd: p?.fx_rate_cny_per_usd ?? '',
    base_variable_cost_cny: p?.base_variable_cost_cny ?? '',
    packaging_delta_cny_per_unit: p?.packaging_delta_cny_per_unit ?? '0',
    margin_floor: p?.margin_floor ?? '0.15',
    lead_days: p?.lead_days.toString() ?? '',
    extra_fees: p?.extra_fees ?? [],
  })
  function update(i: number, patch: Partial<ExtraFee>) {
    set({
      ...values,
      extra_fees: values.extra_fees.map((f, n) => (i === n ? { ...f, ...patch } : f)),
    })
  }
  const terms = { ...values, lead_days: Number(values.lead_days) }
  const valid =
    amountFields.every(([k]) => QuoteInput.shape[k].safeParse(values[k]).success) &&
    !!values.lead_days &&
    QuoteInput.shape.lead_days.safeParse(terms.lead_days).success &&
    values.extra_fees.every(
      (f) =>
        f.amount === null || QuoteInput.shape.base_variable_cost_cny.safeParse(f.amount).success,
    )
  const impact = valid ? quoteImpact(terms, p) : null
  const [invalid, error] = useState('')
  return (
    <form
      className="panel stack quote-editor"
      onSubmit={(e) => {
        e.preventDefault()
        const { packing_zh, packing_en, ...f } = Object.fromEntries(new FormData(e.currentTarget))
        const data = QuoteInput.safeParse({
          ...f,
          ...terms,
          lead_id: lead.lead_id,
          product_id: product.product_id,
          product_version_id: product.version_id,
          artwork_ref: f.artwork_ref || null,
          packing_terms: packing_zh || packing_en ? { zh: packing_zh, en: packing_en } : null,
          conflict_notes: f.conflict_notes || null,
          source_message_id: f.source_message_id || null,
          supplier_quote_id: f.supplier_quote_id || null,
        })
        if (!data.success) {
          const key = data.error.issues[0].path[0]
          error(
            key === 'packing_terms'
              ? '请同时填写对客包装要求的中英文版本，或将两项均留空。'
              : key === 'extra_fees'
                ? '请补齐费用名称、责任人和凭证，金额未知时留空。'
                : '请核对必填项、日期和数字格式，金额最多保留八位小数。',
          )
          return
        }
        error('')
        void w.run(async () => {
          const row = await w.api(
            p ? 'quotes/' + p.quote_id + '/versions' : 'quotes',
            'quote',
            p ? { ...data.data, expected_version_id: p.version_id } : data.data,
          )
          saved(row)
        })
      }}
    >
      <div className="bar">
        <h2>
          <Icon name="edit" />
          {p ? '变更 V' + p.version_no + ' 报价' : '新建报价'} · {product.sku}
        </h2>
        <button type="button" className="quiet" disabled={w.busy} onClick={cancel}>
          取消
        </button>
      </div>
      {p && (
        <p className="note">
          保存将追加新版本，审批与客户书面确认需重新登记。请核对本次商品版本 V{product.version_no}。
        </p>
      )}
      <div className="pair">
        <label>
          客户变更原话
          <select name="source_message_id">
            <option value="">无关联来信</option>
            {messages.rows
              .filter((m) => m.direction === 'inbound')
              .map((m) => (
                <option key={m.message_id} value={m.message_id}>
                  {m.source_ref} · {m.original_text.slice(0, 100)}
                </option>
              ))}
          </select>
        </label>
        <label>
          采购回价依据
          <select name="supplier_quote_id" defaultValue={p?.supplier_quote_id ?? ''}>
            <option value="">不引用回价</option>
            {suppliers.map((s) => (
              <option key={s.supplier_quote_id} value={s.supplier_quote_id}>
                {s.supplier_name} · ¥{s.price_per_piece_cny}/件 · {s.source_ref}
              </option>
            ))}
          </select>
        </label>
      </div>
      {messages.error && <p role="alert">{messages.error}</p>}
      <label>
        报价或变更原因
        <input
          required
          name="change_reason"
          placeholder={p ? '如改用单件彩盒，并提前交付' : '首次报价依据'}
        />
      </label>
      <div className="form-grid">
        {amountFields.map(([k, title]) => (
          <label key={k}>
            {title}
            <input
              inputMode={k === 'qty' ? 'numeric' : 'decimal'}
              required
              value={values[k]}
              onChange={(e) => set({ ...values, [k]: e.target.value })}
            />
          </label>
        ))}
        <label>
          汇率来源
          <input required name="fx_source" defaultValue={p?.fx_source} />
        </label>
        <label>
          汇率日期
          <input
            required
            type="date"
            name="fx_date"
            defaultValue={p?.fx_date ?? today(w.settings.default_timezone)}
          />
        </label>
        <label>
          交期（天）
          <input
            required
            type="number"
            min="0"
            value={values.lead_days}
            onChange={(e) => set({ ...values, lead_days: e.target.value })}
          />
        </label>
        <label>
          贸易术语与地点
          <input required name="incoterms" defaultValue={p?.incoterms} placeholder="FOB Shanghai" />
        </label>
        <label>
          付款条件
          <input
            required
            name="payment_terms"
            defaultValue={p?.payment_terms}
            placeholder="请填写对客约定"
          />
        </label>
        <label>
          报价有效期
          <input required type="date" name="valid_to" defaultValue={p?.valid_to} />
        </label>
      </div>
      <div className="pair">
        <label>
          图稿凭证
          <input name="artwork_ref" defaultValue={p?.artwork_ref ?? ''} />
        </label>
        <label>
          冲突单据与处理意见
          <input name="conflict_notes" defaultValue={p?.conflict_notes ?? ''} />
        </label>
      </div>
      <div className="pair">
        <label>
          对客包装要求（中文）
          <input
            name="packing_zh"
            defaultValue={p?.packing_terms?.zh ?? ''}
            placeholder="选填，按约定原文登记"
          />
        </label>
        <label>
          对客包装要求（英文）
          <input
            name="packing_en"
            defaultValue={p?.packing_terms?.en ?? ''}
            placeholder="与中文成对填写"
          />
        </label>
      </div>
      <div className="bar divider">
        <div>
          <h3>额外费用</h3>
          <small>按整单人民币录入，买方承担或已扣费用不重复扣减。</small>
        </div>
        <button
          type="button"
          onClick={() => set({ ...values, extra_fees: [...values.extra_fees, emptyFee] })}
        >
          <Icon name="plus" />
          添加费用
        </button>
      </div>
      {values.extra_fees.map((f, i) => (
        <div key={i} className="fee stack">
          <div className="form-grid">
            <label>
              费用名称
              <input
                required
                value={f.label}
                onChange={(e) => update(i, { label: e.target.value })}
              />
            </label>
            <label>
              金额（元）
              <input
                inputMode="decimal"
                placeholder="待询价 · 严禁填零"
                value={f.amount ?? ''}
                onChange={(e) =>
                  update(i, {
                    amount: e.target.value || null,
                    status: e.target.value
                      ? f.status === 'missing'
                        ? 'estimated'
                        : f.status
                      : 'missing',
                  })
                }
              />
            </label>
            <label>
              承担方
              <select
                value={f.payer}
                onChange={(e) => update(i, { payer: e.target.value as ExtraFee['payer'] })}
              >
                <option value="seller">卖方</option>
                <option value="buyer">买方</option>
              </select>
            </label>
            <label>
              责任岗位
              <input
                required
                value={f.owner_role}
                onChange={(e) => update(i, { owner_role: e.target.value })}
              />
            </label>
            <label>
              费用凭证或询价记录
              <input
                required
                value={f.source_ref}
                onChange={(e) => update(i, { source_ref: e.target.value })}
              />
            </label>
            <label>
              金额状态
              <select
                disabled={f.amount === null}
                value={f.status}
                onChange={(e) => update(i, { status: e.target.value as ExtraFee['status'] })}
              >
                {f.amount === null ? (
                  <option value="missing">待补证</option>
                ) : (
                  <>
                    <option value="estimated">预估</option>
                    <option value="verified">已核实</option>
                  </>
                )}
              </select>
            </label>
          </div>
          <div className="bar">
            <label>
              <input
                type="checkbox"
                checked={!!f.alreadyDeducted}
                onChange={(e) => update(i, { alreadyDeducted: e.target.checked })}
              />
              已计入原成本或已扣除
            </label>
            <button
              type="button"
              className="quiet"
              onClick={() =>
                set({ ...values, extra_fees: values.extra_fees.filter((_, n) => i !== n) })
              }
            >
              移除此项
            </button>
          </div>
        </div>
      ))}
      {impact ? (
        <ImpactPanel
          impact={impact}
          previous={p}
          fees={values.extra_fees}
          floor={values.margin_floor}
        />
      ) : (
        <p className="note">
          填妥数量、单价、汇率、成本、底线与交期后实时测算。请使用不含千分位的十进制数。
        </p>
      )}
      {invalid && (
        <p role="alert" className="note warn">
          {invalid}
        </p>
      )}
      <div className="bar">
        <small>
          {w.access.owner ? '将保存本次报价依据与测算结果。' : '运营草稿需负责人确认价格和交期。'}
        </small>
        <button className="primary" disabled={w.busy || !valid || messages.loading}>
          {p ? '保存变更版本' : '保存报价'}
        </button>
      </div>
    </form>
  )
}
