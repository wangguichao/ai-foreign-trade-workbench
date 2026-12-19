import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import sharp from 'sharp'
import supertest from 'supertest'
import { app } from './app'
import { migrate, seed, due, delivered, processJob, type Database } from '@ftw/persistence'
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
  await migrate(db)
  await seed(db)
  await seed(db)
  const server = await app({
    db,
    redis: async () => true,
    storage: {
      async save() {},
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
    http.post('/v1/media').set('x-demo-role', encodeURIComponent(ops)).attach('file', bytes, 'demo.png')
  const expectStatus = (code: number) => (r: supertest.Response) =>
    assert.equal(r.status, code, JSON.stringify(r.body).slice(0, 500))
  await get('health').expect(200)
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
  const contents: Content[] = (await post('drafts', draft).expect(expectStatus(201))).body.data.contents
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
  async function consume() {
    for (const ref of await due(db)) {
      await delivered(db, ref.event_id)
      await processJob(db, ref)
      await processJob(db, ref)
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
      assert(events.items.some((e) => e.request_id === denied.body.request_id && e.result === 'denied'))
    }
    const approval_id: string = (await post(path, approve, owner).expect(expectStatus(201))).body.data
      .approval_id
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
  // Revoking a grant while a confirmed job is queued must prevent submission.
  const queued: Content = (await post('drafts', { ...draft, channels: ['wordpress'] }).expect(201)).body
    .data.contents[0]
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
  assert.equal((await get('publish-attempts/' + pending.attempt_id)).body.data.status, 'draft_fallback')
  assert.equal((await pg.query('SELECT * FROM mock_receipts')).rows.length, 2)
  const version = 'products/' + car.product_id + '/versions'
  const change = { ...create, sku: car.sku, expected_version_id: car.version_id }
  const changed: Product = (await post(version, change, editor).expect(expectStatus(201))).body.data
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
    await post('drafts', { ...draft, product_version_id: invalid.version_id, channels: ['x'] }).expect(
      201,
    )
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
