import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import supertest from 'supertest'
import { migrate, seed, type Database } from '@ftw/persistence'
import type { Data, Member, QuotaPolicy } from '@ftw/contracts'
import { app } from './app'

export async function opsFlow(db: Database) {
  const previous = process.env
  const email = 'owner@ops.test',
    password = randomUUID()
  const files = new Map<string, Buffer>()
  let calls = 0
  let onCall: (() => Promise<void>) | undefined
  const stub = createServer(async (req, res) => {
    calls++
    req.resume()
    if (onCall) await onCall()
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        usage: { prompt_tokens: 100, completion_tokens: 25 },
        choices: [{ message: { content: '{"sku":"P-10"}' } }],
      }),
    )
  })
  stub.listen(0, '127.0.0.1')
  await once(stub, 'listening')
  const address = stub.address()
  assert(address && typeof address !== 'string')
  process.env = {
    ...previous,
    AUTH_MODE: 'session',
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    TRUST_PROXY: '1',
    AI_PROVIDER_MODE: 'mock',
    CHANNEL_PUBLISH_MODE: 'mock',
    AI_TEXT_BASE_URL: 'http://127.0.0.1:' + address.port,
    AI_TEXT_MODEL: 'test-copy',
    AI_TEXT_API_KEY: randomUUID(),
    OPENAI_API_KEY: '',
    AI_IMAGE_API_KEY: '',
  }
  const server = await app({
    db,
    redis: async () => false,
    storage: {
      async save(k, v) {
        files.set(k, v)
      },
      async remove(k) {
        files.delete(k)
      },
      async read(k) {
        return files.get(k)!
      },
      async preview() {
        return ''
      },
    },
  })
  try {
    await migrate(db)
    await seed(db)
    const http = supertest(server.getHttpServer())
    const login = (email: string, password: string) =>
      http.post('/v1/auth/login').send({ email, password })
    const cookie = (res: supertest.Response) => String(res.headers['set-cookie'][0]).split(';')[0]
    const first = await login(email, password)
      .set('X-Forwarded-Proto', 'https')
      .expect(200)
      .expect('X-Content-Type-Options', 'nosniff')
      .expect('X-Frame-Options', 'DENY')
      .expect('Referrer-Policy', 'no-referrer')
    assert.match(first.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Lax/i)
    const owner = cookie(first)
    const get = (path: string, token = owner) => http.get('/v1/' + path).set('Cookie', token)
    const post = (path: string, body: object, token = owner) =>
      http
        .post('/v1/' + path)
        .set('Cookie', token)
        .send(body)
    const query = (sql: string) => db.transaction(async (c) => (await c.query(sql)).rows)
    const ownerId = (await get('auth/me').expect(200)).body.data.user_id
    const reset = (id: string) => 'users/' + id + '/reset-password'
    const change = async (email: string, current: string) => {
      const token = cookie(await login(email, current).expect(200))
      assert.equal((await get('auth/me', token).expect(200)).body.data.must_change_password, true)
      await get('products', token).expect(403)
      const next = randomUUID()
      await post('auth/password', { current_password: current, new_password: next }, token).expect(
        200,
      )
      assert.equal((await get('auth/me', token).expect(200)).body.data.must_change_password, false)
      return { token, next }
    }
    const create = async (role: '运营' | '管理员', email: string) => {
      const initial = randomUUID()
      const users: Member[] = (
        await post('users', { role, email, password: initial, display_name: role + '一组' }).expect(
          201,
        )
      ).body.data
      const user = users.find((u) => u.email === email)!
      return { ...(await change(email, initial)), ...user }
    }
    const ops = await create('运营', 'sales@ops.test')
    const admin = await create('管理员', 'admin@ops.test')
    const another = cookie(await login(ops.email, ops.next).expect(200))
    await post(reset(ownerId), {}).expect(409)
    await post(reset(ownerId), {}, admin.token).expect(403)
    const rejected = await post(reset(admin.user_id), {}, ops.token).expect(403)
    await post(reset(ops.user_id), { temporary_password: 'short' }).expect(422)
    const result = await post(reset(ops.user_id), {})
      .expect(200)
      .expect('Cache-Control', /no-store/)
    const generated = result.body.data.temporary_password
    assert.equal(generated.length, 16)
    for (const token of [ops.token, another]) await get('auth/me', token).expect(401)
    await login(ops.email, ops.next).expect(401)
    await change(ops.email, generated)
    const custom = randomUUID()
    await post(reset(ops.user_id), { temporary_password: custom }, admin.token).expect(200)
    const renewed = await change(ops.email, custom)
    const audit = (await query(
      "SELECT * FROM audit_events WHERE action='user.reset_password'",
    )) as { request_id: string; result: string }[]
    assert(audit.some((a) => a.request_id === rejected.body.request_id && a.result === 'denied'))
    assert.equal(audit.filter((a) => a.result === 'ok').length, 2)
    const log = JSON.stringify(await query('SELECT * FROM audit_events'))
    for (const secret of [custom, generated, ops.next]) assert(!log.includes(secret))

    const dashboard = async (token = owner): Promise<Data<'aiUsage'>> =>
      (await get('ai/usage', token).expect(200)).body.data
    const base = (await dashboard()).policy
    assert.deepEqual(base, {
      daily_text_limit: 200,
      monthly_text_limit: 3000,
      daily_image_limit: 40,
      monthly_image_limit: 500,
      enforce_in_mock: false,
      text_unit_cost_cny: null,
      image_unit_cost_cny: null,
    })
    const policy: QuotaPolicy = {
      ...base,
      daily_text_limit: 1,
      daily_image_limit: 1,
      enforce_in_mock: true,
    }
    await post('ai/quota', policy, renewed.token).expect(403)
    await post('ai/quota', { ...policy, daily_text_limit: 0 }).expect(422)
    await post('ai/quota', policy, admin.token).expect(200)
    const fact = (value: string | number) => ({
      value,
      allowed: true,
      verification: 'verified',
      source_ref: 'spec',
    })
    const product = (
      await post('products', {
        sku: 'OPS-01',
        name_zh: '钢件',
        name_en: 'Steel',
        pack_code: 'general',
        pack_version_id: 'general_1_0',
        flags: { fitment: false, aftermarket: false, dimensions: false, installation: false },
        change_reason: '建档',
        facts: { material: fact('钢'), units_per_pack: fact(10) },
      }).expect(201)
    ).body.data
    const source = {
      product_version_id: product.version_id,
      pack_version_id: product.pack_version_id,
    }
    const visual = { ...source, reference_asset_ids: [], channel: 'x', size: '1024x1024' }
    const image = (await post('visuals', visual).expect(201)).body.data
    const blocked = async (path: string, body: object) => {
      const res = await post(path, body).expect(429)
      assert.equal(res.body.code, 'ai_quota_exceeded')
    }
    await blocked('visuals', visual)
    const draft = {
      ...source,
      asset_version_ids: [image.version_id],
      channels: ['x'],
      market: 'us',
      locale: 'en',
      campaign_id: 'quota',
    }
    await blocked('drafts', { ...draft, channels: ['x', 'wordpress'] })
    await post('drafts', draft, renewed.token).expect(201)
    await blocked('drafts', draft)
    const extract = { pack_code: 'general', raw_text: 'SKU: P-10, 材质: steel' }
    await blocked('products/extract', extract)
    const stats = await dashboard()
    assert.deepEqual(
      [stats.daily_text, stats.monthly_text, stats.daily_image, stats.monthly_image],
      [1, 1, 1, 1],
    )
    assert.equal(stats.members.find((row) => row.user_id === ops.user_id)?.monthly_text, 1)
    assert.equal((await dashboard(renewed.token)).members.length, 1)
    assert.equal(stats.estimated_cost_cny, null)
    assert.equal(stats.total_tokens, null)
    await post('ai/quota', { ...policy, daily_text_limit: 2 }).expect(200)
    const concurrent = await Promise.all([
      post('products/extract', extract),
      post('products/extract', extract),
    ])
    assert.deepEqual(concurrent.map((r) => r.status).sort(), [201, 429])
    await post('ai/quota', { ...policy, daily_text_limit: null, monthly_text_limit: 2 }).expect(200)
    await blocked('products/extract', extract)
    await post('ai/quota', { ...policy, daily_text_limit: 10 }).expect(200)
    const party = { name: 'Sample Motors', country: 'DE' }
    const lead = (
      await post('leads', {
        source_id: 'ops-01',
        channel: 'exhibition',
        product_id: product.product_id,
        contracting_party: party,
        paying_party: party,
        receiving_party: party,
        inquiry_verbatim: 'Please quote 10 pcs.',
        match_basis: '展会',
        info_date: '2026-12-26',
      }).expect(201)
    ).body.data
    const path = 'leads/' + lead.lead_id + '/messages'
    const message = (
      await post(path, {
        direction: 'inbound',
        channel: 'x_dm',
        source_ref: 'DM-1',
        original_text: 'Please quote 10 pcs.',
        missing_fields: [],
      }).expect(201)
    ).body.data
    await post(path + '/' + message.message_id + '/analyze', {}).expect(201)
    assert.equal((await dashboard()).daily_text, 3)
    await migrate(db)
    const ledger = (await query(
      'SELECT operation,estimated_cost_cny FROM ai_usage_events ORDER BY operation',
    )) as { operation: string; estimated_cost_cny: null }[]
    assert.deepEqual(
      ledger.map((row) => row.operation),
      ['draft', 'extract', 'inquiry', 'visual'],
    )
    assert(ledger.every((row) => row.estimated_cost_cny === null))
    await assert.rejects(query('DELETE FROM ai_usage_events'), /append-only history/)
    await assert.rejects(
      query('UPDATE ai_quota_policies SET daily_text_limit=null'),
      /append-only history/,
    )
    process.env.AI_PROVIDER_MODE = 'live'
    await post('ai/quota', { ...policy, enforce_in_mock: false, text_unit_cost_cny: '0.8' }).expect(
      200,
    )
    let reserved: number | undefined
    onCall = async () => {
      const response = await get('ai/usage')
      reserved = response.body.data?.daily_text_held
    }
    await post('products/extract', extract).expect(201)
    assert.equal(reserved, 1)
    await blocked('products/extract', extract)
    assert.equal(calls, 1)
    const live = await dashboard()
    assert.equal(live.total_tokens, 125)
    assert.equal(live.daily_text, 1)
    assert.equal(live.daily_text_held, 0)
    const [charge] = (await query(
      "SELECT estimated_cost_cny::text AS cost FROM ai_usage_events WHERE mode='live'",
    )) as { cost: string }[]
    assert.equal(Number(charge.cost), 0.1)
    const denied = (await query(
      "SELECT evidence_ref FROM audit_events WHERE result='denied' AND reason_code='ai_quota_exceeded'",
    )) as { evidence_ref: string }[]
    assert(denied.some((row) => JSON.parse(row.evidence_ref).daily.remaining === 0))
    for (let i = 0; i < 11; i++) {
      const attempt = await login(i % 2 ? 'UNKNOWN@ops.test' : 'unknown@ops.test', randomUUID())
        .set('X-Forwarded-For', '192.0.2.' + (i + 1))
        .expect(i === 10 ? 429 : 401)
      if (i === 10) assert.equal(attempt.body.code, 'login_rate')
    }
    for (let i = 0; i <= 30; i++) {
      const attempt = await http
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '192.0.2.100')
        .send({ email: 'invalid' + i + '@ops.test', password: randomUUID() })
        .expect(i === 30 ? 429 : 401)
      if (i === 30) assert.equal(attempt.body.code, 'login_rate')
    }
  } finally {
    process.env = previous
    stub.close()
    stub.closeAllConnections()
    await server.close()
  }
}
