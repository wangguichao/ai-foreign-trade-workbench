import { quotationDraft } from '@ftw/ai'
import type { QuoteInput, QuoteVersion, SupplierInput, SupplierQuote } from '@ftw/contracts'
import { extendedCost, perPiece, quoteImpact } from '../../calculation'
import { current } from './catalog'
import { activeLead, findLead } from './inquiries'
import { requireThat, Session, uid } from './db'

const supplierSql = `SELECT *,to_char(valid_to,'YYYY-MM-DD') AS valid_to,
  unit_price_cny::text AS unit_price_cny,freight_cny::text AS freight_cny FROM supplier_quotes WHERE @s`
function supplierPrice(row: SupplierQuote) {
  return { ...row, price_per_piece_cny: perPiece(row.unit_price_cny, row.units_per_pack) }
}
export async function supplierQuotes(s: Session, product?: string) {
  const rows = await s.rows<SupplierQuote>(
    supplierSql +
      (product ? ' AND product_id=?' : '') +
      ' ORDER BY created_at DESC,supplier_quote_id',
    product,
  )
  await s.audit('supplier.read', product ?? null)
  return rows.map(supplierPrice)
}
export async function addSupplier(s: Session, input: ReturnType<typeof SupplierInput.parse>) {
  requireThat(input.quote_unit !== 'piece' || input.units_per_pack === 1, 422, 'piece_unit')
  requireThat(!(await current(s, input.product_id)).archived, 409, 'stale_product')
  const supplier_quote_id = uid()
  await s.insert('supplier_quotes', { ...input, supplier_quote_id })
  await s.audit('supplier.create', supplier_quote_id)
  return supplierPrice(
    await s.one<SupplierQuote>(supplierSql + ' AND supplier_quote_id=?', supplier_quote_id),
  )
}

const projection = `SELECT v.*,to_char(v.fx_date,'YYYY-MM-DD') AS fx_date,to_char(v.valid_to,'YYYY-MM-DD') AS valid_to,
  h.current_version_id=v.version_id AS is_current,p.sku,pv.name_zh AS product_name,
  m.original_text AS source_text,m.source_ref,
  a.created_by AS approved_by,a.created_at AS approved_at,au.display_name AS approver_name,cu.display_name AS confirmer_name,
  c.confirmation_ref,c.created_by AS customer_confirmed_by,c.created_at AS customer_confirmed_at
  FROM quotes h
  JOIN quote_versions v ON @s.v AND v.quote_id=h.quote_id
  JOIN products p ON @e.p AND p.product_id=h.product_id
  JOIN product_versions pv ON @e.pv AND pv.version_id=v.product_version_id
  LEFT JOIN lead_messages m ON @s.m AND m.version_id=v.source_message_id AND m.lead_id=v.lead_id
  LEFT JOIN quote_decisions a ON @s.a AND a.version_id=v.version_id AND a.decision='approved'
  LEFT JOIN quote_decisions c ON @s.c AND c.version_id=v.version_id AND c.decision='customer_confirmed'
  LEFT JOIN users au ON @e.au AND au.user_id=a.created_by
  LEFT JOIN users cu ON @e.cu AND cu.user_id=c.created_by
  WHERE @s.h`

function present(v: QuoteVersion): QuoteVersion {
  const missing_fees = v.extra_fees.filter((f) => f.amount === null)
  const formal = v.cost_cny !== null && (!v.approval_required || !!v.approved_by)
  return {
    ...v,
    missing_fees,
    bilingual_quote_en: formal ? v.bilingual_quote_en : null,
    bilingual_quote_zh: formal ? v.bilingual_quote_zh : null,
    production_handover_ready: v.is_current && formal && !!v.confirmation_ref,
  }
}
export async function quoteHead(s: Session, quote: string) {
  return present(
    await s.one<QuoteVersion>(
      projection + ' AND h.quote_id=? AND v.version_id=h.current_version_id FOR UPDATE OF h',
      quote,
    ),
  )
}
// Only customer-facing fields cross the print boundary, including for historical versions.
export async function formalQuote(s: Session, quote: string, version: string) {
  const v = present(
    await s.one<QuoteVersion>(projection + ' AND h.quote_id=? AND v.version_id=?', quote, version),
  )
  requireThat(v.cost_cny !== null && !v.missing_fees.length, 409, 'missing_fee')
  requireThat(!v.approval_required || v.approved_by, 409, 'quote_approval_required')
  const {
    sku,
    version_no,
    product_version_id,
    product_name,
    lead_id,
    qty,
    unit_price_usd,
    incoterms,
    payment_terms,
    packing_terms,
    lead_days,
    valid_to,
    created_at,
  } = v
  return {
    sku,
    version_no,
    product_version_id,
    product_name,
    lead_id,
    qty,
    unit_price_usd,
    incoterms,
    payment_terms,
    packing_terms,
    lead_days,
    valid_to,
    created_at,
    total_usd: extendedCost(qty, unit_price_usd),
  }
}
export async function quotes(s: Session, lead?: string) {
  if (lead) await findLead(s, lead)
  const rows = await s.rows<QuoteVersion>(
    projection +
      ' AND v.version_id=h.current_version_id' +
      (lead ? ' AND h.lead_id=?' : '') +
      ' ORDER BY v.created_at DESC,v.version_id',
    lead,
  )
  await s.audit('quote.read', lead ?? null)
  return rows.map(present)
}
export async function versions(s: Session, quote: string) {
  const rows = await s.rows<QuoteVersion>(
    projection + ' AND h.quote_id=? ORDER BY v.version_no DESC',
    quote,
  )
  requireThat(rows.length, 403, 'scope_denied')
  await s.audit('quote.history', quote)
  return rows.map(present)
}

export async function saveQuote(
  s: Session,
  input: QuoteInput,
  quote_id: string = uid(),
  expected?: string,
) {
  const previous = expected ? await quoteHead(s, quote_id) : undefined
  if (previous) {
    requireThat(previous.version_id === expected, 409, 'stale_version')
    requireThat(
      previous.lead_id === input.lead_id && previous.product_id === input.product_id,
      422,
      'quote_binding',
    )
  }
  const { lead_id, product_id, source_message_id, supplier_quote_id } = input
  const lead = await activeLead(s, lead_id)
  requireThat(!lead.product_id || lead.product_id === product_id, 422, 'quote_binding')
  const product = await current(s, product_id)
  requireThat(
    !product.archived && product.version_id === input.product_version_id,
    409,
    'stale_product',
  )
  if (source_message_id)
    await s.one(
      `SELECT 1 FROM lead_messages WHERE @s AND lead_id=? AND version_id=?
    AND version_no=1 AND direction='inbound'`,
      lead_id,
      source_message_id,
    )
  if (supplier_quote_id)
    await s.one(
      'SELECT 1 FROM supplier_quotes WHERE @s AND product_id=? AND supplier_quote_id=?',
      product_id,
      supplier_quote_id,
    )
  const version_id = uid(),
    version_no = (previous?.version_no ?? 0) + 1,
    previous_version_id = previous?.version_id ?? null
  const impact = quoteImpact(input, previous)
  if (s.actor.role !== '负责人' && !impact.approval_required) {
    impact.approval_reasons.push('运营草稿待确认价格与交期')
    impact.approval_required = true
  }
  if (!previous)
    await s.insert('quotes', { quote_id, lead_id, product_id, current_version_id: version_id })
  await s.insert('quote_versions', {
    ...input,
    extra_fees: JSON.stringify(input.extra_fees),
    quote_id,
    version_id,
    version_no,
    previous_version_id,
    ...impact,
    ...quotationDraft(input, product.sku, version_no),
  })
  if (previous)
    await s.one(
      'UPDATE quotes SET current_version_id=? WHERE @s AND quote_id=? AND current_version_id=? RETURNING quote_id',
      version_id,
      quote_id,
      previous_version_id,
    )
  await s.rows(
    "UPDATE leads SET status='quoting' WHERE @s AND lead_id=? AND status IN ('new','qualified')",
    lead_id,
  )
  await s.audit('quote.version', quote_id, 'ok', {
    previous_version_id,
    version_id,
    evidence_ref: source_message_id,
  })
  return quoteHead(s, quote_id)
}

export async function decideQuote(
  s: Session,
  id: string,
  expected: string,
  confirmation_ref?: string,
) {
  const v = await quoteHead(s, id)
  requireThat(v.version_id === expected, 409, 'stale_version')
  await activeLead(s, v.lead_id)
  requireThat(v.cost_cny !== null, 422, 'missing_fee')
  requireThat(!v.confirmation_ref, 409, 'already_confirmed')
  if (confirmation_ref)
    requireThat(!v.approval_required || v.approved_by, 409, 'quote_approval_required')
  else requireThat(!v.approved_by, 409, 'already_confirmed')
  const decision = confirmation_ref ? 'customer_confirmed' : 'approved'
  await s.insert('quote_decisions', {
    version_id: v.version_id,
    decision,
    confirmation_ref: confirmation_ref ?? null,
  })
  await s.audit(confirmation_ref ? 'quote.confirm' : 'quote.approve', id, 'ok', {
    version_id: v.version_id,
  })
  return quoteHead(s, id)
}
