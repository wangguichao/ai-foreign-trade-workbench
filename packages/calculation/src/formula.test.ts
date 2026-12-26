import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quote, difference, warehouse, bankBalance, profitLayers, tariffEstimate } from './index'
test('A • 人民币贡献与美元底价', () => {
  const calc = (box: string, freight: string | null, price = '10') =>
    quote('1000', price, '7.00', '56000', box, [
      { amount: freight },
      { amount: '300', alreadyDeducted: true },
    ])
  const before = calc('0', '0'),
    after = calc('2', '3000')
  assert.deepEqual(before, {
    income: '70000',
    cost: '56000',
    profit: '14000',
    margin: '20.00',
    minimum: '9.42',
  })
  assert.deepEqual(after, {
    income: '70000',
    cost: '61000',
    profit: '9000',
    margin: '12.86',
    minimum: '10.26',
  })
  assert.equal(difference(after.margin!, before.margin!), '-7.14')
  assert.equal(calc('2', '3000', '10.25').margin, '14.98')
  assert.equal(calc('2', '0').margin, '17.14')
  assert.equal(calc('2', null).margin, null)
  assert.equal(calc('2', '0', '0').margin, null)
})
test('B • 首报、待检、申请、批复与到账分账', () => {
  const initial = warehouse('1000', '960', '50', null)
  assert.deepEqual([initial.gap, initial.exposure, initial.missing], ['40', '2000', null])
  const claim = { confirmed: '16', requested: '800', approved: null, received: null }
  const run = (approved: string | null, received: string | null) =>
    warehouse('1000', '960', '50', '24', { ...claim, approved, received })
  assert.equal(run(null, null).requested, '800')
  assert.equal(run('600', null).received, null)
  assert.equal(run('600', null).net, null)
  assert.deepEqual(run('600', '600'), {
    gap: '40',
    exposure: '2000',
    inspection: '24',
    heldCost: '1200',
    missing: '16',
    requested: '800',
    approved: '600',
    received: '600',
    net: '200',
  })
})
test('C • 拆配精确到分，实收缺依据时不推算利润', () => {
  assert.deepEqual(bankBalance('1000.35', '0.05', ['1000.1', '0.2']), {
    net_amount: '1000.30',
    allocated_total: '1000.30',
    unallocated: '0.00',
  })
  assert.throws(() => bankBalance('1', '0.01', ['1']), RangeError)
  const result = profitLayers(
    { income_cny: '70', cost_cny: '56', profit_cny: '14' },
    null,
    [],
    [{ amount: '10', rate: null, refund: false }],
    [],
  )
  assert.equal(result.actual_received.profit_cny, null)
  assert.equal(result.actual_received.income_cny, null)
  assert.equal(result.billed.cost_cny, null)
})
test('D • 低值包裹按有据单位试算，归类缺失暂停', () => {
  const input = {
    unit_tax_eur: '1.05',
    rate_source: '模拟口径',
    single: 3,
    bundle: 2,
    warehouse: 0,
  }
  assert.equal(tariffEstimate(input).tax_amount, null)
  assert.deepEqual(tariffEstimate({ ...input, hs_code: '123456' }), {
    classified: true,
    tax_amount: '3.15',
    single: '3.15',
    bundle: '2.10',
    warehouse: '0.00',
  })
})
