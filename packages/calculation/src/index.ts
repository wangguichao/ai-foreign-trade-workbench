import Decimal from 'decimal.js'
const D = Decimal.clone({ precision: 60 })
type Fee = { amount: string | null; alreadyDeducted?: boolean }
export function quote(
  qty: string,
  usd: string,
  cnyPerUsd: string,
  base: string,
  box: string,
  fees: Fee[],
  floor = '0.15',
) {
  const units = new D(qty),
    rate = new D(cnyPerUsd),
    retained = new D(1).minus(floor)
  if (!units.isInteger() || !units.gt(0) || !rate.gt(0) || !retained.gt(0) || retained.gt(1))
    throw RangeError()
  const income = units.mul(usd).mul(rate)
  let cost = new D(base).plus(units.mul(box))
  for (const f of fees) {
    if (f.alreadyDeducted) continue
    if (f.amount === null)
      return { income: income.toFixed(), cost: null, profit: null, margin: null, minimum: null }
    cost = cost.plus(f.amount)
  }
  const profit = income.minus(cost)
  return {
    income: income.toFixed(),
    cost: cost.toFixed(),
    profit: profit.toFixed(),
    margin: income.isZero() ? null : profit.mul(100).div(income).toFixed(2),
    minimum: cost.div(retained.mul(rate).mul(units)).toFixed(2, D.ROUND_CEIL),
  }
}
export function difference(current: string, previous: string) {
  return new D(current).minus(previous).toFixed(2)
}
export function extendedCost(units: string, unitCost: string) {
  return new D(units).mul(unitCost).toFixed()
}

export function perPiece(price: string, units: number) {
  return new D(price).div(units).toSignificantDigits(16).toFixed()
}

export function floorPercent(floor: string) {
  return new D(floor).mul(100).toFixed()
}

type Terms = {
  qty: string
  unit_price_usd: string
  fx_rate_cny_per_usd: string
  base_variable_cost_cny: string
  packaging_delta_cny_per_unit: string
  extra_fees: (Fee & { payer: 'seller' | 'buyer'; label: string; owner_role: string })[]
  margin_floor: string
  lead_days: number
}

// Used by both the local editor and the authoritative, version-locked write.
export function quoteImpact(
  input: Terms,
  previous?: Pick<Terms, 'unit_price_usd' | 'lead_days'> & { margin_pct: string | null },
) {
  const seller = input.extra_fees.filter((f) => f.payer === 'seller')
  const missing = seller.filter((f) => f.amount === null)
  const calculate = (fees: Fee[]) =>
    quote(
      input.qty,
      input.unit_price_usd,
      input.fx_rate_cny_per_usd,
      input.base_variable_cost_cny,
      input.packaging_delta_cny_per_unit,
      fees,
      input.margin_floor,
    )
  // An unknown amount still needs evidence even if a user flags it as already deducted.
  const result = calculate(seller.map((f) => (f.amount === null ? { amount: null } : f)))
  const reasons: string[] = []
  let sensitivity: string | null = null
  if (missing.length) {
    const known = calculate(seller.filter((f) => f.amount !== null))
    sensitivity =
      '设 F 为待补且尚未扣除的卖方费用合计（元），贡献利润率 = (' +
      known.profit +
      ' − F) ÷ ' +
      result.income +
      ' × 100%。已扣项仅补证，不重复计费。'
  }
  if (
    result.profit !== null &&
    (new D(result.profit).lt(new D(result.income).mul(input.margin_floor)) ||
      (result.margin !== null && new D(result.margin).lt(floorPercent(input.margin_floor))))
  )
    reasons.push('贡献利润率低于底线')
  if (previous && new D(input.unit_price_usd).eq(previous.unit_price_usd))
    reasons.push('变更维持原价')
  if (previous && input.lead_days < previous.lead_days) reasons.push('交期提前')
  return {
    income_cny: result.income,
    cost_cny: result.cost,
    profit_cny: result.profit,
    margin_pct: result.margin,
    min_usd_price: result.minimum,
    margin_delta_pp:
      result.margin && previous?.margin_pct ? difference(result.margin, previous.margin_pct) : null,
    sensitivity,
    approval_reasons: reasons,
    approval_required: reasons.length > 0,
  }
}
export function warehouse(
  sent: string,
  listed: string,
  unitCost: string,
  inspection: string | null,
  claim?: {
    confirmed: string
    requested: string
    approved: string | null
    received: string | null
  },
) {
  const gap = new D(sent).minus(listed),
    held = inspection === null ? null : new D(inspection)
  const missing = held ? gap.minus(held) : null
  if (
    [new D(sent), new D(listed), gap, held, missing].some(
      (n) => n && (!n.isInteger() || n.lt(0)),
    ) ||
    new D(unitCost).lt(0) ||
    (claim && !missing?.eq(claim.confirmed))
  )
    throw RangeError()
  return {
    gap: gap.toFixed(),
    exposure: gap.mul(unitCost).toFixed(),
    inspection,
    heldCost: held?.mul(unitCost).toFixed() ?? null,
    missing: missing?.toFixed() ?? null,
    requested: claim?.requested ?? null,
    approved: claim?.approved ?? null,
    received: claim?.received ?? null,
    net:
      claim && claim.received !== null
        ? new D(claim.confirmed).mul(unitCost).minus(claim.received).toFixed()
        : null,
  }
}

export function bankBalance(gross: string, fee: string, allocations: string[]) {
  const g = new D(gross),
    f = new D(fee),
    amounts = allocations.map((v) => new D(v))
  if (
    !g.gt(0) ||
    f.lt(0) ||
    [g, f, ...amounts].some((v) => !v.isFinite() || v.dp() > 2) ||
    amounts.some((v) => !v.gt(0))
  )
    throw RangeError()
  const net = g.minus(f),
    used = amounts.reduce((a, b) => a.plus(b), new D(0))
  if (used.gt(net)) throw RangeError()
  return {
    net_amount: net.toFixed(2),
    allocated_total: used.toFixed(2),
    unallocated: net.minus(used).toFixed(2),
  }
}

type Layer = {
  income_cny: string | null
  cost_cny: string | null
  profit_cny: string | null
  missing_items: string[]
}
type LedgerCost = {
  base_cost: boolean
  amount_cny: string
  already_deducted: boolean
  status: 'estimated' | 'billed' | 'paid'
}
type Cash = { amount: string; rate: string | null; refund: boolean }
const sum = (amounts: string[]) => amounts.reduce((s, v) => s.plus(v), new D(0)).toFixed(2)
function layer(income_cny: string | null, cost_cny: string | null, missing_items: string[]): Layer {
  return {
    income_cny,
    cost_cny,
    profit_cny: income_cny === null || cost_cny === null ? null : difference(income_cny, cost_cny),
    missing_items,
  }
}
export function profitLayers(
  quoted: { income_cny: string; cost_cny: string | null; profit_cny: string | null },
  invoice: { total_usd: string; rate: string } | null,
  fees: LedgerCost[],
  cash: Cash[],
  receivedClaims: string[],
) {
  const costs = (paid: boolean) => {
    const known = fees.filter((f) => f.status === 'paid' || (!paid && f.status === 'billed'))
    return known.some((f) => f.base_cost)
      ? sum(known.filter((f) => !f.already_deducted).map((f) => f.amount_cny))
      : null
  }
  const billed = costs(false),
    paid = costs(true)
  const convert = (refund: boolean) =>
    cash
      .filter((c) => c.refund === refund)
      .map((c) => (c.rate === null ? null : new D(c.amount).mul(c.rate).toFixed(2)))
  const receipts = convert(false),
    refunds = convert(true)
  const income = receipts.every((v) => v !== null) ? sum([...receipts, ...receivedClaims]) : null
  const cost = paid !== null && refunds.every((v) => v !== null) ? sum([paid, ...refunds]) : null
  return {
    quoted_estimated: {
      ...quoted,
      missing_items: quoted.cost_cny === null ? ['报价变动成本'] : [],
    },
    billed: layer(invoice ? new D(invoice.total_usd).mul(invoice.rate).toFixed(2) : null, billed, [
      ...(!invoice ? ['商业发票 CI'] : []),
      ...(!billed ? ['已出账基础变动成本'] : []),
    ]),
    actual_received: layer(income, cost, [
      ...(income === null ? ['客户回款汇率'] : []),
      ...(refunds.includes(null) ? ['退款汇率'] : []),
      ...(paid === null ? ['实付基础变动成本'] : []),
    ]),
    claim_received_cny: sum(receivedClaims),
  }
}
export function aggregateProfit(rows: ReturnType<typeof profitLayers>[]) {
  const combine = (key: 'quoted_estimated' | 'billed' | 'actual_received') => {
    const values = rows.map((row) => row[key])
    const total = (field: 'income_cny' | 'cost_cny' | 'profit_cny') => {
      const amounts = values.map((v) => v[field])
      return amounts.every((n) => n !== null) ? sum(amounts) : null
    }
    return {
      income_cny: total('income_cny'),
      cost_cny: total('cost_cny'),
      profit_cny: total('profit_cny'),
      missing_items: [...new Set(values.flatMap((v) => v.missing_items))],
    }
  }
  return {
    quoted_estimated: combine('quoted_estimated'),
    billed: combine('billed'),
    actual_received: combine('actual_received'),
    claim_received_cny: sum(rows.map((r) => r.claim_received_cny)),
  }
}

// Operators supply the documented rate and chargeable units for each route.
export function tariffEstimate(input: {
  hs_code?: string | null
  unit_tax_eur?: string | null
  rate_source?: string | null
  single?: number
  bundle?: number
  warehouse?: number
}) {
  const classified =
    /^(?:\d{6}|\d{8}|\d{10})$/.test(input.hs_code ?? '') && /[1-9]/.test(input.hs_code ?? '')
  const estimate = (units?: number) =>
    !classified || !input.rate_source || !input.unit_tax_eur || units === undefined
      ? null
      : new D(input.unit_tax_eur).mul(units).toFixed(2)
  return {
    classified,
    tax_amount: estimate(input.single),
    single: estimate(input.single),
    bundle: estimate(input.bundle),
    warehouse: estimate(input.warehouse),
  }
}
