import assert from 'node:assert/strict'
import type supertest from 'supertest'
import { hash, migrate, type Database } from '@ftw/persistence'
import type { Data, Role } from '@ftw/contracts'

// The preceding §6 A fixture left a superseded confirmation and an unsigned current version.
export async function fulfillmentFlow(http: ReturnType<typeof supertest>, db: Database) {
  const get = (path: string, role: Role = '运营') =>
    http.get('/v1/' + path).set('x-demo-role', encodeURIComponent(role))
  const post = (path: string, body: object, role: Role = '运营') =>
    http
      .post('/v1/' + path)
      .set('x-demo-role', encodeURIComponent(role))
      .send(body)
  async function create(path: string, body: object, role?: Role) {
    const result = await post(path, body, role)
    assert.equal(result.status, 201, path + ' ' + JSON.stringify(result.body).slice(0, 200))
    return result.body.data
  }
  async function denied(path: string, body: object, status: number, role: Role = '运营') {
    const response = await post(path, body, role).expect(status)
    const audit: Data<'audit'> = (await get('audit-events', '财务').expect(200)).body.data
    assert(
      audit.items.some(
        (e) =>
          e.request_id === response.body.request_id &&
          e.result === 'denied' &&
          e.reason_code === response.body.code,
      ),
    )
  }
  await db.transaction((sql) =>
    sql.query(
      "DELETE FROM role_grants WHERE action IN ('document','order.create','shipment.release','milestone.accept','fulfillment')",
    ),
  )
  await migrate(db)
  await migrate(db)
  await get('orders', '财务').expect(403)
  await get('claims', '资料员').expect(403)
  const [v]: Data<'quotes'>['items'] = (await get('quotes').expect(200)).body.data.items
  const path = 'quotes/' + v.quote_id
  const history: Data<'quotes'> = (await get(path + '/versions')).body.data
  const orderInput = {
    quote_version_id: v.version_id,
    sample_ref: '样品 S2',
    artwork_ref: v.artwork_ref,
    inspection_method: '双方封样逐件核对',
  }
  await denied('orders', { ...orderInput, quote_version_id: history.items[2].version_id }, 409)
  const lock = { expected_version_id: v.version_id }
  await create(path + '/approve', lock, '负责人')
  await denied('orders', orderInput, 409)
  await create(path + '/customer-confirm', { ...lock, confirmation_ref: '客户邮件 4' }, '负责人')
  const order: Data<'order'> = await create('orders', orderInput)
  assert.equal(order.qty, '1000')
  const base = 'orders/' + order.order_id,
    docs = base + '/documents'
  await get(docs).set('x-workspace', 'B2C').expect(403)
  const [first] = (await get(docs, '资料员').expect(200)).body.data.items
  for (const doc_type of ['PI', 'CI', 'PL', 'PRODUCTION_HANDOVER']) {
    const d: Data<'document'> = await create(docs, { doc_type, note: '核对包装品名' }, '资料员')
    assert.equal(d.snapshot_hash, hash(d.payload))
    assert.equal(d.payload.doc_type, doc_type)
    assert.equal(d.payload.quote_version_id, v.version_id)
    assert.equal(d.payload.confirmation_ref, '客户邮件 4')
    assert.equal(d.payload.artwork_ref, v.artwork_ref)
    assert.equal(d.payload.total_usd, ['PI', 'CI'].includes(doc_type) ? '10000' : null)
    assert.equal(
      d.previous_version_id,
      doc_type === 'PRODUCTION_HANDOVER' ? first.version_id : null,
    )
  }
  await assert.rejects(
    db.transaction((sql) => sql.query('DELETE FROM document_versions')),
    /append-only history/,
  )
  const m = await create(base + '/milestones', {
    milestone_type: 'inspection',
    due_date: '2027-01-08',
    acceptor_role: '资料员',
  })
  const release = base + '/release-shipment',
    note = { shipment_release_note: '装箱清单与检验记录已核验' }
  await post(release, note, '负责人').expect(409)
  const accept = base + '/milestones/' + m.milestone_id + '/accept'
  await post(accept, { evidence_ref: '验收单' }).expect(403)
  assert.equal((await create(accept, { evidence_ref: '验收单' }, '资料员')).status, 'accepted')
  await denied(release, note, 403)
  await denied(release, note, 403, '财务')
  const batchInput = {
    batch_no: 'WB-17',
    order_id: order.order_id,
    product_id: v.product_id,
    warehouse_name: '西岸仓',
    channel_mode: 'direct_warehouse',
    responsible_party: '仓储组',
    bill_availability: '签收后出账',
    unit_cost_cny: '50',
    sent_qty: 1000,
    carton_count: 50,
    tracking_no: 'TR-17',
    packaging_spec: '20 件/箱',
    carrier_name: '远洋物流',
  }
  await post('batches', batchInput).expect(409)
  const released = await create(release, note, '负责人')
  assert(
    released.shipment_released_by &&
      released.shipment_released_at &&
      released.handover_status === 'released',
  )
  const { batch_id } = await create('batches', batchInput)
  const batch = 'batches/' + batch_id,
    custody = batch + '/custody',
    stock = async (): Promise<Data<'stock'>> => (await get(batch + '/stock').expect(200)).body.data
  await get(batch + '/stock')
    .set('x-workspace', 'B2C')
    .expect(403)
  const event = (node_type: string, qty: number) => ({
    node_type,
    qty,
    external_ref: 'W-17',
    unit: '件',
    carton_no: '01–50',
    weight_kg: '1500.25',
    occurred_at: '2026-12-21T08:00:00Z',
    evidence_ref: '交接照与清点单',
  })
  await create(custody, event('dispatched', 1000))
  await create(custody, event('forwarder_handed', 1000))
  const receipt = event('listed', 960)
  const listed = await create(custody, receipt)
  const duplicate = await create(custody, receipt)
  assert(duplicate.duplicate && duplicate.event_id === listed.event_id)
  assert(
    (await get('audit-events', '财务')).body.data.items.some(
      (e: Data<'audit'>['items'][number]) => e.action === 'custody.duplicate',
    ),
  )
  await post(custody, { ...receipt, qty: 961 }).expect(409)
  const initial = await stock()
  assert.deepEqual(
    [initial.gap, initial.exposure, initial.balances.sellable, initial.total],
    ['40', '2000', 960, 1000],
  )
  const review = async (): Promise<Data<'retrospective'>> =>
    (await get('fulfillment/retrospective').expect(200)).body.data
  assert.equal((await review()).groups.length, 0)
  // Warehouse paperwork arrives after the listing and the supplemental inspection record.
  await create(batch + '/stock-moves', {
    from_state: 'in_transit',
    to_state: 'return_inspection',
    qty: 24,
    reason: '仓库复检',
    evidence_ref: '补传记录 24',
    idempotency_key: 'inspection-24',
  })
  await create(custody, event('warehouse_received', 984))
  assert.equal((await stock()).balances.return_inspection, 24)
  const claimInput = {
    batch_id,
    inspection_qty: 24,
    confirmed_missing_qty: 16,
    inspection_reason: '仓库复检',
    evidence_ref: '01–50 箱过磅与签收清点单',
    evidence_deadline: '2027-01-02',
  }
  await post('claims', { ...claimInput, confirmed_missing_qty: 40 }).expect(422)
  const claim = await create('claims', claimInput)
  assert.deepEqual([claim.heldCost, claim.missingCost, claim.net], ['1200', '800', null])
  const checked = await stock()
  assert.deepEqual(checked.balances, {
    in_transit: 0,
    pending_putaway: 0,
    sellable: 960,
    frozen: 0,
    return_inspection: 24,
  })
  assert(checked.reconciled && checked.total === 984 && checked.confirmed_missing_qty === 16)
  const move = {
    from_state: 'sellable',
    to_state: 'frozen',
    qty: 5,
    reason: '包装破损',
    evidence_ref: '检验 01',
    idempotency_key: 'hold-01',
  }
  const moves = batch + '/stock-moves'
  await create(moves, move)
  assert((await create(moves, move)).duplicate)
  await post(moves, { ...move, qty: 4 }).expect(409)
  assert.equal((await stock()).balances.sellable, 955)
  const events = 'claims/' + claim.claim_id + '/events'
  const request = {
    status: 'requested',
    event_date: '2026-12-22',
    amount_cny: '800',
    evidence_ref: '交接照及理赔申请',
  }
  const approve = {
    status: 'approved',
    event_date: '2026-12-23',
    amount_cny: '600',
    evidence_ref: '批复函',
  }
  await post(events, approve).expect(409)
  assert.equal((await create(events, request)).requested, '800')
  const approved = await create(events, approve)
  assert.deepEqual([approved.approved, approved.received, approved.net], ['600', null, null])
  const beforeReceipt: Data<'profitSummary'> = (
    await get('finance/profit-summary', '财务').expect(200)
  ).body.data
  assert.equal(beforeReceipt.orders[0].claim_received_cny, '0.00')
  assert.equal(beforeReceipt.orders[0].actual_received.income_cny, '0.00')
  assert.equal((await review()).groups[0].net_cny, null)
  const received = {
    ...approve,
    status: 'received',
    event_date: '2026-12-24',
    evidence_ref: '赔付款回单',
  }
  await post(events, received).expect(422)
  const payment = { ...received, settlement_ref: 'BANK-17' }
  const paid = await create(events, payment, '负责人')
  assert.deepEqual(
    [paid.received, paid.net, paid.events[2].settlement_ref],
    ['600', '200', 'BANK-17'],
  )
  await post(events, payment, '负责人').expect(409)
  const afterReceipt: Data<'profitSummary'> = (
    await get('finance/profit-summary', '财务').expect(200)
  ).body.data
  assert.equal(afterReceipt.orders[0].actual_received.income_cny, '600.00')
  await create('fulfillment/retrospective', {
    batch_id,
    decision: '加强封箱',
    owner: '物流组',
    next_observation: '复核破箱率',
  })
  const result = await review()
  assert.deepEqual(result.groups, [
    {
      warehouse_name: '西岸仓',
      packaging_spec: '20 件/箱',
      carrier_name: '远洋物流',
      batch_count: 1,
      confirmed_missing_qty: '16',
      confirmed_cost_cny: '800',
      received_cny: '600',
      net_cny: '200',
      pending_count: 0,
    },
  ])
  assert.equal(result.decisions[0].owner, '物流组')
}
