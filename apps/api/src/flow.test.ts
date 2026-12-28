import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import sharp from 'sharp'
import supertest from 'supertest'
import { app } from './app'
import { inquiryFlow } from './inquiry-flow'
import { fulfillmentFlow } from './fulfillment-flow'
import { financeFlow } from './finance-flow'
import { importFlow } from './import-flow'
import { documentsFlow } from './documents-flow'
import { opsFlow } from './ops-flow'
import {
  migrate,
  Session,
  demo,
  oauthTokenStore,
  seed,
  due,
  delivered,
  processJob,
  createConnector,
  type Database,
} from '@ftw/persistence'
import {
  type Data,
  type Content,
  type Product,
  type Role,
  Channel,
  ErrorBody,
  validateTracking,
  tracking,
  templates,
  IndustryPack,
} from '@ftw/contracts'
test('行业字段约束与追踪白名单', () => {
  const p = templates()[0]
  assert(!IndustryPack.safeParse({ ...p, schema: [...p.schema, ...p.schema] }).success)
  const url = tracking('wordpress', 'demo', 'a', 'b', 'https://shop.test/p/')
  assert(validateTracking(url))
  assert(!validateTracking(url.replace('site', 'social')))
  assert(!validateTracking(url + '&product_id=a'))
})
test('迁移、Nest /v1 与发布处理器 • 模拟对象存储和队列', async (t) => {
  process.env.AUTH_MODE = 'demo'
  process.env.AI_PROVIDER_MODE = 'mock'
  process.env.CHANNEL_PUBLISH_MODE = 'mock'
  const objects = new Map<string, Buffer>()
  let onSave: (() => Promise<void>) | undefined
  const { pg, db } = memoryDatabase()
  t.after(() => pg.close())
  await migrate(db)
  await t.test('OAuth • 并发换取、重跑迁移、跨实例解密与指纹切换', async () => {
    const env = { TOKEN_ENCRYPTION_KEY: randomUUID() }
    const fingerprint = randomUUID()
    const seed = { accessToken: randomUUID(), refreshToken: randomUUID() }
    const next = { accessToken: randomUUID(), refreshToken: randomUUID(), expiresIn: 7200 }
    let exchanges = 0
    const rotate = () =>
      oauthTokenStore(db, env).refresh('x', fingerprint, seed, async (token) => {
        exchanges++
        assert(token === seed.refreshToken)
        return next
      })
    const [first, second] = await Promise.all([rotate(), rotate()])
    assert.equal(exchanges, 1)
    assert(first?.accessToken === next.accessToken && second?.refreshToken === next.refreshToken)
    assert(first.expiresAt && first.expiresAt > Date.now() + 7000000)
    await migrate(db)
    const store = oauthTokenStore(db, env)
    const saved = await store.load('x', fingerprint)
    assert(saved?.accessToken === next.accessToken && saved.refreshToken === next.refreshToken)
    assert.equal(saved.expiresAt, first.expiresAt)
    const rows = (await pg.query('SELECT * FROM connector_oauth_tokens')).rows
    assert.equal(rows.length, 1)
    for (const value of [seed.accessToken, seed.refreshToken, next.accessToken, next.refreshToken])
      assert(!JSON.stringify(rows).includes(value))
    await assert.rejects(
      oauthTokenStore(db, { TOKEN_ENCRYPTION_KEY: randomUUID() }).load('x', fingerprint),
    )
    const changed = randomUUID()
    assert.equal(await store.load('x', changed), null)
    const rotated = await store.refresh('x', changed, seed, async (token) =>
      token === seed.refreshToken ? seed : null,
    )
    assert(rotated?.refreshToken === seed.refreshToken)
    assert.equal(await store.load('x', fingerprint), null)
  })
  await seed(db)
  await seed(db)
  await pg.query("UPDATE workspace_settings SET landing_url='https://shop.test/p/'")
  const server = await app({
    db,
    redis: async () => true,
    storage: {
      async save(key, bytes) {
        objects.set(key, bytes)
        const after = onSave
        onSave = undefined
        await after?.()
      },
      async remove(key) {
        objects.delete(key)
      },
      async read(key) {
        return objects.get(key)!
      },
      async preview() {
        return 'mock'
      },
    },
  })
  t.after(() => server.close())
  const http = supertest(server.getHttpServer())
  const ops: Role = '运营',
    owner: Role = '负责人',
    editor: Role = '资料员'
  const get = (path: string, role: Role = ops) =>
    http.get('/v1/' + path).set('x-demo-role', encodeURIComponent(role))
  const post = (path: string, body: object, role: Role = ops) =>
    http
      .post('/v1/' + path)
      .set('x-demo-role', encodeURIComponent(role))
      .send(body)
  const file = (bytes: Buffer, role: Role = ops, productId?: string) =>
    http
      .post('/v1/media' + (productId === undefined ? '' : '?product_id=' + productId))
      .set('x-demo-role', encodeURIComponent(role))
      .attach('file', bytes, 'demo.png')
  const expectStatus = (code: number) => (r: supertest.Response) =>
    assert.equal(r.status, code, JSON.stringify(r.body).slice(0, 500))
  await get('health').expect(200)
  await get('connectors/status', '财务').expect(403)
  assert.deepEqual((await get('connectors/status').expect(200)).body.data, {
    mode: 'mock',
    facebook_page: { ready: false },
    x: { ready: false, auth_mode: null },
    wordpress: { ready: false },
  })
  await get('ai/status', '财务').expect(403)
  const ai = (await get('ai/status').expect(200)).body.data
  assert.equal(ai.mode, 'mock')
  assert.equal(ai.image.ready, false)
  assert(!/key|authorization/i.test(JSON.stringify(ai)))
  await get('industry-packs/auto/versions/1.0').expect(200)
  await get('products').set('x-store-id', 'other').expect(403)
  const products: Product[] = (await get('products').expect(expectStatus(200))).body.data.items
  assert.equal(products.length, 2)
  await t.test('商品提取只读、岗位限制与敏感信息拦截', async () => {
    const input = { pack_code: 'general', raw_text: 'SKU: ABC-1；材质：钢；装箱数：24件/箱' }
    for (const role of [ops, '财务'] as const)
      await post('products/extract', input, role).expect(403)
    const blocked = await post(
      'products/extract',
      { ...input, raw_text: '银行账户及密码' },
      editor,
    ).expect(422)
    assert.equal(blocked.body.code, 'ai_sensitive')
    const result = (await post('products/extract', input, editor).expect(201)).body.data
    assert.equal(result.sku, 'ABC-1')
    assert.equal(result.name_en, undefined)
    assert.equal(result.facts.material.value, '钢')
    assert.equal(result.facts.units_per_pack.value, 24)
    assert(!('verification' in result.facts.material))
    assert.equal((await get('products').expect(200)).body.data.items.length, 2)
    const events = (await pg.query("SELECT * FROM audit_events WHERE action='product.extract'"))
      .rows
    assert.equal(events.length, 1)
    assert(!JSON.stringify(events).includes('ABC-1'))
  })
  const car = products.find((p) => p.pack_code === 'auto')!
  assert.equal(car.facts.oe_no.value, '001207')
  const create = {
    sku: 'DEMO',
    name_zh: '测试',
    name_en: 'demo',
    flags: car.flags,
    pack_code: 'general',
    pack_version_id: 'general_1_0',
    facts: {},
    change_reason: '新增',
  }
  const copy = (await post('products', create, editor).expect(expectStatus(201))).body.data
  assert.equal(copy.tasks.length, 2)
  await post(
    'products',
    { ...create, sku: 'BAD', facts: { units_per_pack: { ...car.facts.oe_no, value: 0 } } },
    editor,
  ).expect(422)
  await file(Buffer.from('bad')).expect(415)
  const png = await sharp({ create: { width: 3, height: 4, channels: 3, background: '#fff' } })
    .png()
    .toBuffer()
  const image: Data<'asset'> = (await file(png, ops, car.product_id).expect(expectStatus(201))).body
    .data
  assert.deepEqual(image.product_ids, [car.product_id])
  assert.equal(image.rights_status, 'approved')
  assert.deepEqual(image.channels, Channel.options)
  assert.deepEqual(image.regions, ['us'])
  assert.equal(image.sha256, createHash('sha256').update(png).digest('hex'))
  const channels = [
    'wordpress',
    'x',
    'facebook_page',
    'facebook_group',
    'catalogue',
    'email',
    'facebook_profile',
  ]
  const draft = {
    product_version_id: car.version_id,
    pack_version_id: car.pack_version_id,
    asset_version_ids: [image.version_id],
    market: 'us',
    locale: 'en',
    campaign_id: 'demo',
    channels,
  }
  const contents: Content[] = (await post('drafts', draft).expect(expectStatus(201))).body.data
    .contents
  assert.equal(contents.length, 7)
  for (const c of contents) {
    assert(validateTracking(c.tracking_url!))
    assert(!JSON.stringify(c.payload).includes('brand_review'))
  }
  const check = async (c: Content, role: Role = ops): Promise<Data<'report'>> =>
    (
      await post(
        'contents/' + c.version_id + '/preflight',
        { translation_verified: true },
        role,
      ).expect(expectStatus(201))
    ).body.data
  assert.deepEqual((await check(contents[0])).findings, [])
  const visual = {
    product_version_id: car.version_id,
    pack_version_id: car.pack_version_id,
    reference_asset_ids: [image.version_id],
    channel: 'x',
    size: '1280x720',
    quality: 'low',
  }
  await t.test('生成按岗位授权，越权请求均有对应拒绝审计', async () => {
    async function denied(role: Role, path: string, body: object, action: string) {
      const response = await post(path, body, role).expect(403)
      assert.equal(response.body.code, 'scope_denied')
      const events: Data<'audit'> = (await get('audit-events', '财务').expect(200)).body.data
      const event = events.items.find((e) => e.request_id === response.body.request_id)
      assert(event)
      assert.equal(event.role_id, role)
      assert.equal(event.action, action)
      assert.equal(event.result, 'denied')
      assert.equal(event.reason_code, 'scope_denied')
    }
    for (const role of [editor, '管理员', '财务'] as const) {
      await denied(role, 'visuals', visual, 'generate')
      await denied(role, 'drafts', draft, 'generate')
    }
    await denied(ops, 'products', create, 'catalog')
    await denied(ops, 'media/' + image.version_id + '/reviews', {}, 'review')
    await denied(ops, 'contents/' + contents[0].version_id + '/approvals', {}, 'approve')
  })
  await post('visuals', { ...visual, size: '1x1' }).expect(422)
  const style_note = '浅灰水泥台面，突出金属拉丝质感。Soft daylight, brushed steel. '.repeat(9)
  assert(style_note.length > 300)
  const generated: Data<'visual'> = (
    await post('visuals', { ...visual, style_note }).expect(expectStatus(201))
  ).body.data
  assert.deepEqual(generated.product_ids, [car.product_id])
  assert.equal(generated.kind, 'derived')
  assert.deepEqual(generated.parents, [image.version_id])
  assert.equal(generated.rights_status, 'approved')
  assert.deepEqual(generated.channels, image.channels)
  assert.deepEqual(generated.regions, image.regions)
  assert.equal(generated.width_px, 1280)
  assert.equal(generated.height_px, 720)
  const row = (
    await pg.query<{ source_ref: string; object_ref: string; parent_version_id: string }>(
      "SELECT m.source_ref,m.object_ref,p.parent_version_id FROM media_versions m JOIN media_parents p ON m.version_id=p.media_version_id WHERE m.kind='derived'",
    )
  ).rows[0]
  assert.equal(row.source_ref, 'AI生图 · mock')
  assert.equal(row.parent_version_id, image.version_id)
  assert.equal((await sharp(objects.get(row.object_ref + '.preview')).metadata()).width, 720)
  const listMedia = async (productId?: string): Promise<Data<'asset'>[]> =>
    (await get(productId ? 'media?product_id=' + productId : 'media').expect(200)).body.data.items
  await t.test('商品图库、上传作用域和跨商品引用隔离，保留无归属旧上传', async () => {
    const before = objects.size
    for (const [id, status] of [
      ['', 422],
      ['bad!', 422],
      ['missing', 403],
    ] as const) {
      await get('media?product_id=' + id).expect(status)
      await file(png, ops, id).expect(status)
    }
    await get('media?product_id=' + car.product_id)
      .set('x-entity-id', 'other')
      .expect(403)
    await file(png, ops, car.product_id).set('x-tenant-id', 'other').expect(403)
    assert.equal(objects.size, before)
    const other = { product_version_id: copy.version_id, pack_version_id: copy.pack_version_id }
    await post('visuals', { ...visual, ...other }).expect(403)
    await post('drafts', {
      ...draft,
      ...other,
      asset_version_ids: [generated.version_id],
    }).expect(403)
    const orphan = (await file(png).expect(201)).body.data
    assert.deepEqual(orphan.product_ids, [])
    assert.equal((await listMedia()).length, 3)
    assert.deepEqual(await listMedia(copy.product_id), [])
    const b = (await file(png, owner, copy.product_id).expect(201)).body.data
    assert.deepEqual(await listMedia(copy.product_id), [b])
    assert.deepEqual(await listMedia(car.product_id), [generated, image])
  })
  await t.test('长提示词仍拦截密钥、邮箱、电话和链接，超过 600 字拒绝', async () => {
    for (const value of [
      'sk-' + randomUUID(),
      'demo' + '@example.test',
      '1'.repeat(11),
      'https://example.test',
    ]) {
      const denied = await post('visuals', {
        ...visual,
        style_note: style_note + value,
      }).expect(422)
      assert.equal(denied.body.code, 'ai_sensitive')
    }
    await post('visuals', { ...visual, style_note: '光'.repeat(601) }).expect(422)
  })
  const withVisual = {
    ...draft,
    channels: ['catalogue'],
    asset_version_ids: [generated.version_id],
  }
  const visualDraft = (await post('drafts', withVisual).expect(201)).body.data.contents[0]
  assert.deepEqual((await check(visualDraft)).findings, [])
  async function consume(options?: Parameters<typeof processJob>[2]) {
    for (const ref of await due(db)) {
      await delivered(db, ref.event_id)
      await processJob(db, ref, options)
      await processJob(db, ref, options)
    }
  }
  for (const [i, scenario] of ['ok', 'timeout_then_reconcile', 'unauthorized'].entries()) {
    const c = contents[i],
      report = await check(c)
    assert.deepEqual(report.findings, [])
    const path = 'contents/' + c.version_id + '/approvals'
    const approve = {
      report_id: report.report_id,
      payload_hash: c.payload_hash,
      account_id: c.account_id,
      action: c.action,
    }
    if (i === 0) {
      const denied = await post(path, approve, '财务').expect(403)
      assert(ErrorBody.safeParse(denied.body).success)
      const events: Data<'audit'> = (await get('audit-events', '财务').expect(200)).body.data
      assert(
        events.items.some((e) => e.request_id === denied.body.request_id && e.result === 'denied'),
      )
    }
    const approval_id: string = (await post(path, approve, owner).expect(expectStatus(201))).body
      .data.approval_id
    const req = {
      content_version_id: c.version_id,
      approval_id,
      connector_account_id: c.account_id,
      action: c.action,
      scenario,
    }
    const send = (key: string, body: object = req) =>
      post('publish-attempts', body).set('Idempotency-Key', key)
    await post('publish-attempts', req).expect(422)
    const a: Data<'attempt'> = (await send('same').expect(expectStatus(202))).body.data
    assert.equal((await send('same').expect(202)).body.data.attempt_id, a.attempt_id)
    assert.equal((await send('another').expect(202)).body.data.attempt_id, a.attempt_id)
    await send('same', { ...req, scenario: i === 0 ? 'unauthorized' : 'ok' }).expect(409)
    await consume()
    const read = async () => (await get(a.query_url.slice(4)).expect(200)).body.data
    if (i === 1) {
      assert.equal((await read()).phase, 'timeout')
      await post('publish-attempts/' + a.attempt_id + '/reconcile', {}).expect(202)
      await consume()
      assert.equal((await read()).external_post_id, '000-' + a.attempt_id)
    }
    assert.equal((await read()).status, i === 2 ? 'draft_fallback' : 'succeeded')
  }
  assert.equal((await pg.query('SELECT * FROM external_objects')).rows.length, 2)
  assert.equal((await pg.query("SELECT * FROM attempt_calls WHERE phase='submit'")).rows.length, 3)
  await t.test('006 · 来源、买家、译稿与报价变更 §6 A', () =>
    inquiryFlow(http, db, car, contents[1]),
  )
  await t.test('007 · 确认版转生产、发货放行与海外仓核销 §6 B', () => fulfillmentFlow(http, db))
  await t.test('008 · 多币种核销、三层利润、独立核验与五场景举证', () =>
    financeFlow(http, db, image.version_id),
  )
  await t.test('微调追加、追踪与审批复位，拒绝越权、危险输入和旧稿', async () => {
    const old = contents[0]
    const path = 'contents/' + old.version_id
    const url = path + '/revisions'
    const input = { title: 'Filter & care', body: 'Replacement for Demo A\nCheck <fit> & size' }
    for (const role of [editor, '财务'] as const) await post(url, input, role).expect(403)
    for (const body of ['\0', 'data:text/html', 'javascript:alert(1)', 'API key', ' '])
      await post(url, { ...input, body }).expect(422)
    assert((await get(path)).body.data.approval_id)
    const next: Content = (await post(url, input).expect(expectStatus(201))).body.data
    assert.notEqual(next.version_id, old.version_id)
    assert.notEqual(next.payload_hash, old.payload_hash)
    assert.equal(
      next.tracking_url,
      tracking(old.channel, 'demo', car.product_id, next.version_id, 'https://shop.test/p/'),
    )
    assert(!JSON.stringify(next.payload).includes(old.tracking_url!))
    assert.equal(next.approval_id, null)
    assert.equal(next.report, null)
    assert.deepEqual(next.evidence_map, old.evidence_map)
    assert.deepEqual(next.payload.images, old.payload.images)
    assert(next.payload.channel === 'wordpress')
    assert.equal(next.payload.cta, next.tracking_url)
    assert.equal(
      next.payload.body_html,
      '<p>Replacement for Demo A<br>Check &lt;fit&gt; &amp; size</p>',
    )
    const prior: Content = (await get(path)).body.data
    assert.equal(prior.approval_id, null)
    assert.deepEqual(prior.payload, old.payload)
    assert.equal((await post(url, input).expect(409)).body.code, 'stale_product')
    assert.deepEqual((await check(next)).findings, [])
    const events: Data<'audit'> = (await get('audit-events', '财务')).body.data
    assert(
      events.items.some((e) => e.action === 'content.revise' && e.object_id === next.version_id),
    )
    const x: Content = (
      await post('contents/' + contents[1].version_id + '/revisions', {
        title: 'OE',
        body: '中'.repeat(130),
      }).expect(201)
    ).body.data
    assert(x.payload.channel === 'x')
    assert.equal(x.payload.weighted_length, 287)
    assert(x.payload.text.endsWith(x.tracking_url!))
    const blocked = await check(x)
    assert(blocked.findings.some((f) => f.code === 'format_limit'))
    assert(blocked.findings.some((f) => f.code === 'aftermarket_statement'))
    const fixed: Content = (
      await post('contents/' + x.version_id + '/revisions', {
        title: 'OE 001207',
        body: 'Replacement for Demo A',
      }).expect(201)
    ).body.data
    assert.deepEqual((await check(fixed)).findings, [])
  })
  async function socialAttempt(scheduled_for?: string) {
    const c: Content = (await post('drafts', { ...draft, channels: ['facebook_page'] }).expect(201))
      .body.data.contents[0]
    const report = await check(c)
    const approved = (
      await post(
        'contents/' + c.version_id + '/approvals',
        {
          report_id: report.report_id,
          payload_hash: c.payload_hash,
          account_id: c.account_id,
          action: c.action,
        },
        owner,
      ).expect(201)
    ).body.data
    const body = {
      expected_mode: process.env.CHANNEL_PUBLISH_MODE,
      scheduled_for,
      content_version_id: c.version_id,
      approval_id: approved.approval_id,
      connector_account_id: c.account_id,
      action: c.action,
      scenario: 'ok',
    }
    const a: Data<'attempt'> = (
      await post('publish-attempts', body).set('Idempotency-Key', c.version_id).expect(202)
    ).body.data
    return {
      c,
      a,
      body,
      read: async () => (await get(a.query_url.slice(4)).expect(200)).body.data,
    }
  }
  const future = () => new Date(Date.now() + 86400000).toISOString()
  async function makeDue(id: string) {
    await pg.query(
      "UPDATE publish_attempts SET scheduled_for=now()-interval '1 second' WHERE attempt_id=$1",
      [id],
    )
  }
  await t.test('005 重跑、排期范围与防重、取消再排、到期提交及终态不可取消', async () => {
    const { a, body, read } = await socialAttempt(future())
    const send = (key: string, scheduled_for?: string) =>
      post('publish-attempts', { ...body, scheduled_for }).set('Idempotency-Key', key)
    const cancel = (id: string) => post('publish-attempts/' + id + '/cancel', {})
    assert.equal(a.status, 'scheduled')
    assert.equal(a.scheduled_for, body.scheduled_for)
    assert.equal(a.next_check_at, a.scheduled_for)
    assert.equal((await due(db)).length, 0)
    assert.equal(
      (await pg.query('SELECT 1 FROM outbox_events WHERE attempt_id=$1', [a.attempt_id])).rows
        .length,
      0,
    )
    await send('now').expect(409)
    assert.equal((await cancel(a.attempt_id).expect(200)).body.data.status, 'cancelled')
    assert.equal((await read()).next_check_at, null)
    await migrate(db)
    for (const delay of [-1000, 30000, 91 * 86400000]) {
      const error = await send('reschedule', new Date(Date.now() + delay).toISOString()).expect(422)
      assert.equal(error.body.code, 'invalid_schedule')
    }
    const rescheduled = (await send('reschedule', body.scheduled_for).expect(202)).body.data
    assert.notEqual(rescheduled.attempt_id, a.attempt_id)
    assert.equal(rescheduled.status, 'scheduled')
    assert.equal(
      (await send(body.content_version_id, body.scheduled_for).expect(202)).body.data.status,
      'cancelled',
    )
    await makeDue(rescheduled.attempt_id)
    const jobs = await due(db)
    assert.deepEqual(
      jobs.map((j) => [j.attempt_id, j.event_type]),
      [[rescheduled.attempt_id, 'submit']],
    )
    const path = rescheduled.query_url.slice(4)
    assert.equal((await get(path)).body.data.status, 'pending_receipt')
    assert.equal((await cancel(rescheduled.attempt_id).expect(409)).body.code, 'cannot_cancel')
    await consume()
    assert.equal((await get(path)).body.data.status, 'succeeded')
    await cancel(rescheduled.attempt_id).expect(409)
    const reset = await socialAttempt(future())
    await check(reset.c)
    await makeDue(reset.a.attempt_id)
    await consume()
    assert.equal((await reset.read()).status, 'failed')
    assert.equal(
      (await pg.query('SELECT 1 FROM attempt_calls WHERE attempt_id=$1', [reset.a.attempt_id])).rows
        .length,
      0,
    )
  })
  const requests: string[] = []
  let uploaded = Buffer.alloc(0)
  const stub = createServer(async (req, res) => {
    requests.push(req.method + ' ' + req.url)
    if (req.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      uploaded = Buffer.concat(chunks)
      // The platform accepted the post, but the original connection never returns a receipt.
      return
    }
    res.end(
      JSON.stringify({
        data: [
          {
            id: '123_77',
            message: social.c.tracking_url,
            permalink_url: 'https://www.facebook.com/123/posts/77',
          },
        ],
      }),
    )
  })
  stub.listen(0, '127.0.0.1')
  await once(stub, 'listening')
  t.after(() => {
    stub.close()
    stub.closeAllConnections()
  })
  const addr = stub.address()
  assert(addr && typeof addr !== 'string')
  const originalEnv = process.env
  const liveEnv = {
    CHANNEL_PUBLISH_MODE: 'live',
    FACEBOOK_PAGE_ID: '123',
    FACEBOOK_PAGE_ACCESS_TOKEN: randomUUID(),
    FACEBOOK_GRAPH_BASE_URL: 'http://127.0.0.1:' + addr.port,
    FACEBOOK_TIMEOUT_MS: '400',
  }
  process.env = { ...originalEnv, ...liveEnv }
  t.after(() => {
    process.env = originalEnv
  })
  const status = (await get('connectors/status').expect(200)).body.data
  assert.equal(status.mode, 'live')
  assert.deepEqual(status.facebook_page, { ready: true })
  assert(!JSON.stringify(status).includes(liveEnv.FACEBOOK_PAGE_ACCESS_TOKEN))
  const social = await socialAttempt()
  const connector = createConnector(
    {
      async write() {
        assert.fail()
      },
      async read() {
        assert.fail()
      },
    },
    liveEnv,
  )
  let reads = 0
  let original!: Buffer
  const options = {
    connector,
    async readMedia(key: string) {
      reads++
      original = objects.get(key)!
      return original
    },
  }
  await consume(options)
  assert.equal((await social.read()).phase, 'timeout')
  assert(uploaded.includes(original))
  await post('publish-attempts/' + social.a.attempt_id + '/reconcile', {}).expect(202)
  await consume(options)
  const recovered = await social.read()
  assert.equal(recovered.status, 'succeeded')
  assert.equal(recovered.external_post_id, '123_77')
  assert.equal(recovered.external_url, 'https://www.facebook.com/123/posts/77')
  assert.equal(reads, 1)
  assert.deepEqual(requests, [
    'POST /123/photos',
    'GET /123/published_posts?fields=id,message,permalink_url,created_time&limit=25',
  ])
  assert.equal(
    (await pg.query('SELECT * FROM external_objects WHERE attempt_id=$1', [social.a.attempt_id]))
      .rows.length,
    1,
  )
  const damaged = await socialAttempt()
  await consume({ connector, readMedia: async () => Buffer.from('damaged') })
  assert.equal((await damaged.read()).error_code, 'invalid_image')
  const moved = await socialAttempt()
  process.env.FACEBOOK_PAGE_ID = '456'
  await consume(options)
  assert.equal((await moved.read()).status, 'draft_fallback')
  process.env = originalEnv
  assert.equal(requests.length, 2)
  // Revoking a grant must block both queued and scheduled submissions.
  const revoked = await socialAttempt(future())
  const queued: Content = (await post('drafts', { ...draft, channels: ['wordpress'] }).expect(201))
    .body.data.contents[0]
  const report = await check(queued)
  const lock = (
    await post(
      'contents/' + queued.version_id + '/approvals',
      {
        report_id: report.report_id,
        payload_hash: queued.payload_hash,
        account_id: queued.account_id,
        action: 'publish',
      },
      owner,
    ).expect(201)
  ).body.data
  const pending = (
    await post('publish-attempts', {
      content_version_id: queued.version_id,
      approval_id: lock.approval_id,
      connector_account_id: queued.account_id,
      action: 'publish',
      scenario: 'ok',
    })
      .set('Idempotency-Key', 'queued')
      .expect(202)
  ).body.data
  await pg.query("DELETE FROM role_grants WHERE role_id='运营' AND action='publish'")
  await makeDue(revoked.a.attempt_id)
  await consume()
  assert.equal((await revoked.read()).status, 'draft_fallback')
  assert.equal(
    (await get('publish-attempts/' + pending.attempt_id)).body.data.status,
    'draft_fallback',
  )
  assert.equal((await pg.query('SELECT * FROM mock_receipts')).rows.length, 3)
  const version = 'products/' + car.product_id + '/versions'
  const change = { ...create, sku: car.sku, expected_version_id: car.version_id }
  // Simulate a simultaneous product edit while the new visual is outside the DB transaction.
  let changed!: Product
  const countBefore = objects.size
  onSave = async () => {
    changed = (await post(version, change, editor).expect(expectStatus(201))).body.data
  }
  await post('visuals', visual).timeout(5000).expect(409)
  assert.equal(objects.size, countBefore)
  await post(version, change, editor).expect(409)
  await post('contents/' + queued.version_id + '/revisions', {
    title: 'OE',
    body: 'Demo',
  }).expect(409)
  assert.equal(changed.partitions.auto_1_0.oe_no.value, '001207')
  assert.equal(changed.tasks.length, 2)
  assert.equal((await get('contents/' + queued.version_id)).body.data.approval_id, null)
  const restored: Product = (
    await post(
      version,
      {
        ...change,
        expected_version_id: changed.version_id,
        pack_code: 'auto',
        pack_version_id: 'auto_1_0',
      },
      editor,
    ).expect(201)
  ).body.data
  assert.equal(restored.facts.oe_no.verification, 'unverified')
  assert.equal(restored.facts.oe_no.source_ref, car.facts.oe_no.source_ref)
  const invalid = (
    await post(
      'products',
      {
        ...create,
        sku: 'TEST-AUTO',
        pack_code: 'auto',
        pack_version_id: 'auto_1_0',
        facts: { aftermarket_statement: { ...car.facts.oe_no, value: 'Genuine' } },
      },
      editor,
    ).expect(201)
  ).body.data
  const invalidImage = (await file(png).expect(201)).body.data
  const unsafe: Content = (
    await post('drafts', {
      ...draft,
      asset_version_ids: [invalidImage.version_id],
      product_version_id: invalid.version_id,
      channels: ['x'],
    }).expect(201)
  ).body.data.contents[0]
  assert.deepEqual(
    (await listMedia(invalid.product_id)).map((a) => a.version_id),
    [invalidImage.version_id],
  )
  const blocked = await check(unsafe)
  for (const code of ['aftermarket_statement', 'missing_fact', 'banned_term'])
    assert(blocked.findings.some((f) => f.code === code))
  await post(
    'contents/' + unsafe.version_id + '/approvals',
    {
      report_id: blocked.report_id,
      payload_hash: unsafe.payload_hash,
      account_id: unsafe.account_id,
      action: 'publish',
    },
    owner,
  ).expect(422)

  await t.test('负责人单人建档至模拟发布，撤销来源图复位原图和派生图审批', async () => {
    const general = products.find((p) => p.pack_code === 'general')!
    const product: Product = (
      await post(
        'products',
        { ...create, sku: 'SOLO', flags: general.flags, facts: general.facts },
        owner,
      ).expect(201)
    ).body.data
    const original: Data<'asset'> = (await file(png, owner).expect(201)).body.data
    const source = {
      ...visual,
      product_version_id: product.version_id,
      pack_version_id: product.pack_version_id,
    }
    const render = (ids: string[]) =>
      post('visuals', { ...source, reference_asset_ids: ids }, owner)
    const photo: Data<'visual'> = (await render([original.version_id]).expect(201)).body.data
    assert.deepEqual(
      (await listMedia(product.product_id)).map((a) => a.version_id),
      [photo.version_id, original.version_id],
    )
    assert.deepEqual(photo.parents, [original.version_id])
    assert.equal(photo.rights_status, 'approved')
    const audit: Data<'audit'> = (await get('audit-events', owner).expect(200)).body.data
    for (const [action, media] of [
      ['media.upload', original],
      ['mock.visual', photo],
    ] as const) {
      const event = audit.items.find((e) => e.action === action && e.object_id === media.version_id)
      assert(event)
      assert.equal(event.role_id, owner)
      assert.equal(event.result, 'approved')
    }
    async function compose(media: Data<'asset'>, channel: Channel): Promise<Content> {
      const input = {
        ...draft,
        product_version_id: product.version_id,
        pack_version_id: product.pack_version_id,
        channels: [channel],
        asset_version_ids: [media.version_id],
      }
      return (await post('drafts', input, owner).expect(201)).body.data.contents[0]
    }
    async function finalize(c: Content): Promise<string> {
      const report = await check(c, owner)
      assert.deepEqual(report.findings, [])
      const input = {
        report_id: report.report_id,
        payload_hash: c.payload_hash,
        account_id: c.account_id,
        action: c.action,
      }
      return (await post('contents/' + c.version_id + '/approvals', input, owner).expect(201)).body
        .data.approval_id
    }
    const plain = await compose(original, 'wordpress')
    const first = await compose(photo, 'x')
    const revised: Content = (
      await post(
        'contents/' + first.version_id + '/revisions',
        { title: 'Steel flange', body: 'Stainless steel flange' },
        owner,
      ).expect(201)
    ).body.data
    const originalApproval = await finalize(plain)
    const scheduled = (
      await post(
        'publish-attempts',
        {
          content_version_id: plain.version_id,
          connector_account_id: plain.account_id,
          approval_id: originalApproval,
          action: plain.action,
          scenario: 'ok',
          scheduled_for: future(),
        },
        owner,
      )
        .set('Idempotency-Key', 'scheduled-photo')
        .expect(202)
    ).body.data
    const approval_id = await finalize(revised)
    const submission = {
      content_version_id: revised.version_id,
      connector_account_id: revised.account_id,
      approval_id,
      action: revised.action,
      scenario: 'ok',
    }
    const sent: Data<'attempt'> = (
      await post('publish-attempts', submission, owner).set('Idempotency-Key', 'solo').expect(202)
    ).body.data
    await consume()
    assert.equal(
      (await get(sent.query_url.slice(4), owner).expect(200)).body.data.status,
      'succeeded',
    )

    const reviewPath = 'media/' + original.version_id + '/reviews'
    const review = {
      license_ref: '模拟核验',
      channels: ['x'],
      regions: ['us', 'ca'],
      valid_from: '2020-01-01T00:00:00Z',
      valid_to: new Date(Date.now() + 86400000).toISOString(),
      decision: 'approved',
    }
    await post(reviewPath, { ...review, decision: 'revoked' }, owner).expect(201)
    await makeDue(scheduled.attempt_id)
    await consume()
    assert.equal((await get(scheduled.query_url.slice(4), owner)).body.data.status, 'failed')
    assert.equal(
      (await pg.query('SELECT 1 FROM attempt_calls WHERE attempt_id=$1', [scheduled.attempt_id]))
        .rows.length,
      0,
    )
    for (const c of [plain, revised]) {
      assert.equal((await get('contents/' + c.version_id, owner)).body.data.approval_id, null)
      assert((await check(c, owner)).findings.some((f) => f.code === 'media_rights'))
    }
    // Configure only a loopback target. Rejected inputs must fail before provider I/O.
    process.env = {
      ...originalEnv,
      AI_PROVIDER_MODE: 'live',
      AI_IMAGE_BASE_URL: 'http://127.0.0.1:1',
      AI_IMAGE_MODEL: 'demo-image',
      AI_IMAGE_API_KEY: randomUUID(),
    }
    try {
      for (const id of [original.version_id, photo.version_id])
        assert.equal((await render([id]).expect(422)).body.code, 'media_rights')
    } finally {
      process.env = originalEnv
    }

    await post(reviewPath, review, owner).expect(201)
    const second = (await file(png, owner, product.product_id).expect(201)).body.data
    const refs = [second.version_id, original.version_id]
    const limited: Data<'visual'> = (await render(refs).expect(201)).body.data
    assert.deepEqual(limited.parents.sort(), refs.sort())
    assert.deepEqual(limited.channels, ['x'])
    assert.deepEqual(limited.regions, ['us'])
    const rights = await pg.query<{ valid_to: Date; license_ref: string }>(
      'SELECT valid_to, license_ref FROM rights_reviews WHERE media_version_id=$1',
      [limited.version_id],
    )
    assert.equal(rights.rows[0].valid_to.toISOString(), review.valid_to)
    assert.equal(rights.rows[0].license_ref, 'AI棚拍派生 · 沿用来源图确认')
    await post(reviewPath, { ...review, regions: ['ca'] }, owner).expect(201)
    assert.equal((await render(refs).expect(201)).body.data.rights_status, 'pending_review')
    await post(reviewPath, { ...review, valid_to: '2021-01-01T00:00:00Z' }, owner).expect(201)
    assert((await check(revised, owner)).findings.some((f) => f.code === 'media_rights'))
  })

  await t.test('重跑迁移从生图审计与草稿分别追溯父图，保留孤图并禁止改写归属', async () => {
    // Simulate pre-migration rows without creating any product_media records.
    const legacy = await db.transaction(async (sql) => {
      const s = new Session(sql, { scope: demo, role: owner, request: randomUUID() })
      async function oldMedia(parent_version_id?: string) {
        const version_id = randomUUID()
        await s.insert(
          'media_versions',
          {
            version_id,
            asset_id: randomUUID(),
            kind: parent_version_id ? 'derived' : 'original',
            sha256: image.sha256,
            object_ref: version_id,
            mime: 'image/png',
            byte_size: png.length,
            width_px: 3,
            height_px: 4,
            source_ref: '历史模拟',
          },
          'entity',
        )
        if (parent_version_id)
          await s.insert(
            'media_parents',
            { media_version_id: version_id, parent_version_id },
            'entity',
          )
        return version_id
      }
      const root = await oldMedia()
      const edited = await oldMedia(root)
      const result = await oldMedia(edited)
      await s.audit('ai.visual', result, 'approved', { version_id: car.version_id })
      const original = await oldMedia()
      const used = await oldMedia(original)
      await s.insert('draft_assets', {
        draft_version_id: unsafe.draft_version_id,
        position: 1,
        media_version_id: used,
      })
      return { root, edited, result, original, used }
    })
    await migrate(db)
    await migrate(db)
    const ids = async (product: Product) =>
      (await listMedia(product.product_id)).map((a) => a.version_id).sort()
    assert.deepEqual(
      await ids(car),
      [image.version_id, generated.version_id, legacy.root, legacy.edited, legacy.result].sort(),
    )
    assert.deepEqual(
      await ids(invalid),
      [invalidImage.version_id, legacy.original, legacy.used].sort(),
    )
    assert.equal((await ids(copy)).length, 1)
    await assert.rejects(
      pg.query('DELETE FROM product_media WHERE media_version_id=$1', [legacy.root]),
      /append-only history/,
    )
  })
  await t.test('批量商品预检、版本权限、台账与回执重放', () => importFlow(http))
  await t.test('009 · 私有附件、脱敏证据索引、正式单证与图文目录册', () =>
    documentsFlow(http, db, objects),
  )
})

function memoryDatabase() {
  const pg = new PGlite()
  const db: Database = {
    transaction: (work) =>
      pg.transaction((tx) =>
        work({
          query: async (sql, args) => {
            if (sql.includes('CREATE TABLE') || sql.startsWith('ALTER TABLE publish_attempts')) {
              await tx.exec(sql)
              return { rows: [] }
            }
            return tx.query(sql, args)
          },
        }),
      ),
  }
  return { db, pg }
}

test('010 · 重置与会话、代理限流、AI 用量及并发熔断', async (t) => {
  const { db, pg } = memoryDatabase()
  t.after(() => pg.close())
  await opsFlow(db)
})

test('商用会话、店铺、归档与本地渠道', async (t) => {
  const before = process.env
  const email = 'owner@shop.test'
  const password = randomUUID()
  const next = randomUUID()
  const calls: string[] = []
  const access = randomUUID()
  let briefSent = ''
  let credentialMatches = false
  const stub = createServer(async (req, res) => {
    calls.push(req.method + ' ' + req.url)
    const chunks: Buffer[] = []
    for await (const buf of req) chunks.push(buf)
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/2/users/me') {
      credentialMatches = req.headers.authorization === 'Bearer ' + access
      res.end(JSON.stringify({ data: { id: '42', name: 'Parts Studio' } }))
    } else if (req.url === '/2/media/upload') {
      res.writeHead(403).end('{}')
    } else if (req.url === '/chat/completions') {
      const body = JSON.parse(Buffer.concat(chunks).toString())
      const input = JSON.parse(body.messages[1].content)
      briefSent = input.brief
      const content = JSON.stringify(
        input.raw_text
          ? { sku: 'S-20', facts: { material: 'steel', units_per_pack: '10', finish: 'matte' } }
          : { title: 'Steel parts', body: 'Stainless steel' },
      )
      res.end(JSON.stringify({ choices: [{ message: { content } }] }))
    } else res.writeHead(404).end('{}')
  })
  stub.listen(0, '127.0.0.1')
  await once(stub, 'listening')
  const addr = stub.address()
  assert(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port
  process.env = {
    ...before,
    AUTH_MODE: 'session',
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    TOKEN_ENCRYPTION_KEY: randomUUID(),
    CHANNEL_PUBLISH_MODE: 'live',
    X_API_BASE_URL: base,
    X_OAUTH2_ACCESS_TOKEN: randomUUID(),
    AI_PROVIDER_MODE: 'mock',
    AI_TEXT_BASE_URL: base,
    AI_TEXT_API_KEY: randomUUID(),
    AI_TEXT_MODEL: 'copy',
  }
  t.after(() => {
    process.env = before
    stub.close()
    stub.closeAllConnections()
  })
  const { db, pg } = memoryDatabase()
  t.after(() => pg.close())
  await migrate(db)
  await seed(db)
  await seed(db)
  const files = new Map<string, Buffer>()
  const server = await app({
    db,
    redis: async () => true,
    storage: {
      async save(key, data) {
        files.set(key, data)
      },
      async read(key) {
        return files.get(key)!
      },
      async remove(key) {
        files.delete(key)
      },
      async preview() {
        return ''
      },
    },
  })
  t.after(() => server.close())
  const http = supertest(server.getHttpServer())
  const signIn = (email: string, password: string) =>
    http.post('/v1/auth/login').send({ email, password })
  const cookie = (r: supertest.Response) => String(r.headers['set-cookie'][0]).split(';')[0]
  let owner = ''
  const get = (path: string, session = owner) => http.get('/v1/' + path).set('Cookie', session)
  const post = (path: string, body: object, session = owner) =>
    http
      .post('/v1/' + path)
      .set('Cookie', session)
      .send(body)
  await t.test('会话过期与撤销、改密、成员管理及角色隔离', async () => {
    assert.equal((await get('products').expect(401)).body.code, 'auth_required')
    await get('products').set('x-demo-role', encodeURIComponent('负责人')).expect(401)
    await signIn('absent@shop.test', password).expect(401)
    const logged = await signIn(email, password).expect(200)
    assert.match(logged.headers['set-cookie'][0], /Path=\/.*HttpOnly.*SameSite=Lax/i)
    owner = cookie(logged)
    const sessions = JSON.stringify((await pg.query('SELECT * FROM sessions')).rows)
    assert(!sessions.includes(owner.split('=')[1]))
    const account = JSON.stringify((await pg.query('SELECT * FROM users')).rows)
    assert(!account.includes(password) && account.includes('scrypt$'))
    assert.equal((await get('auth/me').expect(200)).body.data.role, '负责人')
    assert.equal((await get('products').expect(200)).body.data.items.length, 0)
    await post('auth/password', { current_password: password, new_password: next }).expect(200)
    await signIn(email, password).expect(401)
    await post('auth/logout', {}).expect(200)
    await get('products').expect(401)
    owner = cookie(await signIn(email, next).expect(200))
    const member = {
      email: 'team@shop.test',
      password: randomUUID(),
      role: '运营',
      display_name: '运营一组',
    }
    const users = (await post('users', member).expect(201)).body.data
    const user = users.find((u: { email: string }) => u.email === member.email)
    assert(user.must_change_password && !user.password_hash)
    const team = cookie(await signIn(member.email, member.password).expect(200))
    await get('users', team).expect(403)
    await post('settings', {}, team).set('x-demo-role', encodeURIComponent('管理员')).expect(403)
    await post('connectors/x/credentials', { config: null }, team).expect(403)
    await post('users', { user_id: user.user_id, status: 'disabled' }).expect(201)
    await get('products', team).expect(401)
    await signIn(member.email, member.password).expect(401)
    await post('users', { user_id: user.user_id, status: 'active' }).expect(201)
    await get('products', team).expect(401)
    const renewed = cookie(await signIn(member.email, member.password).expect(200))
    await pg.query('UPDATE sessions SET expires_at=now() WHERE user_id=$1', [user.user_id])
    await get('products', renewed).expect(401)
  })
  const fact = (value: string | number) => ({
    value,
    allowed: true,
    verification: 'verified',
    source_ref: 'spec',
  })
  const product = (
    await post('products', {
      sku: 'P-1',
      name_zh: '钢件',
      name_en: 'Steel',
      pack_code: 'general',
      pack_version_id: 'general_1_0',
      flags: { fitment: false, aftermarket: false, dimensions: false, installation: false },
      change_reason: '建档',
      facts: { material: fact('不锈钢'), units_per_pack: fact(20) },
    }).expect(201)
  ).body.data
  const png = await sharp({
    create: { width: 72, height: 96, channels: 3, background: '#fff' },
  })
    .withMetadata({ orientation: 6 })
    .png()
    .toBuffer()
  const image = (
    await http
      .post('/v1/media?product_id=' + product.product_id)
      .set('Cookie', owner)
      .attach('file', png, 'part.png')
      .expect(201)
  ).body.data
  await t.test('高清 PNG 保留分辨率、纠偏去 EXIF、审计与只追加归档', async () => {
    const r = await get('media/' + image.version_id + '/download').expect(200)
    assert.match(r.headers['content-disposition'], /attachment; filename="media-.+\.png"/)
    const meta = await sharp(r.body).metadata()
    assert.equal(meta.format, 'png')
    assert.equal(meta.exif, undefined)
    assert.deepEqual([meta.width, meta.height], [96, 72])
    assert.equal(
      (await pg.query("SELECT * FROM audit_events WHERE action='media.download'")).rows.length,
      1,
    )
    for (const [kind, id, table] of [
      ['media', image.version_id, 'media_versions'],
      ['products', product.product_id, 'products'],
    ]) {
      const snapshot = async () => (await pg.query('SELECT * FROM ' + table)).rows
      const initial = await snapshot()
      const path = kind + '/' + id + '/archive'
      await post(path, { archived: true }).expect(201)
      assert.equal((await get(kind).expect(200)).body.data.items.length, 0)
      assert((await get(kind + '?include_archived=1').expect(200)).body.data.items[0].archived)
      await post(path, { archived: false }).expect(201)
      assert.equal((await get(kind).expect(200)).body.data.items[0].archived, false)
      assert.deepEqual(await snapshot(), initial)
    }
    await assert.rejects(pg.query('DELETE FROM archive_events'), /append-only history/)
    await assert.rejects(
      pg.query("UPDATE archive_events SET action='restore'"),
      /append-only history/,
    )
  })
  const draft = {
    product_version_id: product.version_id,
    pack_version_id: product.pack_version_id,
    asset_version_ids: [image.version_id],
    channels: ['x'],
    market: 'us',
    locale: 'en',
    campaign_id: 'winter',
    brief: '突出不锈钢材料',
  }
  const store = {
    brand_name: 'North Parts',
    store_name: '北方零件',
    social_handle: '@northparts',
    cta_text: 'DM for a quote',
    default_timezone: 'America/New_York',
    landing_url: 'https://northparts.com/parts?ref=shop',
  }
  await t.test('落地页与无链接 CTA、模型卖点透传和敏感拦截', async () => {
    for (const landing_url of [
      'http://shop.test',
      'https://localhost',
      'https://example.invalid',
      'https://0x0a000001',
      'https://u@shop.test',
      'https://shop.test/#a',
    ])
      await post('settings', { ...store, landing_url }).expect(422)
    await post('settings', store).expect(201)
    const linked = (await post('drafts', draft).expect(201)).body.data.contents[0]
    assert(
      validateTracking(linked.tracking_url) &&
        linked.tracking_url.startsWith(store.landing_url + '&'),
    )
    await post('settings', { ...store, landing_url: null }).expect(201)
    process.env.AI_PROVIDER_MODE = 'live'
    assert.equal(
      (await post('drafts', { ...draft, brief: '收款账号' }).expect(422)).body.code,
      'ai_sensitive',
    )
    assert.equal(calls.length, 0)
    const clean = (await post('drafts', draft).expect(201)).body.data.contents[0]
    assert.equal(briefSent, draft.brief)
    assert.equal(clean.tracking_url, null)
    assert(
      clean.payload.text.endsWith(store.cta_text) &&
        !clean.payload.text.includes('example.invalid'),
    )
    process.env.AI_PROVIDER_MODE = 'mock'
  })
  await t.test('页面加密凭据、只读身份与真实授权链的媒体权限失败', async () => {
    const cfg = { config: { X_OAUTH2_ACCESS_TOKEN: access } }
    await post('connectors/x/credentials', cfg).expect(201)
    const encrypted = JSON.stringify((await pg.query('SELECT * FROM channel_credentials')).rows)
    assert(encrypted.includes('config_enc') && !encrypted.includes(access))
    const other = await get('connectors/configuration').set('x-workspace', 'B2C').expect(200)
    assert.equal(other.body.data[0].source, 'environment')
    const key = process.env.TOKEN_ENCRYPTION_KEY
    process.env.TOKEN_ENCRYPTION_KEY = randomUUID()
    assert.equal((await get('connectors/status').expect(200)).body.data.x.ready, false)
    assert((await get('connectors/configuration').expect(200)).body.data[0].unavailable)
    process.env.TOKEN_ENCRYPTION_KEY = key
    const result = (await post('connectors/x/test', {}).expect(201)).body.data
    assert(
      credentialMatches &&
        result.source === 'page' &&
        result.last_test.message.includes('Parts Studio'),
    )
    assert(!JSON.stringify(result).includes(access))
    assert.deepEqual(calls, ['POST /chat/completions', 'GET /2/users/me'])
    async function queueX(scheduled_for?: string): Promise<Data<'attempt'>> {
      const c = (await post('drafts', draft).expect(201)).body.data.contents[0]
      const path = 'contents/' + c.version_id
      const report = (await post(path + '/preflight', { translation_verified: true }).expect(201))
        .body.data
      assert.deepEqual(report.findings, [])
      const { approval_id } = (
        await post(path + '/approvals', {
          action: c.action,
          report_id: report.report_id,
          payload_hash: c.payload_hash,
          account_id: c.account_id,
        }).expect(201)
      ).body.data
      return (
        await post('publish-attempts', {
          scheduled_for,
          content_version_id: c.version_id,
          approval_id,
          connector_account_id: c.account_id,
          action: c.action,
          expected_mode: 'live',
          scenario: 'ok',
        })
          .set('Idempotency-Key', randomUUID())
          .expect(202)
      ).body.data
    }
    const scheduled = await queueX(new Date(Date.now() + 86400000).toISOString())
    await pg.query('UPDATE publish_attempts SET scheduled_for=now() WHERE attempt_id=$1', [
      scheduled.attempt_id,
    ])
    process.env.TOKEN_ENCRYPTION_KEY = randomUUID()
    for (const job of await due(db)) {
      await delivered(db, job.event_id)
      await processJob(db, job)
    }
    process.env.TOKEN_ENCRYPTION_KEY = key
    assert.equal(
      (await get(scheduled.query_url.slice(4)).expect(200)).body.data.status,
      'draft_fallback',
    )
    assert.equal(calls.length, 2)
    const row = await queueX()
    for (const job of await due(db))
      await processJob(db, job, { readMedia: async (k) => files.get(k)! })
    const final = (await get('publish-attempts/' + row.attempt_id).expect(200)).body.data
    assert.equal(final.error_code, 'x_media_scope_missing')
    assert.equal(final.status, 'failed')
    assert.deepEqual(calls.slice(2), ['POST /2/media/upload'])
    await post('connectors/x/credentials', { config: null }).expect(201)
    assert.equal(
      (await get('connectors/configuration').expect(200)).body.data[0].source,
      'environment',
    )
  })
  await t.test('登录会话通过本机文本桩提取商品，剔除错误类型和模板外参数', async () => {
    process.env.AI_PROVIDER_MODE = 'live'
    const data = (
      await post('products/extract', {
        pack_code: 'general',
        raw_text: 'SKU: S-20, 材质: steel, 装箱数: 10, 表面处理: matte',
      }).expect(201)
    ).body.data
    assert.equal(data.sku, 'S-20')
    assert.deepEqual(Object.keys(data.facts), ['material'])
    assert.equal(data.facts.material.value, 'steel')
    assert.equal(calls.at(-1), 'POST /chat/completions')
  })
})
