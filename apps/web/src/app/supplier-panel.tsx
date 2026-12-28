import { useState } from 'react'
import type { SupplierQuote } from '@ftw/contracts'
import type { Workspace } from './use-workspace'
import { field, today } from './inquiry-data'
import { Icon } from './icons'
import { SheetTools } from './sheet-tools'

const units = { piece: '件', carton: '箱', set: '套' }
const check = (flag: boolean | null, title: string) =>
  flag === null ? title + '待核' : (flag ? '含' : '不含') + title

export function SupplierPanel({
  workspace: w,
  product,
  rows,
  refresh,
  editable,
}: {
  workspace: Workspace
  product: string
  rows: SupplierQuote[]
  refresh: () => void
  editable: boolean
}) {
  const [open, show] = useState(false)
  const [unit, setUnit] = useState('piece')
  return (
    <section className="panel stack suppliers">
      <div className="bar">
        <h2>
          <Icon name="compare" />
          供应商比价 <small>人民币 · 按件对照</small>
        </h2>
        {editable && (
          <button disabled={w.busy} onClick={() => show(!open)}>
            {open ? '取消登记' : '登记供应商回价'}
          </button>
        )}
      </div>
      <SheetTools w={w} path="supplier-quotes" refresh={refresh} editable={editable} />
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const f = new FormData(e.currentTarget)
            const flag = (key: string) => (f.get(key) === '' ? null : f.get(key) === 'yes')
            void w.run(async () => {
              await w.api('supplier-quotes', 'supplierQuote', {
                ...Object.fromEntries(f),
                product_id: product,
                units_per_pack: Number(f.get('units_per_pack')),
                freight_cny: field(f, 'freight_cny') || null,
                tax_included: flag('tax_included'),
                freight_included: flag('freight_included'),
                lead_days: Number(f.get('lead_days')),
              })
              show(false)
              refresh()
            })
          }}
        >
          <div className="form-grid">
            <label>
              供应商名称
              <input required name="supplier_name" />
            </label>
            <label>
              回价单位
              <select name="quote_unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
                {Object.entries(units).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              每单位件数
              <input
                type="number"
                required
                min="1"
                name="units_per_pack"
                key={unit}
                readOnly={unit === 'piece'}
                defaultValue={unit === 'piece' ? 1 : ''}
              />
            </label>
            <label>
              每单位回价（元）
              <input inputMode="decimal" name="unit_price_cny" required />
            </label>
            {['tax_included', 'freight_included'].map((k) => (
              <label key={k}>
                {k === 'tax_included' ? '是否含税' : '是否含运费'}
                <select name={k}>
                  <option value="">待核</option>
                  <option value="yes">包含</option>
                  <option value="no">不含</option>
                </select>
              </label>
            ))}
            <label>
              另列运费（元）
              <input inputMode="decimal" name="freight_cny" placeholder="未知留空" />
            </label>
            <label>
              供应商交期（天）
              <input required type="number" min="0" name="lead_days" />
            </label>
            <label>
              回价有效期
              <input required type="date" name="valid_to" />
            </label>
          </div>
          <label>
            回价凭证
            <input required name="source_ref" />
          </label>
          <button className="primary" disabled={w.busy}>
            保存回价
          </button>
        </form>
      )}
      {rows.length ? (
        <div className="supplier-list">
          <div className="supplier-line supplier-title">
            <span>供应商 / 凭证</span>
            <span>原始回价</span>
            <span>折合单价</span>
            <span>税运条件</span>
            <span>交期 / 有效期</span>
          </div>
          {rows.map((r) => (
            <div className="supplier-line" key={r.supplier_quote_id}>
              <span>
                <b>{r.supplier_name}</b>
                <small>{r.source_ref}</small>
              </span>
              <span>
                ¥{r.unit_price_cny} / {units[r.quote_unit]}
                <small>
                  {r.units_per_pack} 件 / {units[r.quote_unit]}
                </small>
              </span>
              <strong>¥{r.price_per_piece_cny} / 件</strong>
              <span>
                {check(r.tax_included, '税')} · {check(r.freight_included, '运费')}
                <small>
                  {r.freight_cny !== null
                    ? '另列 ¥' + r.freight_cny
                    : r.freight_included
                      ? '运费已包含'
                      : '运费待询价'}
                </small>
              </span>
              <span>
                {r.lead_days} 天
                <small>
                  {r.valid_to}
                  {r.valid_to < today(w.settings.default_timezone) ? ' · 已过期' : ''}
                </small>
              </span>
            </div>
          ))}
        </div>
      ) : (
        !open && <p>暂无回价。登记件、箱或套的换算依据后，可对照每件单价与税运条件。</p>
      )}
    </section>
  )
}
