import type {
  Data,
  PackageInput,
  ReviewInput,
  RuleInput,
  TaskInput,
  TariffInput,
} from '@ftw/contracts'
import { tariffEstimate } from '../../calculation'
import { asset } from './catalog'
import { hash, requireThat, Session, uid } from './db'
import { linkOrder } from './finance'
import { activeAttachment } from './attachments'

type Rule = Data<'rule'>
type Task = Data<'complianceTask'>
type Input = ReturnType<typeof TaskInput.parse>
const ruleSql = `SELECT *,effective_from::text,effective_to::text FROM compliance_rules WHERE @s`
export async function rules(s: Session) {
  return s.rows<Rule>(ruleSql + ' ORDER BY scenario,version_no DESC')
}
export async function addRule(s: Session, input: ReturnType<typeof RuleInput.parse>) {
  requireThat(!input.effective_to || input.effective_to >= input.effective_from, 422, 'validation')
  requireThat(input.scenario !== 'tax_9810' || input.reviewer_role === '财务', 422, 'validation')
  if (['chargeback_dispute', 'eu_low_value_tariff'].includes(input.scenario))
    requireThat(['负责人', '财务'].includes(input.reviewer_role), 422, 'validation')
  const previous = await s.one<{ n: number }>(
    'SELECT max(version_no) AS n FROM compliance_rules WHERE @s AND scenario=?',
    input.scenario,
  )
  const rule_id = uid()
  await s.insert('compliance_rules', { ...input, version_no: previous.n + 1, rule_id })
  await s.audit('compliance.rule', rule_id)
  return s.one(ruleSql + ' AND rule_id=?', rule_id)
}
async function match(s: Session, t: Input) {
  const [rule] = await s.rows<Rule>(
    ruleSql +
      ` AND scenario=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)
    AND lower(country) IN ('*',lower(?)) AND lower(category) IN ('*',lower(?)) AND lower(channel) IN ('*',lower(?))
    ORDER BY version_no DESC LIMIT 1`,
    t.scenario,
    t.transaction_date,
    t.transaction_date,
    t.country,
    t.category,
    t.channel,
  )
  requireThat(rule, 422, 'no_rule')
  return rule
}
const taskSql = `SELECT t.*,t.transaction_date::text,t.due_date::text,r.scenario,r.version_no,
  coalesce(v.order_id,t.order_id) AS order_id,coalesce(v.batch_id,t.batch_id) AS batch_id,
  coalesce(v.status,t.status) AS status,coalesce(v.facts,t.facts) AS facts,coalesce(v.missing_items,t.missing_items) AS missing_items,
  v.created_by AS reviewed_by,v.created_at AS reviewed_at,v.evidence_ref AS review_ref,u.display_name AS reviewer_name
  FROM compliance_tasks t JOIN compliance_rules r ON @s.r AND r.rule_id=t.rule_id
  LEFT JOIN LATERAL (SELECT * FROM compliance_reviews c WHERE @s.c AND c.task_id=t.task_id
    ORDER BY c.created_at DESC LIMIT 1) v ON true
  LEFT JOIN users u ON @e.u AND u.user_id=v.created_by WHERE @s.t`
const taskById = (s: Session, id: string) => s.one<Task>(taskSql + ' AND t.task_id=?', id)
export async function complianceTasks(s: Session) {
  const limited = s.actor.role === '资料员' || s.actor.role === '运营'
  const rows = await s.rows<Task>(
    taskSql + (limited ? ' AND t.reviewer_role=?' : '') + ' ORDER BY t.due_date,t.created_at DESC',
    s.actor.role,
  )
  await s.audit('compliance.tasks.read', null)
  return rows
}
function mayWork(s: Session, rule: Rule) {
  requireThat(s.actor.role === '负责人' || s.actor.role === rule.reviewer_role, 403, 'scope_denied')
}
const nodes = {
  dispatched: '发货',
  forwarder_handed: '交接',
  warehouse_received: '仓库签收',
  listed: '上架',
}
async function inspect(s: Session, t: Input, rule: Rule) {
  const f = t.facts,
    missing: string[] = []
  const need = (ok: unknown, item: string) => {
    if (!ok) missing.push(item)
  }
  let blocked = false
  switch (t.scenario) {
    case 'tax_9810': {
      need(f.declaration_line, '报关单项')
      need(t.batch_id, '出库批次')
      need(f.sales_evidence, '销售凭证')
      if (f.sold === undefined || f.unsold === undefined || f.returned === undefined)
        missing.push('已售、未售、退件数量待核算')
      else if (t.batch_id) {
        const batch = await s.one<{ sent_qty: number }>(
          'SELECT sent_qty FROM shipment_batches WHERE @s AND batch_id=?',
          t.batch_id,
        )
        need(
          f.sold + f.unsold + f.returned === batch.sent_qty,
          '数量不符，核对出库与净售、未售、退件',
        )
      }
      break
    }
    case 'eu_gpsr_19':
      need(f.manufacturer, '制造商')
      need(f.eu_responsible, '欧盟责任人或不适用依据')
      need(f.product_identifier, '商品识别')
      need(f.market_language && f.safety_warning, '目标市场语言安全警示')
      need(f.page_snapshot, '页面快照摘要')
      break
    case 'eu_low_value_tariff':
      blocked = !tariffEstimate(f).classified
      need(!blocked, 'HS 分类待人工核查')
      need(f.declaration_method, '申报方式')
      need(f.rate_source, '税率依据')
      break
    case 'ip_media_rights': {
      need(f.media_version_id, '素材原件')
      const covers = (v: string[], key: string) =>
        v.some((item) => item === '*' || item.toLowerCase() === key.toLowerCase())
      if (f.media_version_id) {
        const a = await asset(s, f.media_version_id)
        need(!a.archived && a.rights_status === 'approved', '有效授权链')
        need(covers(a.regions ?? [], t.country), '素材授权区域')
        need(covers(a.channels ?? [], t.channel), '素材授权渠道')
        const valid = await s.rows(
          `SELECT 1 FROM (SELECT * FROM rights_reviews WHERE @e AND media_version_id=?
          ORDER BY created_at DESC LIMIT 1) l WHERE l.valid_from::date<=? AND l.valid_to::date>=?`,
          f.media_version_id,
          t.transaction_date,
          t.transaction_date,
        )
        need(valid.length, '交易日素材授权')
      }
      need(f.brand_license, '商标授权书')
      need(f.brand_region && covers([f.brand_region], t.country), '品牌授权区域')
      need(f.brand_channel && covers([f.brand_channel], t.channel), '品牌授权渠道')
      const today = (await s.one<{ d: string }>('SELECT current_date::text AS d')).d
      need(
        f.brand_valid_to && f.brand_valid_to >= today && f.brand_valid_to >= t.transaction_date,
        '品牌授权期限',
      )
      break
    }
    case 'chargeback_dispute': {
      need(f.dispute_reason, '拒付原因')
      need(f.return_terms, '当时退货条款凭证')
      need(t.order_id, '订单')
      const batches = await s.rows<{ batch_id: string }>(
        `SELECT batch_id FROM shipment_batches WHERE @s AND order_id=?` +
          (t.batch_id ? ' AND batch_id=?' : ''),
        t.order_id,
        t.batch_id,
      )
      need(batches.length, '关联发运批次')
      for (const { batch_id } of batches) {
        const events = await s.rows<{ node_type: string }>(
          'SELECT node_type FROM custody_events WHERE @s AND batch_id=?',
          batch_id,
        )
        for (const [key, label] of Object.entries(nodes))
          need(
            events.some((e) => e.node_type === key),
            label + '凭证 · ' + batch_id.slice(0, 8),
          )
      }
      const messages = await s.rows(
        `SELECT 1 FROM lead_messages m JOIN orders o ON @s.o AND o.lead_id=m.lead_id
        WHERE @s.m AND o.order_id=? LIMIT 1`,
        t.order_id,
      )
      need(messages.length, '往来记录')
      break
    }
  }
  if (rule.version_no > 1)
    for (const item of rule.checklist)
      need(f.additional_evidence?.includes(item), '复核清单 · ' + item)
  return { missing_items: missing, status: blocked ? 'blocked_unknown_classification' : 'open' }
}
export async function openTask(s: Session, input: Input) {
  const rule = await match(s, input)
  mayWork(s, rule)
  const order_id = await linkOrder(s, input.order_id, input.batch_id)
  const task_id = uid()
  const check = await inspect(s, { ...input, order_id }, rule)
  const data = {
    ...input,
    order_id,
    task_id,
    rule_id: rule.rule_id,
    reviewer_role: rule.reviewer_role,
    ...check,
  }
  const { scenario, ...record } = data
  await s.insert('compliance_tasks', record)
  await s.audit('compliance.open.' + scenario, task_id, 'ok', { version_id: rule.rule_id })
  return taskById(s, task_id)
}
export async function reviewTask(
  s: Session,
  task_id: string,
  input: ReturnType<typeof ReviewInput.parse>,
) {
  const task = await taskById(s, task_id)
  const rule = await s.one<Rule>(ruleSql + ' AND rule_id=?', task.rule_id)
  mayWork(s, rule)
  requireThat(task.status !== 'resolved', 409, 'stale_version')
  const facts = { ...task.facts, ...input.facts }
  requireThat(
    (!task.order_id || !input.order_id || task.order_id === input.order_id) &&
      (!task.batch_id || !input.batch_id || task.batch_id === input.batch_id),
    422,
    'batch_mismatch',
  )
  const batch_id = task.batch_id ?? input.batch_id ?? null
  const order_id = await linkOrder(s, task.order_id ?? input.order_id ?? null, batch_id)
  const { missing_items, status } = await inspect(s, { ...task, order_id, batch_id, facts }, rule)
  requireThat(
    status !== 'blocked_unknown_classification' &&
      (input.status !== 'resolved' || !missing_items.length),
    422,
    'missing_evidence',
  )
  const review_id = uid()
  await s.insert('compliance_reviews', {
    ...input,
    task_id,
    review_id,
    order_id,
    batch_id,
    facts,
    missing_items,
  })
  await s.audit('compliance.' + input.status, task_id, 'ok', { version_id: review_id })
  return taskById(s, task_id)
}
export async function estimate(s: Session, input: ReturnType<typeof TariffInput.parse>) {
  const { classified, ...amounts } = tariffEstimate(input)
  const { country, channel, category, transaction_date, source_ref, original_location, due_date } =
    input
  const task = await openTask(s, {
    scenario: 'eu_low_value_tariff',
    country,
    channel,
    category,
    transaction_date,
    source_ref,
    original_location,
    due_date,
    order_id: null,
    batch_id: null,
    facts: {
      declaration_method: input.declaration_method,
      hs_code: input.hs_code ?? undefined,
      rate_source: input.rate_source ?? undefined,
      single: input.single,
      bundle: input.bundle,
      warehouse: input.warehouse,
      unit_tax_eur: input.unit_tax_eur ?? undefined,
    },
  })
  const notice = !classified
    ? 'HS 分类未知，暂停计税，转人工核查'
    : amounts.tax_amount === null
      ? '待补税率依据、单位税额或计税单位数'
      : '按录入依据试算（EUR），申报前请有权人核对'
  return { ...amounts, notice, task_id: task.task_id, rule_id: task.rule_id, status: task.status }
}

type Timeline = Data<'evidencePackage'>['manifest']['timeline']
// No free text, party names, raw messages, bank references, file locations or user IDs cross this boundary.
async function timeline(s: Session, t: Task) {
  const events: Timeline = []
  async function collect(kind: string, key: string, query: string, ...args: unknown[]) {
    for (const row of await s.rows(query, ...args)) {
      const instant = row.occurred_at ?? row.created_at
      const at = (instant instanceof Date ? instant : new Date(String(instant))).toISOString()
      const label = kind === '物流' ? nodes[row.node_type as keyof typeof nodes] : kind
      events.push({
        at,
        kind: label,
        object_id: String(row[key]),
        actor_alias: hash([s.entity, row.created_by]).slice(0, 12),
        digest: hash(JSON.parse(JSON.stringify(row))),
      })
    }
  }
  await collect(
    '适用规则',
    'rule_id',
    'SELECT * FROM compliance_rules WHERE @s AND rule_id=?',
    t.rule_id,
  )
  await collect(
    '原件核查',
    'task_id',
    'SELECT * FROM compliance_tasks WHERE @s AND task_id=?',
    t.task_id,
  )
  await collect(
    '审核记录',
    'review_id',
    'SELECT * FROM compliance_reviews WHERE @s AND task_id=?',
    t.task_id,
  )
  if (t.order_id) {
    const o = await s.one<{ lead_id: string; quote_version_id: string }>(
      'SELECT lead_id,quote_version_id FROM orders WHERE @s AND order_id=?',
      t.order_id,
    )
    await collect(
      '报价版本',
      'version_id',
      'SELECT * FROM quote_versions WHERE @s AND version_id=?',
      o.quote_version_id,
    )
    await collect(
      '报价签认',
      'version_id',
      'SELECT * FROM quote_decisions WHERE @s AND version_id=?',
      o.quote_version_id,
    )
    await collect('订单', 'order_id', 'SELECT * FROM orders WHERE @s AND order_id=?', t.order_id)
    await collect(
      '单证版本',
      'version_id',
      'SELECT * FROM document_versions WHERE @s AND order_id=?',
      t.order_id,
    )
    await collect(
      '沟通记录',
      'version_id',
      'SELECT * FROM lead_messages WHERE @s AND lead_id=?',
      o.lead_id,
    )
    await collect(
      '核销',
      'allocation_id',
      'SELECT * FROM payment_allocations WHERE @s AND order_id=?',
      t.order_id,
    )
    await collect(
      '银行凭证',
      'entry_id',
      `SELECT b.* FROM bank_entries b JOIN payment_allocations a ON @s.a AND a.entry_id=b.entry_id
      WHERE @s.b AND a.order_id=?`,
      t.order_id,
    )
    await collect(
      '费用',
      'fee_id',
      'SELECT * FROM fee_allocations WHERE @s AND order_id=?',
      t.order_id,
    )
    await collect(
      '汇率补证',
      'entry_id',
      `SELECT x.* FROM bank_fx_evidence x JOIN payment_allocations a
      ON @s.a AND a.entry_id=x.entry_id WHERE @s.x AND a.order_id=?`,
      t.order_id,
    )
  }
  const batches = await s.rows<{ batch_id: string }>(
    'SELECT batch_id FROM shipment_batches WHERE @s AND ' +
      (t.batch_id ? 'batch_id=?' : 'order_id=?'),
    t.batch_id ?? t.order_id,
  )
  for (const { batch_id } of batches) {
    await collect(
      '发运批次',
      'batch_id',
      'SELECT * FROM shipment_batches WHERE @s AND batch_id=?',
      batch_id,
    )
    await collect(
      '物流',
      'event_id',
      'SELECT * FROM custody_events WHERE @s AND batch_id=?',
      batch_id,
    )
    await collect('索赔', 'claim_id', 'SELECT * FROM claims WHERE @s AND batch_id=?', batch_id)
    await collect(
      '赔付进度',
      'event_id',
      `SELECT e.* FROM claim_events e JOIN claims c ON @s.c AND c.claim_id=e.claim_id
      WHERE @s.e AND c.batch_id=?`,
      batch_id,
    )
  }
  if (t.scenario === 'ip_media_rights' && t.facts.media_version_id) {
    const lineage = await s.rows<{ id: string }>(
      `WITH RECURSIVE lineage(id) AS (SELECT ?::text UNION
      SELECT p.parent_version_id FROM media_parents p JOIN lineage l ON l.id=p.media_version_id WHERE @e.p)
      SELECT id FROM lineage`,
      t.facts.media_version_id,
    )
    for (const { id } of lineage) {
      await collect(
        '素材原件',
        'version_id',
        'SELECT * FROM media_versions WHERE @e AND version_id=?',
        id,
      )
      await collect(
        '授权记录',
        'review_id',
        'SELECT * FROM rights_reviews WHERE @e AND media_version_id=?',
        id,
      )
    }
  }
  // Match each type separately. Reusing an identifier in another table never grants a link.
  const batchIds = batches.map((b) => b.batch_id)
  const attachments = await s.rows<{
    attachment_id: string
    created_by: string
    created_at: Date
    sha256: string
  }>(
    `SELECT a.attachment_id,a.created_by,a.created_at,a.sha256 FROM evidence_attachments a
    WHERE @s.a AND ${activeAttachment} AND (
      (a.target_type='compliance_task' AND a.target_id=?) OR
      (a.target_type='order_handover' AND a.target_id=?) OR
      (a.target_type='quote_confirmation' AND a.target_id IN (SELECT quote_version_id FROM orders WHERE @s AND order_id=?)) OR
      (a.target_type='order_milestone' AND a.target_id IN (SELECT milestone_id FROM order_milestones WHERE @s AND order_id=?)) OR
      (a.target_type='bank_entry' AND a.target_id IN (SELECT entry_id FROM payment_allocations WHERE @s AND order_id=?)) OR
      (a.target_type='account_change' AND a.target_id IN (SELECT c.change_id FROM bank_account_changes c
        JOIN orders o ON @s.o AND o.lead_id=c.source_lead_id WHERE @s.c AND o.order_id=?)) OR
      (a.target_type='custody_event' AND a.target_id IN (SELECT event_id FROM custody_events WHERE @s AND batch_id=ANY(?::text[]))) OR
      (a.target_type='claim_evidence' AND a.target_id IN (SELECT claim_id FROM claims WHERE @s AND batch_id=ANY(?::text[])))
    )`,
    t.task_id,
    t.order_id,
    t.order_id,
    t.order_id,
    t.order_id,
    t.order_id,
    batchIds,
    batchIds,
  )
  for (const a of attachments)
    events.push({
      kind: '私有附件',
      at: new Date(a.created_at).toISOString(),
      object_id: a.attachment_id,
      actor_alias: hash([s.entity, a.created_by]).slice(0, 12),
      digest: a.sha256,
    })
  const order = Object.values(nodes)
  return events.sort(
    (a, b) =>
      a.at.localeCompare(b.at) ||
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      a.digest.localeCompare(b.digest),
  )
}
export async function createPackage(s: Session, input: ReturnType<typeof PackageInput.parse>) {
  const t = await taskById(s, input.task_id)
  requireThat(
    (!input.scenario || input.scenario === t.scenario) &&
      (!input.order_id || input.order_id === t.order_id) &&
      (!input.batch_id || input.batch_id === t.batch_id),
    403,
    'scope_denied',
  )
  const manifest = {
    task_id: t.task_id,
    scenario: t.scenario,
    rule_id: t.rule_id,
    version_no: t.version_no,
    order_id: t.order_id,
    batch_id: t.batch_id,
    status: t.status,
    missing_count: t.missing_items.length,
    timeline: await timeline(s, t),
  }
  const package_id = uid()
  await s.insert('evidence_packages', {
    package_id,
    task_id: t.task_id,
    manifest,
    package_hash: hash(manifest),
    redaction_summary:
      '仅含对象标识、时间、经办人代号与摘要，已移除账号、姓名、原文、凭证地址和文件。',
  })
  await s.audit('compliance.export', package_id, 'ok', { version_id: t.task_id })
  return s.one('SELECT * FROM evidence_packages WHERE @s AND package_id=?', package_id)
}
export async function evidencePackages(s: Session, id?: string) {
  const rows = await s.rows(
    'SELECT * FROM evidence_packages WHERE @s' +
      (id ? ' AND package_id=?' : '') +
      ' ORDER BY created_at DESC',
    id,
  )
  requireThat(!id || rows.length, 403, 'scope_denied')
  await s.audit('compliance.export.read', id ?? null)
  return rows
}
