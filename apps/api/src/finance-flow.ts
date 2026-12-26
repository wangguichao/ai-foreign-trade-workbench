import assert from 'node:assert/strict'
import type supertest from 'supertest'
import { hash, migrate, type Database } from '@ftw/persistence'
import type { Data, Role } from '@ftw/contracts'

export async function financeFlow(
  http: ReturnType<typeof supertest>,
  db: Database,
  media_version_id: string,
) {
  const owner = '负责人',
    finance = '财务'
  const get = (path: string, role: Role = finance) =>
    http.get('/v1/' + path).set('x-demo-role', encodeURIComponent(role))
  const post = (path: string, input: object, role: Role = finance) =>
    http
      .post('/v1/' + path)
      .set('x-demo-role', encodeURIComponent(role))
      .send(input)
  async function create(path: string, input: object, role?: Role) {
    const r = await post(path, input, role)
    assert.equal(r.status, 201, path + ' ' + JSON.stringify(r.body).slice(0, 180))
    return r.body.data
  }
  async function denied(request: ReturnType<typeof post>, space = 'B2B') {
    const response = await request.expect(403)
    const log: Data<'audit'> = (await get('audit-events').set('x-workspace', space).expect(200))
      .body.data
    assert(
      log.items.some(
        (row) => row.request_id === response.body.request_id && row.result === 'denied',
      ),
    )
  }
  await db.transaction((sql) =>
    sql.query(
      "DELETE FROM role_grants WHERE action IN ('finance','dashboard.read','compliance.export','compliance.read','compliance.manage','finance.decide')",
    ),
  )
  await migrate(db)
  await migrate(db)
  const rules: Data<'rules'> = (await get('compliance/rules').expect(200)).body.data
  assert.equal(new Set(rules.map((r) => r.scenario)).size, 5)
  assert.equal(rules.length, 5)
  for (const path of ['visuals', 'publish-attempts', 'products']) await denied(post(path, {}))
  const [first]: Data<'order'>[] = (await get('orders', owner).expect(200)).body.data.items
  const { order_id, lead_id, product_id, product_version_id } = first
  const quote = await create(
    'quotes',
    {
      lead_id,
      product_id,
      product_version_id,
      qty: '1000',
      unit_price_usd: '10',
      fx_rate_cny_per_usd: '7',
      fx_source: '核算表',
      fx_date: '2026-12-20',
      base_variable_cost_cny: '56000',
      packaging_delta_cny_per_unit: '0',
      incoterms: 'FOB Shanghai',
      payment_terms: 'T/T',
      lead_days: 20,
      valid_to: '2027-02-01',
      extra_fees: [],
      change_reason: '追加订单',
    },
    owner,
  )
  await create(
    'quotes/' + quote.quote_id + '/customer-confirm',
    { expected_version_id: quote.version_id, confirmation_ref: '确认回执' },
    owner,
  )
  const second = await create(
    'orders',
    {
      quote_version_id: quote.version_id,
      sample_ref: '样品 B',
      artwork_ref: '图稿 B',
      inspection_method: '对照封样',
    },
    owner,
  )
  const banks = 'finance/bank-entries'
  const input = {
    bank_ref: 'TR-4',
    entry_date: '2026-12-25',
    payer_name: '样本企业',
    currency: 'USD',
    gross_amount: '15002.43',
    bank_fee: '2.13',
    fx_rate_to_cny: '7',
    fx_source: '银行汇单',
    fx_date: '2026-12-25',
    entry_type: 'customer_receipt',
    evidence_ref: '回执 4',
  }
  const e = await create(banks, input)
  await post(banks, input).expect(409)
  const path = banks + '/' + e.entry_id + '/allocate'
  const split = await create(path, { order_id, allocated_amount: '10000.10', fx_diff_cny: '-0.70' })
  assert.deepEqual(
    [split.allocated_total, split.unallocated, split.net_amount],
    ['10000.10', '5000.20', '15000.30'],
  )
  await post(path, { order_id: second.order_id, allocated_amount: '5000.21' }).expect(422)
  const closed = await create(path, { order_id: second.order_id, allocated_amount: '5000.20' })
  assert.equal(closed.net_amount, closed.allocated_total)
  assert.equal(closed.unallocated, '0.00')
  const euro = await create(banks, {
    ...input,
    bank_ref: 'TR-5',
    currency: 'EUR',
    fx_rate_to_cny: null,
    fx_source: null,
    fx_date: null,
  })
  await create(banks + '/' + euro.entry_id + '/allocate', {
    order_id: second.order_id,
    allocated_amount: '10',
  })
  const payout = await create(banks, {
    ...input,
    entry_type: 'claim_payout',
    currency: 'CNY',
    fx_rate_to_cny: null,
    bank_ref: 'BANK-17',
    gross_amount: '600',
    bank_fee: '0',
  })
  await create(banks + '/' + payout.entry_id + '/allocate', { order_id, allocated_amount: '600' })
  const fee = {
    order_id,
    category: 'other',
    amount_cny: '58000',
    base_cost: true,
    already_deducted: false,
    accrual_period: '2026-11',
    posting_period: '2026-12',
    allocation_rule: '按实际成本',
    status: 'billed',
    evidence_ref: '基础成本单',
  }
  await create('finance/fees', fee)
  await create('finance/fees', { ...fee, status: 'paid' })
  await post('finance/fees', { ...fee, status: 'paid' }).expect(409)
  await create('finance/fees', {
    ...fee,
    base_cost: false,
    category: 'commission',
    status: 'paid',
    already_deducted: true,
    amount_cny: '160',
    evidence_ref: '佣金单',
  })
  await create('finance/fees', {
    ...fee,
    base_cost: false,
    category: 'refund',
    status: 'paid',
    amount_cny: '50',
    evidence_ref: '退款单',
  })
  const summary: Data<'profitSummary'> = (
    await get('finance/profit-summary?group_by=product').expect(200)
  ).body.data
  const one = summary.orders.find((o) => o.order_id === order_id)!
  assert.deepEqual(
    [
      one.quoted_estimated.profit_cny,
      one.billed.profit_cny,
      one.actual_received.profit_cny,
      one.claim_received_cny,
    ],
    ['12000', '11950.00', '12550.70', '600.00'],
  )
  assert.equal(summary.items[0].actual_received.income_cny, null)
  assert(summary.items[0].actual_received.missing_items.includes('客户回款汇率'))
  await create(banks + '/' + euro.entry_id + '/rate', {
    rate: '8',
    source: '银行凭证',
    rate_date: input.entry_date,
  })
  const changes = 'finance/account-changes'
  const alerts: Data<'accountChanges'> = (await get(changes).expect(200)).body.data
  assert(
    alerts.some(
      (a) =>
        a.source_message_id &&
        a.status === 'pending_independent_verification' &&
        !a.proposed_account_masked,
    ),
  )
  const account = {
    party_name: '样本公司',
    bank_name: '样本银行',
    proposed_account_masked: '****8821',
    source_ref: '邮件 A',
  }
  await post(changes, { ...account, proposed_account_masked: '12345678' }).expect(422)
  const pending = await create(changes, account)
  assert.equal(pending.status, 'pending_independent_verification')
  const base = changes + '/' + pending.change_id
  const decision = { decision: 'approved', decision_note: '核验证据完整' }
  await post(base + '/decide', decision, owner).expect(409)
  const verified = await create(base + '/verify', {
    independent_channel: 'callback',
    verification_evidence_ref: '回拨记录',
  })
  assert(verified.verified_by && verified.verified_at)
  await denied(post(base + '/decide', decision))
  const approved = await create(base + '/decide', decision, owner)
  assert(
    approved.decided_by &&
      approved.status === 'approved' &&
      approved.verified_by === verified.verified_by,
  )
  await post(base + '/decide', decision, owner).expect(409)
  await assert.rejects(
    db.transaction((sql) => sql.query('DELETE FROM bank_change_events')),
    /append-only history/,
  )
  const batch_id = (await get('batches', owner)).body.data.items[0].batch_id
  const common = {
    country: 'DE',
    category: '零件',
    channel: 'x',
    source_ref: '原单 A',
    original_location: '第 3 页',
    transaction_date: '2026-12-21',
    due_date: '2027-01-02',
  }
  const tasks = 'compliance/tasks'
  const tax = await create(tasks, {
    ...common,
    scenario: 'tax_9810',
    batch_id,
    facts: { sold: 400, unsold: 500, returned: 0 },
  })
  assert(
    tax.reviewer_role === finance &&
      tax.missing_items.includes('销售凭证') &&
      tax.missing_items.some((v: string) => v.includes('数量不符')),
  )
  const gpsr = await create(
    tasks,
    {
      ...common,
      scenario: 'eu_gpsr_19',
      facts: {
        manufacturer: '工厂',
        eu_responsible: '区域代表',
        product_identifier: 'SKU-A',
        market_language: 'de',
        safety_warning: '德文警示',
        page_snapshot: '归档截图摘要',
      },
    },
    '资料员',
  )
  const reviewed = await create(
    tasks + '/' + gpsr.task_id + '/resolve',
    { evidence_ref: '已核页面' },
    '资料员',
  )
  assert(
    reviewed.reviewed_by &&
      reviewed.reviewed_at &&
      reviewed.status === 'resolved' &&
      reviewed.facts.page_snapshot === '归档截图摘要',
  )
  const updated = await create(
    'compliance/rules',
    {
      scenario: 'eu_gpsr_19',
      country: 'DE',
      category: '零件',
      channel: 'x',
      effective_from: '2026-12-20',
      source_version: '模拟修订 B',
      reviewer_role: '资料员',
      checklist: ['增加德语复核'],
    },
    '管理员',
  )
  const followup = await create(tasks, { ...common, scenario: 'eu_gpsr_19' }, '资料员')
  assert.equal(updated.version_no, 2)
  assert.equal(followup.rule_id, updated.rule_id)
  assert.notEqual(reviewed.rule_id, followup.rule_id)
  const documents: Data<'today'> = (await get('dashboard/today', '资料员').expect(200)).body.data
  assert(
    documents.groups[2].cards.some(
      (c) => c.source_id === followup.task_id && c.target === 'wallet',
    ),
  )
  const tariff = await create('compliance/eu-tariff-estimate', {
    ...common,
    declaration_method: '申报 A',
    hs_code: null,
    unit_tax_eur: '3',
    single: 2,
  })
  assert(
    tariff.tax_amount === null &&
      tariff.status === 'blocked_unknown_classification' &&
      tariff.notice.includes('人工'),
  )
  await post(tasks + '/' + tariff.task_id + '/resolve', { evidence_ref: '仍未知' }).expect(422)
  const ip = await create(
    tasks,
    { ...common, scenario: 'ip_media_rights', facts: { media_version_id } },
    '运营',
  )
  assert(ip.missing_items.includes('素材授权区域'))
  const dispute = await create(tasks, {
    ...common,
    order_id,
    batch_id,
    scenario: 'chargeback_dispute',
    facts: { dispute_reason: '争议函', return_terms: '保密条款原件' },
  })
  assert.deepEqual(dispute.missing_items, [])
  const packs = 'compliance/evidence-packages'
  for (const task of [tax, gpsr, tariff, ip, dispute]) {
    const p: Data<'evidencePackage'> = await create(packs, { task_id: task.task_id }, owner)
    assert.equal(p.package_hash, hash(p.manifest))
    assert(
      !/保密条款原件|原单 A|Sample Motors|BANK-17|Please change|demo-/.test(
        JSON.stringify(p.manifest),
      ),
    )
    const kinds = p.manifest.timeline.map((e) => e.kind)
    if (task === ip) assert(kinds.includes('素材原件'))
    if (task === dispute)
      assert(
        ['订单', '沟通记录', '发货', '交接', '仓库签收', '上架'].every((k) => kinds.includes(k)),
      )
  }
  await denied(post(packs, { task_id: dispute.task_id }, '运营'))
  await denied(post(packs, { task_id: dispute.task_id }).set('x-store-id', 'other'))
  await denied(post(packs, { task_id: tax.task_id }).set('x-workspace', 'B2C'), 'B2C')
  await denied(get(packs, '运营'))
  const dashboard: Data<'today'> = (await get('dashboard/today', owner).expect(200)).body.data
  assert.equal(dashboard.groups.length, 6)
  assert(dashboard.groups.every((g) => g.visible))
  assert(
    dashboard.groups[5].cards.some(
      (c) => c.source_id === tax.task_id && c.missing_items.includes('销售凭证'),
    ),
  )
  assert(dashboard.groups[2].cards.some((c) => c.focus_id === second.order_id))
  assert.equal((await get('dashboard/today', '运营')).body.data.groups[5].cards.length, 0)
}
