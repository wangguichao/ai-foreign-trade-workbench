import type { QuoteVersion, ExtraFee } from '@ftw/contracts'
import { floorPercent, type quoteImpact } from '../../../../packages/calculation/src'
import { Icon } from './icons'

type Impact = ReturnType<typeof quoteImpact>
const metrics = [
  ['income_cny', '预计收入', '¥'],
  ['cost_cny', '变动成本', '¥'],
  ['profit_cny', '贡献利润', '¥'],
  ['margin_pct', '贡献利润率', '%'],
  ['min_usd_price', '最低美元单价', '$'],
] as const
function format(value: string | null, unit: string) {
  if (value === null) return '待询价'
  const [n, f] = value.split('.')
  const amount = n.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '')
  return unit === '%' ? amount + unit : unit + amount
}

export function ImpactPanel({
  impact: v,
  previous,
  fees,
  floor,
}: {
  impact: Impact
  previous?: QuoteVersion
  fees: ExtraFee[]
  floor: string
}) {
  const missing = fees.filter((f) => f.amount === null)
  return (
    <div className="stack">
      <div className="impact" aria-live="polite">
        <div className="bar">
          <h3>整单贡献测算</h3>
          <span>利润率底线 {floorPercent(floor)}%</span>
        </div>
        <div className="metrics">
          {metrics.map(([key, label, unit]) => (
            <div key={key}>
              <span>{label}</span>
              <strong>{format(v[key], unit)}</strong>
              {previous && <small>前版 {format(previous[key], unit)}</small>}
            </div>
          ))}
        </div>
        {v.margin_delta_pp !== null && (
          <div className="delta">
            贡献利润率较前版 {v.margin_delta_pp.replace('-', '−')} 个百分点
          </div>
        )}
      </div>
      {!!missing.length && (
        <div className="note warn">
          <b>待询价 · 严禁填零</b>
          {missing.map((f, i) => (
            <p key={i}>
              {f.label} · {f.payer === 'seller' ? '卖方' : '买方'}承担 · {f.owner_role} 待补证 ·{' '}
              {f.source_ref}
            </p>
          ))}
          {v.sensitivity && <p>{v.sensitivity}</p>}
        </div>
      )}
      {v.approval_required && (
        <div className="row approval-reasons">
          <Icon name="alert" size={16} />
          {v.approval_reasons.join(' · ')}
        </div>
      )}
    </div>
  )
}
