import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type supertest from 'supertest'
import sharp from 'sharp'
import type { AttachmentTarget, Data, Role } from '@ftw/contracts'
import { migrate, type Database } from '@ftw/persistence'
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
export async function documentsFlow(
  http: ReturnType<typeof supertest>,
  db: Database,
  objects: Map<string, Buffer>,
) {
  const get = (path: string, role: Role = '负责人') =>
    http.get('/v1/' + path).set('x-demo-role', encodeURIComponent(role))
  const post = (path: string, data: object, role: Role = '负责人') =>
    http
      .post('/v1/' + path)
      .set('x-demo-role', encodeURIComponent(role))
      .send(data)
  const create = async (path: string, data: object, role?: Role) =>
    (await post(path, data, role).expect(201)).body.data
  const query = async (sql: string, args?: unknown[]) =>
    (await db.transaction((c) => c.query(sql, args))).rows
  async function forbidden(request: ReturnType<typeof get>) {
    const r = await request.expect(403)
    assert.equal(
      (
        await query("SELECT 1 FROM audit_events WHERE request_id=$1 AND result='denied'", [
          r.body.request_id,
        ])
      ).length,
      1,
    )
  }
  async function binary(request: ReturnType<typeof get>, pdf = false) {
    const r = await request
      .buffer(true)
      .parse((res, done) => {
        const pieces: Buffer[] = []
        res.on('data', (chunk: Buffer) => pieces.push(chunk))
        res.on('end', () => done(null, Buffer.concat(pieces)))
      })
      .expect(200)
    const b = r.body as Buffer
    assert.match(r.headers['content-disposition'], /^attachment/)
    if (pdf) {
      assert.equal(r.type, 'application/pdf')
      assert.equal(r.headers['x-document-sha256'], sha(b))
      assert.equal(b.subarray(0, 8).toString(), '%PDF-1.7')
      assert.match(b.toString('latin1'), /startxref\n\d+\n%%EOF\n$/)
    }
    return b
  }
  const fact = { verification: 'verified', allowed: true, source_ref: 'PRIVATE-SOURCE' }
  const p: Data<'product'> = await create('products', {
    sku: 'FTW-PDF-001',
    name_en: 'Steel coupler',
    name_zh: '钢制接头',
    pack_code: 'general',
    pack_version_id: 'general_1_0',
    flags: { fitment: false, aftermarket: false, dimensions: false, installation: false },
    facts: {
      material: { ...fact, value: 'AISI 316L' },
      specs: { ...fact, value: 'UNVERIFIED-SPEC', verification: 'unverified' },
      units_per_pack: { ...fact, value: 98765, allowed: false },
    },
    change_reason: '商业单证测试',
  })
  const party = { name: 'Export Buyer', country: 'US' }
  const lead = await create('leads', {
    source_id: 'PDF-01',
    channel: 'exhibition',
    contracting_party: party,
    paying_party: party,
    receiving_party: party,
    inquiry_verbatim: 'Request quote',
    match_basis: '展会询价',
    info_date: '2026-12-20',
    product_id: p.product_id,
  })
  const input = {
    lead_id: lead.lead_id,
    product_id: p.product_id,
    product_version_id: p.version_id,
    qty: '1000',
    unit_price_usd: '11.25',
    fx_rate_cny_per_usd: '7',
    fx_source: 'PRIVATE-FX',
    fx_date: '2026-12-20',
    base_variable_cost_cny: '52349.67',
    packaging_delta_cny_per_unit: '0',
    incoterms: 'FOB Shanghai',
    payment_terms: 'T/T 30% deposit',
    lead_days: 30,
    valid_to: '2027-01-30',
    extra_fees: [],
    change_reason: 'PRIVATE-APPROVAL',
    packing_terms: { zh: '二十件一箱', en: '20 pieces per carton' },
  }
  const incomplete = await create('quotes', {
    ...input,
    extra_fees: [
      {
        label: 'shipping',
        amount: null,
        payer: 'seller',
        owner_role: '物流',
        source_ref: 'test',
        status: 'missing',
      },
    ],
  })
  await get('quotes/' + incomplete.quote_id + '/versions/' + incomplete.version_id + '/pdf').expect(
    409,
  )
  const q: Data<'quote'> = await create('quotes', input, '运营')
  const base = 'quotes/' + q.quote_id,
    quotePath = base + '/versions/' + q.version_id + '/pdf'
  await get(quotePath).expect(409)
  await create(base + '/approve', { expected_version_id: q.version_id })
  const pdf = await binary(get(quotePath, '运营'), true)
  assert.deepEqual(await binary(get(quotePath), true), pdf)
  const text = pdf.toString('latin1')
  for (const value of [
    p.sku,
    input.incoterms,
    input.payment_terms,
    '20 pieces per carton',
    'USD 11250',
    '/ToUnicode',
    '/FontFile2',
  ])
    assert(text.includes(value), value)
  for (const v of [
    q.cost_cny,
    q.profit_cny,
    q.min_usd_price,
    q.margin_pct,
    'PRIVATE-',
    'UNVERIFIED-SPEC',
    'margin',
    'profit',
  ])
    assert(v && !text.includes(v), v ?? '')
  await forbidden(get(quotePath, '财务'))
  // Reuse the signed order and linked dispute from the phase 3 and 4 scenarios.
  const tasks: Data<'complianceTasks'> = (await get('compliance/tasks')).body.data
  const task = tasks.find((t) => t.scenario === 'chargeback_dispute')!
  const orders: Data<'orders'> = (await get('orders')).body.data
  const order = orders.items.find((o) => o.order_id === task.order_id)!
  const docsPath = 'orders/' + order.order_id + '/documents'
  const docs: Data<'documents'> = (await get(docsPath)).body.data
  assert.equal(new Set(docs.items.map((d) => d.doc_type)).size, 4)
  for (const d of docs.items) {
    const path = docsPath + '/' + d.version_id + '/pdf'
    const source = (await binary(get(path, '资料员'), true)).toString('latin1')
    assert(
      source.includes(order.sku) &&
        source.includes(order.order_no) &&
        source.includes('Customer confirmation'),
    )
    if (d.doc_type === 'PL' || d.doc_type === 'PRODUCTION_HANDOVER') {
      assert(!/Unit price|USD |Amount|Payment terms/.test(source))
      assert(source.includes('Inspection'))
      if (d.doc_type === 'PRODUCTION_HANDOVER')
        assert(source.includes('released') && source.includes('inspection'))
    } else
      assert(
        source.includes('USD 10000') &&
          source.includes('Confirmed quotation') &&
          source.includes(order.quote_id) &&
          source.includes('T/T'),
      )
  }
  const png = await sharp({ create: { width: 12, height: 20, channels: 3, background: '#13544b' } })
    .withMetadata()
    .png()
    .toBuffer()
  const upload = (
    target_type: AttachmentTarget,
    target_id: string,
    bytes = png,
    name = 'private.png',
    role: Role = '负责人',
  ) =>
    http
      .post('/v1/attachments')
      .set('x-demo-role', encodeURIComponent(role))
      .field({ target_type, target_id, note: 'PRIVATE-NOTE' })
      .attach('file', bytes, name)
  const bank: Data<'bankEntries'> = (await get('finance/bank-entries')).body.data
  const entry = bank.find((e) => e.bank_ref === 'TR-4')!.entry_id
  await forbidden(upload('bank_entry', entry, png, 'private.png', '运营'))
  await forbidden(upload('order_handover', order.order_id).set('x-workspace', 'B2C'))
  await forbidden(upload('bank_entry', entry).set('x-store-id', 'foreign'))
  await forbidden(upload('compliance_task', task.task_id, png, 'hidden.png', '资料员'))
  await upload('bank_entry', entry, png, 'disguise.pdf').expect(415)
  await upload('bank_entry', entry, Buffer.alloc(15 * 1024 * 1024 + 1), 'large.png').expect(413)
  const signed: Data<'attachment'> = (
    await upload('bank_entry', entry, pdf, '银行水单.pdf', '财务').expect(201)
  ).body.data
  assert.equal(signed.file_name, '银行水单.pdf')
  assert.equal(signed.sha256, sha(pdf))
  const bankPath = 'attachments/' + signed.attachment_id
  await forbidden(get(bankPath + '/download', '运营'))
  await forbidden(get(bankPath + '/download').set('x-store-id', 'foreign'))
  await forbidden(get(bankPath + '/preview').set('x-workspace', 'B2C'))
  assert.equal((await get(bankPath + '/preview', '财务').expect(200)).body.data.data_url, null)
  assert.deepEqual(await binary(get(bankPath + '/download', '财务')), pdf)
  const ids = await query(
    `SELECT e.event_id,c.claim_id,b.change_id FROM custody_events e JOIN claims c ON c.batch_id=e.batch_id
    JOIN bank_account_changes b ON b.source_lead_id=$1 WHERE e.batch_id=$2 LIMIT 1`,
    [order.lead_id, task.batch_id],
  )
  const links = ids[0] as Record<string, string>
  const targets: [AttachmentTarget, string][] = [
    ['order_handover', order.order_id],
    ['order_milestone', order.milestones[0].milestone_id],
    ['quote_confirmation', order.quote_version_id],
    ['compliance_task', task.task_id],
    ['custody_event', links.event_id],
    ['claim_evidence', links.claim_id],
    ['account_change', links.change_id],
  ]
  const files: Data<'attachment'>[] = []
  for (const [type, id] of targets) files.push((await upload(type, id).expect(201)).body.data)
  const a = files[0],
    path = 'attachments/' + a.attachment_id
  const list = 'attachments?target_type=order_handover&target_id=' + order.order_id
  assert.deepEqual((await get(list).expect(200)).body.data, [a])
  assert(!('object_ref' in a))
  assert.equal(a.sha256, sha(png))
  const preview = (await get(path + '/preview').expect(200)).body.data
  assert.match(preview.data_url, /^data:image\/webp;base64,/)
  assert.equal(
    (await sharp(Buffer.from(preview.data_url.split(',')[1], 'base64')).metadata()).exif,
    undefined,
  )
  assert.deepEqual(await binary(get(path + '/download')), png)
  const key = 'yuanfan/factory/sample/B2B/evidence/' + a.attachment_id
  assert.deepEqual(objects.get(key), png)
  const changed = Buffer.from(png)
  changed[0] ^= 1
  objects.set(key, changed)
  await get(path + '/download').expect(422)
  await get(path + '/preview').expect(422)
  objects.set(key, png)
  await migrate(db)
  await assert.rejects(
    query("UPDATE evidence_attachments SET note='overwrite'"),
    /append-only history/,
  )
  await assert.rejects(query('DELETE FROM evidence_attachments'), /append-only history/)
  const pack: Data<'evidencePackage'> = await create('compliance/evidence-packages', {
    task_id: task.task_id,
  })
  for (const file of [signed, ...files])
    assert(
      pack.manifest.timeline.some(
        (e) => e.object_id === file.attachment_id && e.digest === file.sha256,
      ),
    )
  assert(
    !/private.png|银行水单.pdf|PRIVATE-NOTE|object_ref|data:image/.test(
      JSON.stringify(pack.manifest),
    ),
  )
  await post(path + '/archive', {}).expect(200)
  assert.deepEqual((await get(list)).body.data, [])
  assert.deepEqual(objects.get(key), png)
  await assert.rejects(query('DELETE FROM attachment_archives'), /append-only history/)
  await http
    .post('/v1/media?product_id=' + p.product_id)
    .set('x-demo-role', encodeURIComponent('资料员'))
    .attach('file', png, 'coupler.png')
    .expect(201)
  const catalogue = 'catalog/catalogue/pdf',
    request = { product_ids: [p.product_id, order.product_id], title: 'Parts Collection' }
  await post(catalogue, { ...request, include_unverified: true }).expect(422)
  const book = (await binary(post(catalogue, request), true)).toString('latin1')
  for (const term of [
    '/DCTDecode',
    'Parts Collection',
    p.sku,
    order.sku,
    'AISI 316L',
    'Product version index',
  ])
    assert(book.includes(term), term)
  assert(!/UNVERIFIED-SPEC|PRIVATE-SOURCE|\(98765\) Tj/.test(book))
  assert(
    !(
      await binary(post(catalogue, { ...request, market: 'ca', product_ids: [p.product_id] }), true)
    ).includes('/DCTDecode'),
  )
  const actions = await query(
    "SELECT DISTINCT action FROM audit_events WHERE result='ok' AND (action LIKE 'pdf.%' OR action LIKE 'evidence.%')",
  )
  for (const action of [
    'pdf.quote',
    'pdf.document',
    'pdf.catalogue',
    'evidence.upload',
    'evidence.read',
    'evidence.download',
    'evidence.archive',
  ])
    assert(actions.some((r) => (r as { action: string }).action === action))
}
