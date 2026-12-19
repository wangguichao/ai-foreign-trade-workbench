import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quote, difference, warehouse } from './index'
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
