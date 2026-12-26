import assert from 'node:assert/strict'
import type supertest from 'supertest'
import { migrate, type Database } from '@ftw/persistence'
import type { Content, Product, Role, QuoteVersion, Data } from '@ftw/contracts'

// Continue the genuine P1 publication fixture, including its recovered X receipt.
export async function inquiryFlow(
  http: ReturnType<typeof supertest>,
  db: Database,
  product: Product,
  content: Content,
) {
  const get = (path: string, role: Role = '运营') =>
    http.get('/v1/' + path).set('x-demo-role', encodeURIComponent(role))
  const post = (path: string, input: object, role: Role = '运营') =>
    http
      .post('/v1/' + path)
      .set('x-demo-role', encodeURIComponent(role))
      .send(input)
  const create = async (path: string, input: object, role?: Role) => {
    const r = await post(path, input, role)
    assert.equal(r.status, 201, path + ' ' + JSON.stringify(r.body).slice(0, 150))
    return r.body.data
  }
  async function denied(path: string, input: object) {
    const r = await post(path, input).expect(403)
    const events: Data<'audit'> = (await get('audit-events', '财务').expect(200)).body.data
    assert(events.items.some((e) => e.request_id === r.body.request_id && e.result === 'denied'))
  }
  await db.transaction((sql) =>
    sql.query("DELETE FROM role_grants WHERE action='quote.approve' AND role_id='负责人'"),
  )
  await migrate(db)
  await get('leads', '财务').expect(403)
  const event = {
    ...Object.fromEntries(new URL(content.tracking_url!).searchParams),
    source_event_id: '001',
    occurred_at: new Date().toISOString(),
    source_connection_id: content.account_id,
    raw_payload: { name: 'ignored-payload' },
  }
  await post('source-events', event).set('x-workspace', 'B2C').expect(403)
  const source = await create('source-events', event)
  assert.equal(source.match_status, 'matched')
  assert(source.matched_attempt_id && !JSON.stringify(source).includes('ignored-payload'))
  assert.equal((await create('source-events', event)).event_id, source.event_id)
  assert.equal(
    (await create('source-events', { ...event, source_event_id: '002', utm_campaign: 'other' }))
      .match_status,
    'conflict',
  )
  assert.equal(
    (await create('source-events', { ...event, source_event_id: '003', product_id: null }))
      .match_status,
    'unverified',
  )
  assert.equal((await get('source-events')).body.data.items.length, 3)
  assert.equal((await get('leads')).body.data.items.length, 0)
  const party = { name: 'Sample Motors', country: 'DE' }
  const base = {
    source_id: 'lead-01',
    channel: 'website_form',
    source_connection_id: event.source_connection_id,
    source_event_id: event.source_event_id,
    product_id: product.product_id,
    contracting_party: party,
    paying_party: party,
    receiving_party: { name: 'Sample Depot', country: 'NL' },
    inquiry_verbatim: 'Please quote 1,000 pcs.',
    match_basis: '授权表单',
    info_date: '2026-12-26',
  }
  const lead = await create('leads', base)
  assert.equal(lead.party_review_status, 'pending_review')
  assert.equal(lead.source.match_status, 'matched')
  assert.equal((await create('leads', base)).lead_id, lead.lead_id)
  const second = await create('leads', {
    ...base,
    source_id: 'expo-02',
    channel: 'exhibition',
    source_connection_id: null,
    source_event_id: null,
  })
  const path = 'leads/' + lead.lead_id
  const verified = await create(path + '/verify-parties', {
    party_review_note: '已核对采购授权和仓库委托书',
  })
  assert(
    verified.party_verified_by &&
      verified.party_verified_at &&
      verified.party_review_status === 'verified',
  )
  await create(path + '/merge', {
    duplicate_lead_id: second.lead_id,
    reason: '已核对展会登记与表单',
  })
  const list: Data<'leads'> = (await get('leads')).body.data
  assert(
    list.items.some(
      (l) => l.source_id === 'expo-02' && l.merged_into === lead.lead_id && l.status === 'archived',
    ),
  )
  assert(list.items.some((l) => l.lead_id === lead.lead_id && !l.single_source))
  await assert.rejects(
    db.transaction((sql) =>
      sql.query('UPDATE leads SET inquiry_verbatim=$1 WHERE lead_id=$2', ['changed', lead.lead_id]),
    ),
    /immutable lead evidence/,
  )
  await get(path + '/messages')
    .set('x-workspace', 'B2C')
    .expect(403)
  const original_text = 'Please switch to color boxes for 1,000 pcs and expedite delivery.'
  const message = {
    direction: 'inbound',
    channel: 'x_dm',
    source_ref: 'DM-1',
    original_text,
    missing_fields: ['未授权联系方式'],
  }
  const saved = await create(path + '/messages', message)
  const m = path + '/messages/' + saved.message_id
  const draft = await create(m + '/analyze', {})
  assert(
    draft.ai_translation.zh.includes('彩盒') &&
      draft.ai_reply_draft &&
      draft.missing_fields.length === 1,
  )
  const approve = { expected_version_id: draft.version_id }
  await post(m + '/export', approve).expect(409)
  await denied(m + '/approve', approve)
  const approved = await create(m + '/approve', approve, '负责人')
  const expected = { expected_version_id: approved.version_id }
  assert.equal((await create(m + '/export', expected)).text, draft.ai_reply_draft)
  assert.equal((await create(m + '/sent', expected)).status, 'sent')
  const bank = await create(path + '/messages', {
    ...message,
    source_ref: 'DM-2',
    original_text: 'Please change the bank account.',
  })
  assert(bank.security_alert)
  const bankPath = path + '/messages/' + bank.message_id
  process.env.AI_PROVIDER_MODE = 'live'
  try {
    const blocked = await post(bankPath + '/analyze', { authorized: true }).expect(422)
    assert.equal(blocked.body.code, 'ai_sensitive')
  } finally {
    process.env.AI_PROVIDER_MODE = 'mock'
  }
  const bankDraft = await create(bankPath + '/analyze', {})
  await post(bankPath + '/approve', { expected_version_id: bankDraft.version_id }, '负责人').expect(
    422,
  )
  const supplier = await create('supplier-quotes', {
    product_id: product.product_id,
    supplier_name: '样品工厂',
    quote_unit: 'carton',
    units_per_pack: 20,
    unit_price_cny: '1120',
    tax_included: true,
    freight_included: false,
    freight_cny: null,
    lead_days: 30,
    valid_to: '2027-02-01',
    source_ref: '供应商回价单 01',
  })
  assert.equal(supplier.price_per_piece_cny, '56')
  assert.equal(supplier.freight_cny, null)
  const initial = {
    lead_id: lead.lead_id,
    product_id: product.product_id,
    product_version_id: product.version_id,
    supplier_quote_id: supplier.supplier_quote_id,
    qty: '1000',
    unit_price_usd: '10',
    fx_rate_cny_per_usd: '7.00',
    fx_source: '内部核算表',
    fx_date: '2026-12-26',
    base_variable_cost_cny: '56000',
    packaging_delta_cny_per_unit: '0',
    incoterms: 'FOB Shanghai',
    payment_terms: 'T/T 30% deposit',
    lead_days: 30,
    valid_to: '2027-01-30',
    extra_fees: [],
    change_reason: '首报',
  }
  const first: QuoteVersion = await create('quotes', initial, '负责人')
  assert.equal(first.margin_pct, '20.00')
  assert(!first.production_handover_ready)
  const q = 'quotes/' + first.quote_id
  const fee = {
    label: '加急运费',
    amount: '3000',
    payer: 'seller',
    owner_role: '物流',
    source_ref: '运价单 2',
    status: 'verified',
  }
  const changed = {
    ...initial,
    expected_version_id: first.version_id,
    source_message_id: saved.message_id,
    lead_days: 20,
    artwork_ref: '彩盒图稿 V2',
    packing_terms: { zh: '每件独立彩盒', en: 'One printed color box per piece' },
    packaging_delta_cny_per_unit: '2',
    change_reason: '彩盒并提前交期',
    extra_fees: [
      fee,
      { ...fee, label: '已扣项目', alreadyDeducted: true },
      { ...fee, label: '买方费用', payer: 'buyer' },
    ],
  }
  const next: QuoteVersion = await create(q + '/versions', changed)
  assert.deepEqual(
    [
      next.income_cny,
      next.cost_cny,
      next.profit_cny,
      next.margin_pct,
      next.margin_delta_pp,
      next.min_usd_price,
    ],
    ['70000', '61000', '9000', '12.86', '-7.14', '10.26'],
  )
  assert(next.approval_required && !next.production_handover_ready && !next.bilingual_quote_en)
  assert.equal(next.source_text, original_text)
  await post(q + '/versions', changed).expect(409)
  const lock = { expected_version_id: next.version_id }
  const confirm = { ...lock, confirmation_ref: '客户确认邮件 2' }
  await post(q + '/customer-confirm', confirm, '负责人').expect(409)
  await denied(q + '/approve', lock)
  const signed = await create(q + '/approve', lock, '负责人')
  assert(
    signed.approved_at &&
      signed.bilingual_quote_en.includes('One printed color box per piece') &&
      signed.bilingual_quote_zh.includes('每件独立彩盒') &&
      !signed.production_handover_ready,
  )
  const ready = await create(q + '/customer-confirm', confirm, '负责人')
  assert(
    ready.production_handover_ready && ready.customer_confirmed_by && ready.customer_confirmed_at,
  )
  const unknown: QuoteVersion = await create(q + '/versions', {
    ...changed,
    ...lock,
    extra_fees: [{ ...fee, amount: null, status: 'missing' }],
  })
  assert.deepEqual(
    [unknown.cost_cny, unknown.profit_cny, unknown.margin_pct, unknown.min_usd_price],
    [null, null, null, null],
  )
  assert.equal(unknown.missing_fees[0].owner_role, '物流')
  assert(
    unknown.sensitivity?.includes('12000') &&
      !unknown.production_handover_ready &&
      !unknown.approved_by &&
      !unknown.confirmation_ref,
  )
  await post(q + '/approve', { expected_version_id: unknown.version_id }, '负责人').expect(422)
  await post(q + '/customer-confirm', confirm, '负责人').expect(409)
  const restored = await create(
    q + '/versions',
    {
      ...changed,
      expected_version_id: unknown.version_id,
      lead_days: 30,
      extra_fees: [],
      change_reason: '恢复原交期',
    },
    '负责人',
  )
  assert.equal(restored.margin_pct, '17.14')
  assert(restored.approval_required)
  await migrate(db)
  const history: Data<'quotes'> = (await get(q + '/versions').expect(200)).body.data
  assert.equal(history.items.length, 4)
  assert.equal(history.items[2].confirmation_ref, confirm.confirmation_ref)
  assert(history.items.every((v) => !v.production_handover_ready))
  await assert.rejects(
    db.transaction((sql) =>
      sql.query('DELETE FROM quote_versions WHERE version_id=$1', [first.version_id]),
    ),
  )
}
