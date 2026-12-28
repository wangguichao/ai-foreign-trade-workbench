import assert from 'node:assert/strict'
import type supertest from 'supertest'
import { type Data, type Role } from '@ftw/contracts'
import { readSheet, writeSheet } from './spreadsheet'
import { zip } from './sheet-zip'

export async function importFlow(http: ReturnType<typeof supertest>) {
  const role = (r: Role) => encodeURIComponent(r)
  const get = (path: string, r: Role = '负责人') =>
    http.get('/v1/' + path).set('x-demo-role', role(r))
  const file = (
    path: string,
    bytes: Buffer,
    ext: string,
    r: Role = '负责人',
    fields: Record<string, string> = {},
  ) =>
    http
      .post('/v1/' + path)
      .set('x-demo-role', role(r))
      .field(fields)
      .attach('file', bytes, 'import.' + ext)
  async function download(path: string, ext: string, r: Role = '负责人') {
    const result = await get(path + (path.includes('?') ? '&' : '?') + 'format=' + ext, r)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => done(null, Buffer.concat(chunks)))
      })
      .expect(200)
    return result.body as Buffer
  }
  const products = 'products/import/',
    options = { pack_code: 'auto' }
  const preview = async (bytes: Buffer, ext: string, extra: Record<string, string> = {}) =>
    (
      await file(products + 'preview', bytes, ext, '资料员', {
        ...options,
        ...extra,
      }).expect(201)
    ).body.data as Data<'importPreview'>
  const commit = async (
    bytes: Buffer,
    ext: string,
    p: Data<'importPreview'>,
    extra: Record<string, string> = {},
  ) =>
    (
      await file(products + 'commit', bytes, ext, '资料员', {
        ...options,
        ...extra,
        preview_id: p.preview_id,
      }).expect(201)
    ).body.data as Data<'importResult'>
  const xlsx = await download(products + 'template?pack_code=auto', 'xlsx')
  const csv = await download(products + 'template?pack_code=auto', 'csv')
  for (const pack_code of ['general', 'hardware_home']) {
    const book = await download(products + 'template?pack_code=' + pack_code, 'xlsx')
    const sample = await preview(book, 'xlsx', { pack_code })
    assert.equal(sample.create_count, 1)
    assert.equal(sample.rows[0].normalized?.facts.material.value, '不锈钢')
    if (pack_code === 'hardware_home')
      assert.deepEqual(sample.rows[0].normalized?.facts.tolerance_mm.value, {
        upper: '+0.1',
        lower: '-0.1',
      })
  }
  const first = await preview(xlsx, 'xlsx')
  assert.equal(first.create_count, 2)
  const a = first.rows[0].normalized!
  assert.equal(a.facts.oe_no.value, '04152-YZZA1')
  assert.equal(a.facts.oe_no.verification, 'unverified')
  assert.equal(a.facts.oe_no.allowed, false)
  assert.equal(a.facts.units_per_pack.value, 24)
  assert.deepEqual(a.facts.fitments.value, [
    { model: 'Toyota Camry', from: 2018, to: 2024 },
    { model: 'Lexus ES350', from: 2019, to: 2023 },
  ])
  assert.equal(first.rows[1].normalized!.facts.moq, undefined)
  assert(first.rows[1].missing.includes('起订量'))
  assert.equal((await preview(csv, 'csv')).rows[1].normalized!.facts.oe_no.value, '001807')
  const created = await commit(xlsx, 'xlsx', first)
  assert.equal(created.created, 2)
  await file(products + 'commit', xlsx, 'xlsx', '资料员', {
    ...options,
    preview_id: first.preview_id,
  }).expect(409)
  for (const r of ['运营', '财务'] as const) {
    const denied = await file(products + 'commit', csv, 'csv', r, options).expect(403)
    const audit: Data<'audit'> = (await get('audit-events').expect(200)).body.data
    assert(
      audit.items.some(
        (e) =>
          e.request_id === denied.body.request_id &&
          e.result === 'denied' &&
          e.action === 'catalog',
      ),
    )
  }
  const skip = await preview(csv, 'csv')
  assert.equal(skip.skip_count, 2)
  assert.equal((await commit(csv, 'csv', skip)).skipped, 2)
  const append = { duplicate_policy: 'append_version' }
  const updated = await preview(csv, 'csv', append)
  assert.equal(updated.update_count, 2)
  const revision = await commit(csv, 'csv', updated, append)
  assert.equal(revision.updated, 2)
  assert.equal(revision.rows[0].product_id, created.rows[0].product_id)
  assert.notEqual(revision.rows[0].version_id, created.rows[0].version_id)
  const mapping = { mapping: JSON.stringify({ name_zh: '自定义品名' }) }
  const custom = Buffer.from(
    '\uFEFFItem No,自定义品名,English Name,Part No,Fitment,PCS/CTN,Material\r\nNEW-01,"法兰,""小""\n件",=1+1,00031,,20,Steel\r\nNEW-01,重复品名,Other\r\nBAD,错误,Foo,,wrong,-1\r\n,缺编码,Other\r\nHIDDEN,密码,Other',
  )
  const check = await preview(custom, 'csv', mapping)
  assert.equal(check.suggested_mapping.oe_no, 'Part No')
  assert.equal(check.error_count, 4)
  assert.equal(check.rows[0].normalized?.name_zh, '法兰,"小"\n件')
  assert.equal(check.rows[2].reasons.length, 2)
  assert(!JSON.stringify(check).includes('HIDDEN'))
  assert.equal((await commit(custom, 'csv', check, mapping)).created, 1)
  const exported = await download('products/export?pack_code=auto', 'csv', '运营')
  assert(exported.toString().includes('"\'=1+1"'))
  assert(exported.toString().includes('04152-YZZA1'))
  const exportedBook = await download('products/export?pack_code=auto', 'xlsx')
  assert((await preview(exportedBook, 'xlsx')).rows.some((r) => r.values.oe_no === '00031'))
  await file(
    products + 'preview',
    Buffer.from('SKU\n' + 'a\n'.repeat(501)),
    'csv',
    '资料员',
    options,
  ).expect(422)
  const shared = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>',
    'xl/sharedStrings.xml':
      '<sst><si><t>SKU</t></si><si><r><t>00</t></r><r><t>15</t></r></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c></row><row><c r="A2" t="s"><v>1</v></c><c r="C2"><v>20</v></c></row></sheetData></worksheet>',
  })
  assert.deepEqual(readSheet({ buffer: shared, originalname: 'a.xlsx' }).rows[0].cells, [
    '0015',
    '',
    '20',
  ])
  shared.writeUInt32LE(21 * 1024 * 1024, shared.indexOf(Buffer.from([80, 75, 1, 2])) + 24)
  await file(products + 'preview', shared, 'xlsx', '资料员', options).expect(422)
  const bank = 'finance/bank-entries'
  const statement = await download(bank + '/template', 'xlsx', '财务')
  const ledger = async (path: string, data: Buffer, ext = 'csv', r: Role = '运营') =>
    (await file(path + '/import', data, ext, r).expect(201)).body.data as Data<'ledgerResult'>
  assert.equal((await ledger(bank, statement, 'xlsx', '财务')).created, 1)
  assert.equal((await ledger(bank, statement, 'xlsx', '财务')).skipped, 1)
  const entries: Data<'bankEntries'> = (await get(bank, '财务')).body.data
  assert.equal(entries.find((e) => e.bank_ref === 'BANK-0001')!.fx_rate_to_cny, null)
  assert((await download(bank + '/export', 'csv', '财务')).toString().includes('BANK-0001'))
  await get(bank + '/export', '运营').expect(403)
  const result = await http
    .post('/v1/batches')
    .set('x-demo-role', role('运营'))
    .send({
      product_id: created.rows[0].product_id,
      batch_no: 'SPR-001',
      warehouse_name: '示例仓',
      channel_mode: 'direct_warehouse',
      responsible_party: '仓管',
      bill_availability: '签收后',
      unit_cost_cny: '80',
      sent_qty: 2,
      carton_count: 1,
      tracking_no: 'SP-01',
      packaging_spec: '2 件/箱',
      carrier_name: '示例物流',
    })
    .expect(201)
  const batch = 'batches/' + result.body.data.batch_id,
    path = batch + '/custody'
  const receipt = await download(path + '/template', 'csv')
  assert.equal((await ledger(path, receipt)).created, 4)
  assert.equal((await ledger(path, receipt)).duplicate_skipped, 4)
  const conflict = await ledger(path, Buffer.from(receipt.toString().replace('"1"', '"2"')))
  assert.equal(conflict.errors[0].code, 'receipt_conflict')
  assert.equal(conflict.duplicate_skipped, 3)
  assert.equal((await get(batch + '/stock')).body.data.balances.sellable, 1)
  assert.equal((await ledger(path, await download(path + '/export', 'csv'))).duplicate_skipped, 4)
  const supplier = 'supplier-quotes'
  const quotes = await ledger(supplier, await download(supplier + '/template', 'csv'))
  assert.equal(quotes.rows[0].price_per_piece_cny, '5')
  assert((await download(supplier + '/export', 'csv')).toString().includes('AF-1001'))
  const wrong = writeSheet('csv', [['SKU'], ['UNKNOWN-SKU']])
  assert.equal((await ledger(supplier, wrong)).errors[0].code, 'unknown_sku')
}
