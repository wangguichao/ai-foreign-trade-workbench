import { z } from 'zod'
import { BankInput, CustodyInput, SupplierInput, type Data } from '@ftw/contracts'
import {
  Fault,
  addSupplier,
  bankEntries,
  catalogIndex,
  custody,
  recordCustody,
  recordEntry,
  requireThat,
  supplierQuotes,
  type Session,
} from '@ftw/persistence'
import { hasCredential } from './product-sheet'
import { readSheet, type SheetFile } from './spreadsheet'

const columns = {
  bank: {
    bank_ref: '银行流水号',
    entry_date: '入账日期',
    payer_name: '付款方',
    currency: '币种',
    gross_amount: '原币总额',
    bank_fee: '银行手续费',
    net_amount: '净到账金额',
    fx_rate_to_cny: '折人民币汇率',
    fx_source: '汇率来源',
    fx_date: '汇率日期',
    entry_type: '流水类型',
    evidence_ref: '凭证',
  },
  custody: {
    node_type: '交接节点',
    external_ref: '回执号',
    qty: '数量',
    unit: '单位',
    carton_no: '箱号',
    weight_kg: '重量(kg)',
    occurred_at: '交接时间(含时区)',
    evidence_ref: '凭证',
    note: '备注',
  },
  supplier: {
    sku: 'SKU',
    supplier_name: '供应商名称',
    quote_unit: '回价单位',
    units_per_pack: '每单位件数',
    unit_price_cny: '每单位回价(元)',
    tax_included: '是否含税',
    freight_included: '是否含运费',
    freight_cny: '另列运费(元)',
    lead_days: '交期(天)',
    valid_to: '有效期',
    source_ref: '回价凭证',
    price_per_piece_cny: '折合每件(元)',
  },
}
export type Ledger = keyof typeof columns
const nodes = {
  dispatched: '发货箱单',
  forwarder_handed: '货代交接',
  warehouse_received: '仓库签收',
  listed: '首批上架',
}
const types = {
  customer_receipt: '客户回款',
  claim_payout: '赔付到账',
  refund: '退款',
}
const units = { piece: '件', carton: '箱', set: '套' }
const choice = (labels: Record<string, string>, v: string) =>
  Object.keys(labels).find((k) => labels[k] === v) ?? v
const flag = (v: string) =>
  !v || v === '待核'
    ? null
    : /^(是|含|包含|true|yes|1)$/i.test(v)
      ? true
      : /^(否|不含|false|no|0)$/i.test(v)
        ? false
        : v
const number = (v: string) => (/^\d+$/.test(v) ? Number(v) : NaN)
const render = (v: unknown) =>
  v == null
    ? ''
    : typeof v === 'boolean'
      ? v
        ? '是'
        : '否'
      : v instanceof Date
        ? v.toISOString()
        : String(v)
async function scope(s: Session, batchId?: string) {
  if (batchId) await s.one('SELECT 1 FROM shipment_batches WHERE @s AND batch_id=?', batchId)
}
export async function ledgerTable(s: Session, kind: Ledger, template: boolean, batchId?: string) {
  await scope(s, batchId)
  const table: string[][] = [Object.values(columns[kind])]
  if (template) {
    if (kind === 'bank')
      table.push([
        'BANK-0001',
        '2026-12-21',
        '示例买家',
        'USD',
        '100',
        '2',
        '98',
        '',
        '',
        '',
        '客户回款',
        '示例回单',
      ])
    if (kind === 'supplier')
      table.push([
        'AF-1001',
        '示例供应商',
        '箱',
        '24',
        '120',
        '是',
        '',
        '',
        '15',
        '2027-03-01',
        '示例报价单',
        '',
      ])
    if (kind === 'custody')
      Object.values(nodes).forEach((name, i) =>
        table.push([
          name,
          'DEMO-0' + (i + 1),
          '1',
          '件',
          '',
          '',
          '2026-12-2' + i + 'T08:00:00.000Z',
          '示例交接单',
          '',
        ]),
      )
    return table
  }
  function add(row: Record<string, unknown>) {
    table.push(Object.keys(columns[kind]).map((k) => render(row[k])))
  }
  if (kind === 'bank')
    for (const e of await bankEntries(s)) add({ ...e, entry_type: types[e.entry_type] })
  if (kind === 'custody')
    for (const e of await custody(s, batchId!)) add({ ...e, node_type: nodes[e.node_type] })
  if (kind === 'supplier') {
    const products = new Map((await catalogIndex(s)).map((p) => [p.product_id, p.sku]))
    for (const e of await supplierQuotes(s))
      add({
        ...e,
        sku: products.get(e.product_id),
        quote_unit: units[e.quote_unit],
      })
  }
  await s.audit(kind + '.export', batchId ?? null, 'ok', {
    evidence_ref: JSON.stringify({ rows: table.length - 1 }),
  })
  return table
}
export async function importLedger(s: Session, kind: Ledger, file: SheetFile, batchId?: string) {
  await scope(s, batchId)
  const { headers, rows } = readSheet(file)
  requireThat(!hasCredential(headers), 422, 'sheet_sensitive')
  const fields: Record<string, string> = columns[kind]
  const mapping = Object.entries(fields).map(([key, label]) => {
    const matches = headers.flatMap((h, i) =>
      h.normalize('NFKC') === label || h.toLowerCase() === key ? [i] : [],
    )
    requireThat(matches.length < 2, 422, 'sheet_mapping')
    return [key, matches[0] ?? -1] as const
  })
  const result: Data<'ledgerResult'> = {
    created: 0,
    skipped: 0,
    duplicate_skipped: 0,
    errors: [],
    rows: [],
  }
  const products = new Map(
    kind === 'supplier' ? (await catalogIndex(s)).map((p) => [p.sku, p.product_id]) : [],
  )
  for (const { cells, line } of rows) {
    await s.sql.query('SAVEPOINT ledger_row')
    try {
      requireThat(!hasCredential(cells), 422, 'sheet_sensitive')
      const v: Record<string, string> = Object.fromEntries(
        mapping.map(([k, i]) => [k, cells[i] ?? '']),
      )
      let status: Data<'ledgerResult'>['rows'][number]['status'] = 'created',
        price: string | undefined
      if (kind === 'bank') {
        if ((await s.rows('SELECT 1 FROM bank_entries WHERE @s AND bank_ref=?', v.bank_ref)).length)
          status = 'skipped'
        else
          await recordEntry(
            s,
            BankInput.parse({
              ...v,
              currency: v.currency.toUpperCase(),
              entry_type: choice(types, v.entry_type),
              net_amount: v.net_amount || undefined,
              fx_rate_to_cny: v.fx_rate_to_cny || null,
              fx_source: v.fx_source || null,
              fx_date: v.fx_date || null,
            }),
          )
      } else if (kind === 'custody') {
        const input = CustodyInput.parse({
          ...v,
          node_type: choice(nodes, v.node_type),
          qty: number(v.qty),
          carton_no: v.carton_no || null,
          weight_kg: v.weight_kg || null,
          note: v.note || null,
        })
        const receipt = await recordCustody(s, batchId!, input)
        if (receipt.duplicate) status = 'duplicate_skipped'
      } else {
        const product_id = products.get(v.sku)
        requireThat(product_id, 422, 'unknown_sku')
        requireThat(!v.valid_to.startsWith('0000'), 422, 'validation')
        const quote = await addSupplier(
          s,
          SupplierInput.parse({
            product_id,
            supplier_name: v.supplier_name,
            quote_unit: choice(units, v.quote_unit),
            units_per_pack: number(v.units_per_pack),
            unit_price_cny: v.unit_price_cny,
            tax_included: flag(v.tax_included),
            freight_included: flag(v.freight_included),
            freight_cny: v.freight_cny || null,
            lead_days: number(v.lead_days),
            valid_to: v.valid_to,
            source_ref: v.source_ref,
          }),
        )
        price = quote.price_per_piece_cny
      }
      result[status]++
      result.rows.push({
        line,
        status,
        ref: v.bank_ref ?? v.external_ref ?? v.sku,
        price_per_piece_cny: price,
      })
    } catch (e) {
      // A custody transition can fail after the receipt insert. Revert the whole row.
      await s.sql.query('ROLLBACK TO SAVEPOINT ledger_row')
      if (e instanceof Fault && [409, 422].includes(e.status))
        result.errors.push({ line, code: e.code })
      else if (e instanceof z.ZodError)
        result.errors.push({
          line,
          code: 'validation',
          field: fields[String(e.issues[0].path[0])],
        })
      else throw e
    }
    await s.sql.query('RELEASE SAVEPOINT ledger_row')
  }
  const { created, skipped, duplicate_skipped, errors } = result
  await s.audit(kind + '.batch_import', batchId ?? null, 'ok', {
    evidence_ref: JSON.stringify({
      created,
      skipped,
      duplicate_skipped,
      errors: errors.length,
    }),
  })
  return result
}
