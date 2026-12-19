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
export function warehouse(
  sent: string,
  listed: string,
  unitCost: string,
  inspection: string | null,
  claim?: { confirmed: string; requested: string; approved: string | null; received: string | null },
) {
  const gap = new D(sent).minus(listed),
    held = inspection === null ? null : new D(inspection)
  const missing = held ? gap.minus(held) : null
  if (
    [new D(sent), new D(listed), gap, held, missing].some((n) => n && (!n.isInteger() || n.lt(0))) ||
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
