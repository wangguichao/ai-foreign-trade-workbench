import { useState } from 'react'
import { ComplianceScenario, type Data, type ReviewFacts } from '@ftw/contracts'
import { EvidenceAttachments } from './evidence-attachments'
import { Icon } from './icons'
import { EntryForm, Field, Pick, refs, short, day, type Fields, type Desk } from './finance-fields'

type Rule = Data<'rule'>
type Task = Data<'complianceTask'>
type Scenario = Task['scenario']
const scenarios: Record<Scenario, string> = {
  tax_9810: '9810 海外仓预退税',
  eu_gpsr_19: '欧盟 GPSR 第 19 条',
  eu_low_value_tariff: '欧盟低值小包关税',
  ip_media_rights: '商标与素材授权',
  chargeback_dispute: '拒付争议',
}
const labels = {
  open: '待核查',
  resolved: '已归档',
  under_review: '复核中',
  blocked_unknown_classification: '暂停计税',
}
const fields: Record<Scenario, Partial<Record<keyof ReviewFacts, string>>> = {
  tax_9810: {
    declaration_line: '报关单项',
    sold: '净售件数',
    unsold: '未售件数',
    returned: '退件数量',
    sales_evidence: '销售凭证',
  },
  eu_gpsr_19: {
    manufacturer: '制造商',
    eu_responsible: '欧盟责任人或不适用依据',
    product_identifier: '商品识别',
    market_language: '目标市场语言',
    safety_warning: '安全警示',
    page_snapshot: '当时页面快照摘要',
  },
  eu_low_value_tariff: {
    declaration_method: '申报方式',
    hs_code: 'HS 分类',
    rate_source: '税率依据',
    unit_tax_eur: '单位税额 EUR',
    single: '单卖计税单位数',
    bundle: '套装计税单位数',
    warehouse: '仓发计税单位数',
  },
  ip_media_rights: {
    media_version_id: '素材版本 ID',
    brand_license: '商标授权书',
    brand_region: '授权国家或区域',
    brand_channel: '授权渠道',
    brand_valid_to: '授权截至',
  },
  chargeback_dispute: { dispute_reason: '拒付原因', return_terms: '当时退货条款凭证' },
}
const counts = ['sold', 'unsold', 'returned', 'single', 'bundle', 'warehouse']
const parse = (v: Fields) =>
  Object.fromEntries(
    Object.entries(v)
      .filter(([, value]) => value.trim())
      .map(([key, value]) => [
        key,
        counts.includes(key)
          ? Number(value)
          : key === 'additional_evidence'
            ? value.split('、').map((s) => s.trim())
            : value,
      ]),
  )
function Facts({ scenario, task, rule }: { scenario: Scenario; task?: Task; rule?: Rule }) {
  return (
    <>
      {Object.entries(fields[scenario]).map(([key, title]) => (
        <Field
          key={key}
          label={title}
          name={key}
          type={key === 'brand_valid_to' ? 'date' : counts.includes(key) ? 'number' : 'text'}
          optional
          value={String(task?.facts[key as keyof ReviewFacts] ?? '')}
        />
      ))}
      {rule && rule.version_no > 1 && (
        <Field
          label="已逐项核实的清单（用顿号分隔）"
          name="additional_evidence"
          optional
          hint={rule.checklist.join('、')}
        />
      )}
    </>
  )
}
function Conditions({ rule }: { rule?: Rule }) {
  const value = (v?: string) => (v === '*' ? '' : v)
  return (
    <>
      <Field label="目的国家或地区" name="country" value={value(rule?.country)} hint="如 DE" />
      <Field label="交易类别" name="category" value={value(rule?.category)} />
      <Field label="业务渠道" name="channel" value={value(rule?.channel)} />
      <Field label="交易日期" name="transaction_date" type="date" value={day()} />
      <Field label="凭证来源" name="source_ref" />
      <Field label="原件位置" name="original_location" />
      <Field label="复核期限" name="due_date" type="date" />
    </>
  )
}
function NewRule({ desk, rule }: { desk: Desk; rule: Rule }) {
  return (
    <details>
      <summary>追加规则版本</summary>
      <EntryForm
        desk={desk}
        submit="保存新版本"
        save={(v) =>
          desk.w.api('compliance/rules', 'rule', {
            ...v,
            scenario: rule.scenario,
            effective_to: v.effective_to || null,
            checklist: v.checklist.split('、'),
          })
        }
      >
        <Field name="country" label="国家或地区（* 通用）" value={rule.country} />
        <Field name="category" label="类别" value={rule.category} />
        <Field name="channel" label="渠道" value={rule.channel} />
        <Field name="effective_from" label="生效日" type="date" value={day()} />
        <Field name="effective_to" label="失效日" type="date" optional />
        <Field name="source_version" label="来源与版本" />
        <Pick
          name="reviewer_role"
          label="复核岗位"
          options={
            rule.scenario === 'tax_9810'
              ? { 财务: '财务' }
              : ['chargeback_dispute', 'eu_low_value_tariff'].includes(rule.scenario)
                ? { 财务: '财务', 负责人: '负责人' }
                : { 资料员: '资料员', 运营: '运营', 负责人: '负责人', 财务: '财务' }
          }
          value={rule.reviewer_role}
        />
        <Field name="checklist" label="核对清单（用顿号分隔）" value={rule.checklist.join('、')} />
      </EntryForm>
    </details>
  )
}
function NewTask({ desk, rule }: { desk: Desk; rule: Rule }) {
  const { orders, batches } = refs(desk)
  const [result, set] = useState<Data<'tariff'>>()
  const scenario = rule.scenario
  if (scenario === 'eu_low_value_tariff')
    return (
      <div className="stack">
        <h3>欧盟小包试算 · EUR</h3>
        <p>
          填写本次适用的单位税额与三种路线的计税单位数。分类未知请留空，系统暂停确定税额并转人工。
        </p>
        <EntryForm
          desk={desk}
          submit="试算并生成核查任务"
          save={async (v) =>
            set(await desk.w.api('compliance/eu-tariff-estimate', 'tariff', parse(v)))
          }
        >
          <Conditions rule={rule} />
          <Field name="declaration_method" label="申报方式" />
          <Field name="hs_code" label="HS 分类" optional />
          <Field name="unit_tax_eur" label="单位税额 EUR" optional />
          <Field name="rate_source" label="税率依据" optional />
          <Field name="single" label="单卖计税单位数" type="number" optional />
          <Field name="bundle" label="套装计税单位数" type="number" optional />
          <Field name="warehouse" label="仓发计税单位数" type="number" optional />
        </EntryForm>
        {result && (
          <div className="safety" role="status">
            <b>{result.notice}</b>
            <p>
              单卖 {result.single ?? '待核'} · 套装 {result.bundle ?? '待核'} · 仓发{' '}
              {result.warehouse ?? '待核'} EUR
            </p>
          </div>
        )}
      </div>
    )
  return (
    <details>
      <summary>＋ 新建核查任务</summary>
      <p>空缺会生成补证清单。按交易日与条件匹配最新适用版本。</p>
      <EntryForm
        desk={desk}
        submit="生成核查任务"
        save={async (v) => {
          const {
            country,
            channel,
            category,
            transaction_date,
            due_date,
            source_ref,
            original_location,
            order_id,
            batch_id,
            ...facts
          } = v
          await desk.w.api('compliance/tasks', 'complianceTask', {
            country,
            channel,
            category,
            transaction_date,
            due_date,
            source_ref,
            original_location,
            order_id: order_id || null,
            batch_id: batch_id || null,
            scenario,
            facts: parse(facts),
          })
        }}
      >
        <Conditions rule={rule} />
        {desk.profit && (
          <>
            <Pick name="order_id" label="关联订单" options={orders} optional />
            <Pick name="batch_id" label="发运批次" options={batches} optional />
          </>
        )}
        <Facts scenario={scenario} />
      </EntryForm>
    </details>
  )
}
function TaskRow({ desk, task }: { desk: Desk; task: Task }) {
  const rule = desk.rules.find((r) => r.rule_id === task.rule_id)
  const canWork = desk.w.access.owner || desk.w.role === task.reviewer_role
  const { orders, batches } = refs(desk)
  return (
    <article className="ledger-row stack" id={'focus-' + task.task_id}>
      <div className="bar">
        <strong>
          {scenarios[task.scenario]} · V{task.version_no}
        </strong>
        <span className="badge">{labels[task.status]}</span>
      </div>
      <small>
        {task.reviewer_role} · {task.due_date} 前 {task.source_ref} / {task.original_location}
      </small>
      <div>
        {task.transaction_date} · {task.country} / {task.category} / {task.channel}{' '}
        {orders[task.order_id ?? '']} {batches[task.batch_id ?? '']}
      </div>
      {!!task.missing_items.length && (
        <p className="safety">待补 · {task.missing_items.join('、')}</p>
      )}
      {task.reviewed_by && (
        <small>
          {task.reviewer_name ?? task.reviewed_by} · {new Date(task.reviewed_at!).toLocaleString()}{' '}
          · {task.review_ref}
        </small>
      )}
      <EvidenceAttachments w={desk.w} type="compliance_task" id={task.task_id} />
      <details open={desk.w.focus?.source_id === task.task_id}>
        <summary>
          {canWork && task.status !== 'resolved' ? '核对与补证' : '查看归档依据'} ·{' '}
          {short(task.task_id)}
        </summary>
        <p>
          {rule?.source_version} · {rule?.checklist.join('、')}
        </p>
        {canWork && task.status !== 'resolved' ? (
          <EntryForm
            desk={desk}
            submit="保存复核记录"
            save={(v) => {
              const { status, evidence_ref, order_id, batch_id, ...facts } = v
              return desk.w.api('compliance/tasks/' + task.task_id + '/resolve', 'complianceTask', {
                status,
                evidence_ref,
                order_id: order_id || undefined,
                batch_id: batch_id || undefined,
                facts: parse(facts),
              })
            }}
          >
            <Facts scenario={task.scenario} task={task} rule={rule} />
            {desk.profit && !task.order_id && task.scenario === 'chargeback_dispute' && (
              <Pick label="补录订单" name="order_id" options={orders} optional />
            )}
            {desk.profit && !task.batch_id && task.scenario === 'tax_9810' && (
              <Pick label="补录出库批次" name="batch_id" options={batches} optional />
            )}
            <Field name="evidence_ref" label="复核凭证" />
            <Pick
              name="status"
              label="处理结果"
              options={
                task.status === 'under_review'
                  ? { resolved: '完成归档' }
                  : { under_review: '进入复核', resolved: '完成归档' }
              }
            />
          </EntryForm>
        ) : (
          Object.entries(task.facts).map(([k, v]) => (
            <p key={k}>
              {fields[task.scenario][k as keyof ReviewFacts] ?? '核对清单'} · {String(v)}
            </p>
          ))
        )}
      </details>
    </article>
  )
}
export function ComplianceDesk({ desk }: { desk: Desk }) {
  const { w, rules, tasks } = desk
  const focus = tasks.find((t) => t.task_id === w.focus?.focus_id)
  const [scenario, choose] = useState<Scenario>(
    focus?.scenario ?? rules.find((r) => r.reviewer_role === w.role)?.scenario ?? 'tax_9810',
  )
  const versions = rules.filter((r) => r.scenario === scenario)
  const rule = versions[0]
  const [all, show] = useState(!focus)
  const rows = tasks
    .filter((t) => all || t.scenario === scenario)
    .sort((a, b) => Number(a.status === 'resolved') - Number(b.status === 'resolved'))
  return (
    <>
      <div className="scenario-tabs">
        {ComplianceScenario.options.map((code) => (
          <button
            key={code}
            aria-pressed={scenario === code}
            onClick={() => {
              choose(code)
              show(false)
            }}
            disabled={w.busy}
          >
            {scenarios[code]}
            <small>
              {tasks.filter((t) => t.scenario === code && t.status !== 'resolved').length} 项待核
            </small>
          </button>
        ))}
      </div>
      <div className="money-columns">
        <section className="panel stack" key={scenario}>
          <div className="bar">
            <h2>
              <Icon name="audit" />
              {scenarios[scenario]}
            </h2>
            <small>规则历史 · {versions.length} 版</small>
          </div>
          {versions.map((r) => (
            <div className="ledger-row stack" key={r.rule_id}>
              <div className="bar">
                <b>
                  V{r.version_no} · {r.reviewer_role} 复核
                </b>
                <small>
                  {r.effective_from} 至 {r.effective_to ?? '长期'}
                </small>
              </div>
              <p>
                {r.country} / {r.category} / {r.channel} · {r.source_version}
              </p>
              <div className="row">
                {r.checklist.map((v, i) => (
                  <span key={i} className="badge">
                    {v}
                  </span>
                ))}
              </div>
            </div>
          ))}
          {rule && (w.access.owner || w.role === '管理员') && <NewRule desk={desk} rule={rule} />}
          {rule && (w.access.owner || versions.some((r) => r.reviewer_role === w.role)) && (
            <NewTask desk={desk} rule={rule} />
          )}
        </section>
        <section className="panel stack">
          <div className="bar">
            <h2>核查任务 · {rows.length}</h2>
            <button className="link" onClick={() => show(!all)}>
              {all ? '只看本场景' : '全部场景'}
            </button>
          </div>
          {!rows.length && <p>当前范围暂无任务</p>}
          {rows.map((t) => (
            <TaskRow key={t.task_id} desk={desk} task={t} />
          ))}
        </section>
      </div>
    </>
  )
}

function download(p: Data<'evidencePackage'>, html: boolean) {
  const { manifest, package_hash, redaction_summary, package_id } = p
  const json = JSON.stringify({ manifest, package_hash, redaction_summary, package_id }, null, 2)
  const escape = (text: string) =>
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const rows = manifest.timeline.map(
    (e) =>
      `<tr><td>${escape(e.at)}</td><td>${escape(e.kind)}<br>${escape(e.object_id)}</td><td>${escape(e.actor_alias)}</td><td>${escape(e.digest)}</td></tr>`,
  )
  const content = html
    ? `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>脱敏证据报告</title><style>body{font:15px system-ui;color:#13544b;max-width:1000px;margin:auto;padding:20px;overflow-wrap:anywhere}
    table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:13px}th,td{text-align:left;padding:8px 4px;border-bottom:1px solid #ccdcd7}
    tr{break-inside:avoid}th{background:#e8f6f0}pre{white-space:pre-wrap}</style><h1>${scenarios[manifest.scenario]} · 脱敏证据报告</h1>
    <p>规则 V${manifest.version_no} · ${labels[manifest.status]} · 缺项 ${manifest.missing_count} · ${rows.length} 条记录</p>
    <p>${escape(redaction_summary)}</p><p>清单 SHA-256 ${escape(package_hash)}</p>
    <table><thead><tr><th>时间（UTC）</th><th>凭证与对象</th><th>经办代号</th><th>摘要</th></tr></thead><tbody>${rows.join('')}</tbody></table>
    <details><summary>查看完整 JSON 清单</summary><pre>${escape(json)}</pre></details></html>`
    : json
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([content], { type: html ? 'text/html' : 'application/json' }),
  )
  link.download = 'evidence-' + package_id + (html ? '.html' : '.json')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
export function EvidenceDesk({ desk }: { desk: Desk }) {
  const [selected, select] = useState('')
  const { orders, batches } = refs(desk)
  const [id, choose] = useState('')
  const task = desk.tasks.find((t) => t.task_id === selected) ?? desk.tasks[0]
  const active = desk.packages.find((p) => p.package_id === id) ?? desk.packages[0]
  function exportReport(html: boolean) {
    if (active)
      void desk.w.run(async () => {
        const [fresh] = await desk.w.api(
          'compliance/evidence-packages?package_id=' + active.package_id,
          'evidencePackages',
        )
        download(fresh, html)
      })
  }
  return (
    <div className="money-columns evidence">
      <section className="panel stack">
        <h2>
          <Icon name="sheet" />
          生成脱敏清单
        </h2>
        <p>根据核查任务的原始关联取证。尚缺材料的清单会保留待核状态。</p>
        {task ? (
          <>
            <label>
              场景及原件
              <select value={task.task_id} onChange={(e) => select(e.target.value)}>
                {desk.tasks.map((t) => (
                  <option key={t.task_id} value={t.task_id}>
                    {scenarios[t.scenario]} · {t.source_ref} · {short(t.task_id)}
                  </option>
                ))}
              </select>
            </label>
            <p>
              订单 {orders[task.order_id ?? ''] ?? '未关联'} 批次{' '}
              {batches[task.batch_id ?? ''] ?? '未指定'} · {labels[task.status]}
            </p>
            <button
              disabled={desk.w.busy}
              className="primary"
              onClick={() =>
                desk.w.run(async () => {
                  const p = await desk.w.api('compliance/evidence-packages', 'evidencePackage', {
                    task_id: task.task_id,
                  })
                  choose(p.package_id)
                  desk.refresh()
                })
              }
            >
              生成脱敏证据包
            </button>
          </>
        ) : (
          <p>请先建立合规核查任务</p>
        )}
        <h3>历史证据包</h3>
        {desk.packages.map((p) => (
          <button
            key={p.package_id}
            aria-pressed={active === p}
            onClick={() => choose(p.package_id)}
          >
            {scenarios[p.manifest.scenario]} · {short(p.package_id)} · {p.manifest.timeline.length}{' '}
            项
          </button>
        ))}
      </section>
      <section className="panel stack">
        <h2>凭证时间轴</h2>
        {active ? (
          <>
            <div className="bar">
              <strong>
                {scenarios[active.manifest.scenario]} · V{active.manifest.version_no}
              </strong>
              <span className="badge">
                {labels[active.manifest.status]} · 缺项 {active.manifest.missing_count}
              </span>
            </div>
            <p>{active.redaction_summary}</p>
            <div className="bank-track">
              SHA-256 <code>{active.package_hash}</code>
            </div>
            <div className="row">
              <button disabled={desk.w.busy} onClick={() => exportReport(false)}>
                导出 JSON
              </button>
              <button disabled={desk.w.busy} onClick={() => exportReport(true)}>
                导出 HTML
              </button>
            </div>
            <ol className="evidence-trail">
              {active.manifest.timeline.map((e, i) => (
                <li key={i}>
                  <b>
                    {e.kind} · {short(e.object_id)}
                  </b>
                  <p>
                    {new Date(e.at).toLocaleString()} · 经办 {e.actor_alias} · 摘要{' '}
                    {e.digest.slice(0, 12)}
                  </p>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p>选择核查任务生成证据包后，可在这里预览。</p>
        )}
      </section>
    </div>
  )
}
