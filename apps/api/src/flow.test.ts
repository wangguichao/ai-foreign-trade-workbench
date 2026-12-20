import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import sharp from 'sharp'
import supertest from 'supertest'
import { app } from './app'
import {
  migrate,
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
  ErrorBody,
  validateTracking,
  tracking,
  templates,
  IndustryPack,
} from '@ftw/contracts'
test('行业字段约束与追踪白名单', () => {
  const p = templates()[0]
  assert(!IndustryPack.safeParse({ ...p, schema: [...p.schema, ...p.schema] }).success)
  const url = tracking('wordpress', 'demo', 'a', 'b')
  assert(validateTracking(url))
  assert(!validateTracking(url.replace('site', 'social')))
  assert(!validateTracking(url + '&product_id=a'))
})
test('迁移、Nest /v1 与发布处理器 • 模拟对象存储和队列', async (t) => {
  process.env.AI_PROVIDER_MODE = 'mock'
  process.env.CHANNEL_PUBLISH_MODE = 'mock'
  const objects = new Map<string, Buffer>()
  let onSave: (() => Promise<void>) | undefined
  const pg = new PGlite()
  const db: Database = {
    transaction: (work) =>
      pg.transaction((tx) =>
        work({
          query: async (sql, args) => {
            if (sql.includes('CREATE TABLE')) {
              await tx.exec(sql)
              return { rows: [] }
            }
            return tx.query(sql, args)
          },
        }),
      ),
  }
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
  const file = (bytes: Buffer) =>
    http
      .post('/v1/media')
      .set('x-demo-role', encodeURIComponent(ops))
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
  const image = (
    await file(
      await sharp({ create: { width: 3, height: 4, channels: 3, background: '#fff' } })
        .png()
        .toBuffer(),
    ).expect(expectStatus(201))
  ).body.data
  assert.equal(image.rights_status, 'pending_review')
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
    assert(validateTracking(c.tracking_url))
    assert(!JSON.stringify(c.payload).includes('brand_review'))
  }
  const check = async (c: Content): Promise<Data<'report'>> =>
    (
      await post('contents/' + c.version_id + '/preflight', { translation_verified: true }).expect(
        expectStatus(201),
      )
    ).body.data
  assert.equal((await check(contents[0])).findings[0].code, 'media_rights')
  await post(
    'media/' + image.version_id + '/reviews',
    {
      license_ref: '示例',
      regions: ['us'],
      channels,
      valid_from: '2020-01-01T00:00:00Z',
      valid_to: '2099-01-01T00:00:00Z',
      decision: 'approved',
    },
    owner,
  ).expect(expectStatus(201))
  const visual = {
    product_version_id: car.version_id,
    pack_version_id: car.pack_version_id,
    reference_asset_ids: [image.version_id],
    channel: 'x',
    size: '1280x720',
    quality: 'low',
  }
  await post('visuals', visual, owner).expect(403)
  await post('visuals', { ...visual, size: '1x1' }).expect(422)
  const generated: Data<'visual'> = (await post('visuals', visual).expect(expectStatus(201))).body
    .data
  assert.equal(generated.kind, 'derived')
  assert.equal(generated.rights_status, 'pending_review')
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
  const withVisual = {
    ...draft,
    channels: ['catalogue'],
    asset_version_ids: [generated.version_id],
  }
  const pendingDraft = (await post('drafts', withVisual).expect(201)).body.data.contents[0]
  assert((await check(pendingDraft)).findings.some((f) => f.code === 'media_rights'))
  await post(
    'media/' + generated.version_id + '/reviews',
    {
      license_ref: '演示复核',
      regions: ['us'],
      channels,
      valid_from: '2020-01-01T00:00:00Z',
      valid_to: '2099-01-01T00:00:00Z',
      decision: 'approved',
    },
    owner,
  ).expect(201)
  const reviewedDraft = (await post('drafts', withVisual).expect(201)).body.data.contents[0]
  assert.deepEqual((await check(reviewedDraft)).findings, [])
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
  async function socialAttempt() {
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
      expected_mode: 'live',
      content_version_id: c.version_id,
      approval_id: approved.approval_id,
      connector_account_id: c.account_id,
      action: c.action,
      scenario: 'ok',
    }
    const a: Data<'attempt'> = (
      await post('publish-attempts', body).set('Idempotency-Key', c.version_id).expect(202)
    ).body.data
    return { c, a, read: async () => (await get(a.query_url.slice(4)).expect(200)).body.data }
  }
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
  // Revoking a grant while a confirmed job is queued must prevent submission.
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
  await consume()
  assert.equal(
    (await get('publish-attempts/' + pending.attempt_id)).body.data.status,
    'draft_fallback',
  )
  assert.equal((await pg.query('SELECT * FROM mock_receipts')).rows.length, 2)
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
  const unsafe: Content = (
    await post('drafts', {
      ...draft,
      product_version_id: invalid.version_id,
      channels: ['x'],
    }).expect(201)
  ).body.data.contents[0]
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
})
