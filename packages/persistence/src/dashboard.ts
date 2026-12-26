import { viewpoints, type Data } from '@ftw/contracts'
import type { Session } from './db'

type Card = Data<'today'>['groups'][number]['cards'][number]
export async function today(s: Session) {
  const { as_of, timezone } = await s.one<{ as_of: string; timezone: string }>(
    `SELECT (now() AT TIME ZONE timezone)::date::text AS as_of,timezone FROM (SELECT coalesce(
    (SELECT default_timezone FROM workspace_settings WHERE @e AND store_id=?),'Asia/Shanghai') AS timezone) settings`,
    s.scope.store_id,
  )
  const [sales, documents, marketing, logistics, finance] = await Promise.all(
    ['inquiry', 'document', 'read', 'fulfillment', 'finance'].map((a) => s.permitted(a)),
  )
  const visibility = [
    s.actor.role === '负责人' && sales,
    sales,
    documents,
    marketing,
    logistics,
    finance,
  ]
  const groups = viewpoints.map((role, i) => ({
    role,
    visible: visibility[i],
    cards: [] as Card[],
  }))
  function add(
    i: number,
    section: Card['section'],
    source_id: string,
    question: string,
    impact: string | null,
    due_date: string | null,
    owner_role: string,
    action: string,
    missing_items: string[] = [],
    focus_id = source_id,
    provider = owner_role,
    source_label?: string,
  ) {
    if (!visibility[i]) return
    const target =
      section === 'compliance'
        ? 'wallet'
        : section === 'release'
          ? 'records'
          : (['quote', 'quote', 'truck', 'studio', 'truck', 'wallet'] as const)[i]
    groups[i].cards.push({
      section,
      target,
      source_id,
      source_label,
      question,
      impact,
      due_date,
      owner_role,
      action,
      focus_id,
      provider,
      missing_items: [...missing_items, ...(!due_date ? ['截止时间'] : [])],
    })
  }
  if (sales) {
    const leads = await s.rows<{
      lead_id: string
      source_id: string
      party_review_status: string
      data_gaps: string[]
      status: string
      waiting: boolean
    }>(
      `SELECT l.lead_id,l.source_id,l.party_review_status,l.data_gaps,l.status,
        (SELECT m.status FROM lead_messages m WHERE @s.m AND m.lead_id=l.lead_id
          ORDER BY m.created_at DESC LIMIT 1) IN ('received','draft') AS waiting
        FROM leads l WHERE @s.l AND l.status<>'archived'`,
    )
    for (const l of leads) {
      if (l.party_review_status === 'pending_review')
        add(
          0,
          'lead',
          l.lead_id,
          '签约、付款、收货主体待核实',
          '1 位买家',
          null,
          '负责人',
          '核对三方委托关系',
          ['主体关系证明'],
          l.lead_id,
          '业务员',
          l.source_id,
        )
      if (l.waiting || l.status === 'new' || (l.status !== 'won' && l.data_gaps.length))
        add(
          1,
          'lead',
          l.lead_id,
          '询盘待补问或回复',
          '1 条询盘',
          null,
          '运营',
          '核对原话并补问',
          l.data_gaps,
          l.lead_id,
          '买家',
          l.source_id,
        )
    }
    const quotes = await s.rows<{
      version_id: string
      lead_id: string
      version_no: number
      qty: string
      valid_to: string
      low: boolean
      profit_cny: string | null
    }>(
      `SELECT v.version_id,v.lead_id,v.version_no,v.qty::text,v.valid_to::text,v.profit_cny::text,
        '贡献利润率低于底线'=ANY(v.approval_reasons) AND NOT EXISTS(SELECT FROM quote_decisions a WHERE @s.a
        AND a.version_id=v.version_id AND a.decision='approved') AS low
        FROM quotes q JOIN quote_versions v ON @s.v AND v.version_id=q.current_version_id
        JOIN leads l ON @s.l AND l.lead_id=q.lead_id AND l.status<>'archived'
        WHERE @s.q AND NOT EXISTS(SELECT FROM quote_decisions c WHERE @s.c AND c.version_id=v.version_id AND c.decision='customer_confirmed')`,
    )
    for (const v of quotes) {
      if (v.low)
        add(
          0,
          'pricing',
          v.version_id,
          '贡献利润率低于底线，待批示',
          v.profit_cny + ' CNY 预计贡献',
          v.valid_to,
          '负责人',
          '审批报价或调价',
          [],
          v.lead_id,
        )
      if (v.version_no > 1)
        add(
          1,
          'pricing',
          v.version_id,
          '报价 V' + v.version_no + ' 更改原承诺',
          v.qty + ' 件',
          v.valid_to,
          '运营',
          '对照前版并取得书面确认',
          v.profit_cny === null ? ['变动费用'] : ['客户书面确认'],
          v.lead_id,
          '采购与买家',
        )
    }
  }
  if (documents) {
    const orders = await s.rows<{
      order_id: string
      order_no: string
      qty: string
      milestone_id: string | null
      due_date: string | null
      acceptor_role: string
    }>(
      `SELECT o.order_id,o.order_no,o.qty::text,m.milestone_id,m.due_date::text,m.acceptor_role FROM orders o
      LEFT JOIN order_milestones m ON @s.m AND m.order_id=o.order_id AND m.status='pending'
      WHERE @s.o AND o.handover_status IN ('draft','in_production','ready_to_ship')`,
    )
    for (const o of orders)
      add(
        2,
        'order',
        o.milestone_id ?? o.order_id,
        o.milestone_id ? '交接里程碑待签收' : '图稿、样品与生产交接待复核',
        o.qty + ' 件',
        o.due_date,
        o.acceptor_role ?? '负责人',
        o.milestone_id ? '核对验收凭证并签收' : '复核签认版本与放行条件',
        o.milestone_id ? ['签收凭证'] : [],
        o.order_id,
        '跟单员',
        o.order_no,
      )
  }
  if (marketing) {
    const content = await s.rows<{
      version_id: string
      status: string | null
      approved: boolean
      scheduled_for: string | null
      attempt_id: string | null
    }>(
      `SELECT c.version_id,p.status,p.attempt_id,to_char(p.scheduled_for AT TIME ZONE ?::text,'YYYY-MM-DD HH24:MI') AS scheduled_for,
        (SELECT decision='approved' FROM approval_events a WHERE @s.a AND a.content_version_id=c.version_id
          ORDER BY created_at DESC LIMIT 1) AS approved FROM content_versions c
        LEFT JOIN LATERAL (SELECT * FROM publish_attempts a WHERE @s.a AND a.content_version_id=c.version_id ORDER BY a.created_at DESC LIMIT 1) p ON true
        WHERE @s.c AND (p.status='scheduled' OR ((p.status IS NULL OR p.status IN ('cancelled','failed'))
          AND NOT EXISTS (SELECT FROM content_versions n WHERE @s.n AND n.product_version_id=c.product_version_id
            AND n.channel=c.channel AND n.created_at>c.created_at)))`,
      timezone,
    )
    for (const c of content) {
      const scheduled = c.status === 'scheduled'
      add(
        3,
        scheduled ? 'release' : 'content',
        c.attempt_id ?? c.version_id,
        scheduled ? '内容已排期，待发布' : c.approved ? '已定稿，待发布' : '内容待定稿',
        '1 条内容',
        scheduled ? c.scheduled_for : null,
        c.approved ? '运营' : '负责人',
        scheduled ? '检查发布排期' : '核对营销内容',
        [],
        c.version_id,
      )
    }
    const rights = await s.rows<{
      media_version_id: string
      valid_to: string
    }>(`SELECT media_version_id,valid_to::date::text FROM
      (SELECT DISTINCT ON(media_version_id) * FROM rights_reviews WHERE @e ORDER BY media_version_id,created_at DESC) r
      WHERE decision='approved' AND valid_to<current_date+interval '30 days'`)
    for (const r of rights)
      add(
        3,
        'rights',
        r.media_version_id,
        '素材授权临期或已过期',
        '1 份素材',
        r.valid_to,
        '负责人',
        '核实授权期限并续证',
      )
  }
  if (logistics) {
    const batches = await s.rows<{
      batch_id: string
      batch_no: string
      claim_id: string | null
      evidence_deadline: string | null
      gap: number
      held: number
      received: boolean
    }>(
      `SELECT b.batch_id,b.batch_no,c.claim_id,c.evidence_deadline::text,
      b.sent_qty-(SELECT sum(qty) FROM custody_events u WHERE @s.u AND u.batch_id=b.batch_id AND node_type='listed') AS gap,
      (SELECT coalesce(sum(CASE WHEN to_state='return_inspection' THEN qty ELSE 0 END-
        CASE WHEN from_state='return_inspection' THEN qty ELSE 0 END),0) FROM stock_ledger l WHERE @s.l AND l.batch_id=b.batch_id) AS held,
      EXISTS(SELECT FROM claim_events e WHERE @s.e AND e.claim_id=c.claim_id AND e.status='received') AS received
      FROM shipment_batches b LEFT JOIN claims c ON @s.c AND b.batch_id=c.batch_id WHERE @s.b`,
    )
    for (const b of batches) {
      if (+b.held || (!b.claim_id && +b.gap > 0))
        add(
          4,
          'batch',
          b.batch_id,
          '批次上架差异与待检库存',
          '差额 ' + b.gap + ' 件 · 待检 ' + b.held + ' 件',
          b.received ? null : b.evidence_deadline,
          '运营',
          '对照四节点并追查差异',
          b.claim_id ? [] : ['差异原因', '举证期限'],
          b.batch_id,
          '仓库',
          b.batch_no,
        )
      if (b.claim_id && !b.received)
        add(
          4,
          'batch',
          b.claim_id,
          '索赔待核销',
          '1 笔索赔',
          b.evidence_deadline,
          '运营',
          '核对赔付到账凭证',
          ['实际到账凭证'],
          b.batch_id,
          '财务',
          b.batch_no,
        )
    }
  }
  if (finance) {
    const bank = await s.rows<{
      entry_id: string
      amount: string
      currency: string
      fx: boolean
    }>(`SELECT b.entry_id,b.currency,b.fx_rate_to_cny IS NULL
      AND NOT EXISTS(SELECT FROM bank_fx_evidence x WHERE @s.x AND x.entry_id=b.entry_id) AS fx,
      (b.net_amount-coalesce(sum(a.allocated_amount),0))::text AS amount FROM bank_entries b
      LEFT JOIN payment_allocations a ON @s.a AND a.entry_id=b.entry_id WHERE @s.b
      GROUP BY b.tenant_id,b.entity_id,b.store_id,b.workspace,b.entry_id`)
    for (const b of bank)
      if (/[1-9]/.test(b.amount) || b.fx)
        add(
          5,
          'bank',
          b.entry_id,
          b.fx ? '到账汇率待补' : '银行流水未分配完',
          b.amount + ' ' + b.currency,
          null,
          '财务',
          b.fx ? '补齐汇率依据' : '按订单拆配',
          b.fx ? ['汇率来源与日期'] : [],
        )
    const changes = await s.rows<{
      change_id: string
      verified: boolean
    }>(`SELECT b.change_id,e.status='verified' AS verified FROM bank_account_changes b
      LEFT JOIN bank_change_events e ON @s.e AND e.change_id=b.change_id AND e.status='verified' WHERE @s.b
      AND NOT EXISTS(SELECT FROM bank_change_events d WHERE @s.d AND d.change_id=b.change_id AND d.status IN ('approved','rejected'))`)
    for (const c of changes)
      add(
        5,
        'account',
        c.change_id,
        c.verified ? '收款变更待批准' : '收款变更待独立核验',
        '1 项变更',
        null,
        c.verified ? '负责人' : '财务',
        c.verified ? '查验核实记录' : '通过已存电话回拨',
        c.verified ? [] : ['独立核验凭证'],
      )
  }
  const tasks = await s.rows<{
    task_id: string
    scenario: string
    reviewer_role: string
    due_date: string
    missing_items: string[]
  }>(
    `SELECT t.task_id,r.scenario,t.reviewer_role,t.due_date::text,coalesce(v.missing_items,t.missing_items) AS missing_items
    FROM compliance_tasks t JOIN compliance_rules r ON @s.r AND r.rule_id=t.rule_id
    LEFT JOIN compliance_reviews v ON @s.v AND v.task_id=t.task_id AND v.status='under_review'
    WHERE @s.t AND NOT EXISTS(SELECT FROM compliance_reviews x WHERE @s.x AND x.task_id=t.task_id AND x.status='resolved')` +
      (['资料员', '运营'].includes(s.actor.role) ? ' AND t.reviewer_role=?' : ''),
    s.actor.role,
  )
  for (const t of tasks)
    add(
      t.reviewer_role === '资料员' ? 2 : t.reviewer_role === '运营' ? 3 : 5,
      'compliance',
      t.task_id,
      t.scenario === 'tax_9810' ? '9810 海外仓凭证待复核' : '合规事项待复核',
      '1 项核查',
      t.due_date,
      t.reviewer_role,
      '补齐凭证并复核',
      t.missing_items,
    )
  for (const g of groups)
    g.cards.sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
  await s.audit('dashboard.read', null)
  return { as_of, groups }
}
