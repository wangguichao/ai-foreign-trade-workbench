import { useEffect, useState } from 'react'
import type { Data } from '@ftw/contracts'
import { errorText } from './api'
import type { Workspace } from './use-workspace'
import { ComplianceDesk, EvidenceDesk } from './compliance-desk'
import { EntryForm, Field, Pick, day, money, refs, short, type Desk } from './finance-fields'
import { Icon } from './icons'
import { matches, SheetTools } from './sheet-tools'
import { EvidenceAttachments } from './evidence-attachments'

const tabs = ['资金核销与三层利润', '合规规则与任务', '脱敏证据包导出']
const types = { customer_receipt: '客户回款', claim_payout: '赔付到账', refund: '退款' }
const categories = {
  commission: '佣金',
  ad: '广告',
  freight: '运费',
  refund: '退款损失',
  inspection: '检验',
  other: '其他',
}
const states = { estimated: '预计', billed: '已出账', paid: '已实付' }
const banks = 'finance/bank-entries',
  accounts = 'finance/account-changes'
type Report = Data<'profitSummary'>
export function FinanceCenter({ w }: { w: Workspace }) {
  const finance = w.access.owner || w.role === '财务'
  const [tab, switchTo] = useState(!finance || w.focus?.section === 'compliance' ? 1 : 0)
  const [group, groupBy] = useState<Report['group_by']>('order')
  const [data, set] = useState<Omit<Desk, 'w' | 'refresh'>>()
  const [revision, update] = useState(0),
    [error, fail] = useState('')
  useEffect(() => {
    let active = true
    const api = w.api
    fail('')
    async function read() {
      const [rules, tasks, profit, entries, fees, changes, packages] = await Promise.all([
        api('compliance/rules', 'rules'),
        api('compliance/tasks', 'complianceTasks'),
        finance ? api('finance/profit-summary?group_by=' + group, 'profitSummary') : undefined,
        finance ? api(banks, 'bankEntries') : [],
        finance ? api('finance/fees', 'fees') : [],
        finance ? api(accounts, 'accountChanges') : [],
        finance && tab === 2 ? api('compliance/evidence-packages', 'evidencePackages') : [],
      ])
      if (active) set({ rules, tasks, profit, entries, fees, changes, packages })
    }
    void read().catch((err) => {
      if (active) fail(errorText(err))
    })
    return () => {
      active = false
    }
  }, [w.api, finance, group, revision, tab])
  const refresh = () => update((n) => n + 1)
  const desk = data && { ...data, w, refresh }
  useEffect(() => {
    if (!data || !w.focus) return
    document.getElementById('focus-' + w.focus.focus_id)?.scrollIntoView({ block: 'center' })
  }, [!!data, w.focus, tab])
  return (
    <div className="money stack">
      <div className="bar">
        <div className="segments money-tabs" aria-label="资金与合规视图">
          {tabs.map(
            (label, i) =>
              (finance || i === 1) && (
                <button
                  key={label}
                  disabled={w.busy}
                  aria-pressed={tab === i}
                  onClick={() => switchTo(i)}
                >
                  <Icon name={i === 0 ? 'wallet' : i === 1 ? 'audit' : 'sheet'} />
                  {label}
                </button>
              ),
          )}
        </div>
        <small>
          {w.space} · {w.settings.store_name}
        </small>
      </div>
      {error ? (
        <p role="alert">
          {error} <button onClick={refresh}>重试</button>
        </p>
      ) : !desk ? (
        <p>正在读取台账…</p>
      ) : tab === 1 ? (
        <ComplianceDesk desk={desk} />
      ) : tab === 2 ? (
        <EvidenceDesk desk={desk} />
      ) : (
        <>
          <Profit desk={desk} groupBy={groupBy} />
          <div className="money-columns">
            <div className="stack">
              <BankDesk desk={desk} />
              <Fees desk={desk} />
            </div>
            <AccountSafety desk={desk} />
          </div>
        </>
      )}
    </div>
  )
}
function Profit({ desk, groupBy }: { desk: Desk; groupBy: (key: Report['group_by']) => void }) {
  const report = desk.profit!
  const [key, choose] = useState(desk.w.focus?.focus_id ?? '')
  const active = report.items.find((item) => item.key === key) ?? report.items[0]
  const labels = { quoted_estimated: '报价预计', billed: '账单已出', actual_received: '实际到账' }
  return (
    <section className="panel stack ledger-head">
      <div className="bar">
        <h2>
          贡献利润 <small>人民币 CNY</small>
        </h2>
        <div className="row">
          <select
            aria-label="利润维度"
            disabled={desk.w.busy}
            value={report.group_by}
            onChange={(e) => {
              choose('')
              groupBy(e.target.value as Report['group_by'])
            }}
          >
            <option value="order">按订单</option>
            <option value="product">按商品</option>
            <option value="site">按站点</option>
          </select>
          {!!active && (
            <select
              aria-label="利润对象"
              value={active.key}
              onChange={(e) => choose(e.target.value)}
            >
              {report.items.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {active ? (
        <div className="ledger-layers">
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => {
            const layer = active[k]
            return (
              <div key={k}>
                <small>{labels[k]}</small>
                <strong>{money(layer.profit_cny)}</strong>
                <span>
                  收入 {money(layer.income_cny)} 成本 {money(layer.cost_cny)}
                </span>
                {!!layer.missing_items.length && <p>待补 · {layer.missing_items.join('、')}</p>}
              </div>
            )
          })}
        </div>
      ) : (
        <span>暂无订单。请先从已签认的报价生成生产订单。</span>
      )}
      <div className="bar">
        <small>
          仅获批的索赔不计入实收。已到账赔付 {active ? money(active.claim_received_cny) : '—'}{' '}
          元，按流水号核对一次。
        </small>
        {active && (
          <details>
            <summary>核算依据 · {active.order_ids.length} 单</summary>
            {report.orders
              .filter((o) => active.order_ids.includes(o.order_id))
              .map((o) => (
                <p key={o.order_id}>
                  {o.order_no} · 报价 {short(o.quote_version_id)} · CI{' '}
                  {o.ci_version_id ? short(o.ci_version_id) : '待出'} · 报价及 CI 折算{' '}
                  {o.fx_rate_cny_per_usd} CNY/USD · {o.fx_source} {o.fx_date}
                </p>
              ))}
          </details>
        )}
      </div>
    </section>
  )
}
function BankDesk({ desk }: { desk: Desk }) {
  const { w, entries } = desk
  const { orders } = refs(desk)
  const [id, select] = useState(w.focus?.focus_id)
  const [query, search] = useState(''),
    [state, filter] = useState('')
  const visible = entries.filter(
    (b) =>
      matches(query, b.bank_ref, b.payer_name) &&
      (!state ||
        (state === 'rate'
          ? b.fx_rate_to_cny === null
          : (b.unallocated === '0.00') === (state === 'done'))),
  )
  const e = visible.find((b) => b.entry_id === id) ?? visible[0]
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="wallet" />
          银行流水
        </h2>
        <small>{entries.filter((b) => b.unallocated !== '0.00').length} 笔未分配完</small>
      </div>
      <SheetTools w={w} path={banks} refresh={desk.refresh} />
      <div className="sheet-search">
        <input
          type="search"
          placeholder="流水号或付款方"
          aria-label="搜索银行流水"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="筛选流水状态" value={state} onChange={(e) => filter(e.target.value)}>
          <option value="">全部状态</option>
          <option value="pending">未分配完</option>
          <option value="done">已分配完</option>
          <option value="rate">待补汇率</option>
        </select>
      </div>
      {!visible.length && !!entries.length && <small>暂无匹配流水</small>}
      <details open={!entries.length}>
        <summary>＋ 录入脱敏流水</summary>
        <EntryForm
          desk={desk}
          submit="登记流水"
          save={async (v) => {
            const row = await w.api(banks, 'bankEntry', {
              ...v,
              fx_rate_to_cny: v.fx_rate_to_cny || null,
              fx_date: v.fx_date || null,
              fx_source: v.fx_source || null,
            })
            search('')
            filter('')
            select(row.entry_id)
          }}
        >
          <Field label="银行流水号" name="bank_ref" />
          <Field label="到账日期" name="entry_date" type="date" value={day()} />
          <Field label="付款方（脱敏）" name="payer_name" />
          <Pick label="类型" name="entry_type" options={types} value="customer_receipt" />
          <Pick
            label="流水币种"
            name="currency"
            options={{ USD: 'USD', CNY: 'CNY', EUR: 'EUR', GBP: 'GBP' }}
            value="USD"
          />
          <Field label="原币总额" name="gross_amount" />
          <Field label="银行手续费" name="bank_fee" value="0" />
          <Field label="人民币汇率" name="fx_rate_to_cny" hint="未知留空" optional />
          <Field label="汇率来源" name="fx_source" optional />
          <Field label="汇率日期" name="fx_date" optional type="date" />
          <Field label="回单凭证" name="evidence_ref" />
        </EntryForm>
      </details>
      {e && (
        <div className="stack" key={e.entry_id} id={'focus-' + e.entry_id}>
          <select
            aria-label="选择流水"
            value={e.entry_id}
            onChange={(ev) => select(ev.target.value)}
          >
            {visible.map((b) => (
              <option key={b.entry_id} value={b.entry_id}>
                {b.bank_ref} · {b.currency} {money(b.net_amount)} · {b.payer_name}
              </option>
            ))}
          </select>
          <div className="bank-track stack">
            <div className="bar">
              <b>
                {types[e.entry_type]} · {e.entry_date}
              </b>
              <small>
                {e.evidence_ref} · 手续费 {e.bank_fee} {e.currency}
              </small>
            </div>
            <progress
              aria-label="核销进度"
              max={Number(e.net_amount) || 1}
              value={Number(e.allocated_total)}
            />
            <div className="bar">
              <span>已分配 {money(e.allocated_total)}</span>
              <b>
                未分配 {money(e.unallocated)} {e.currency}
              </b>
            </div>
            {e.allocations.map((a) => (
              <div key={a.allocation_id} className="bar">
                <span>
                  {orders[a.order_id]} · {money(a.allocated_amount)} {e.currency}
                </span>
                <small>
                  汇差 {a.fx_diff_cny ?? '待补'} CNY · {a.note}
                </small>
              </div>
            ))}
          </div>
          <EvidenceAttachments w={w} type="bank_entry" id={e.entry_id} expanded />
          {e.fx_rate_to_cny ? (
            <small>
              人民币汇率 {e.fx_rate_to_cny} · {e.fx_source} {e.fx_date}
            </small>
          ) : (
            <EntryForm
              desk={desk}
              submit="补录汇率"
              save={(v) => w.api(banks + '/' + e.entry_id + '/rate', 'bankEntry', v)}
            >
              <Field name="rate" label="待补汇率" />
              <Field name="source" label="折算凭证" />
              <Field name="rate_date" label="折算日" type="date" />
            </EntryForm>
          )}
          {e.unallocated !== '0.00' &&
            (Object.keys(orders).length ? (
              <EntryForm
                desk={desk}
                submit="确认拆配"
                save={(v) =>
                  w.api(banks + '/' + e.entry_id + '/allocate', 'bankEntry', {
                    ...v,
                    currency: e.currency,
                    note: v.note || null,
                    fx_diff_cny: v.fx_diff_cny || null,
                  })
                }
              >
                <Pick
                  name="order_id"
                  label="核销订单"
                  options={Object.fromEntries(
                    Object.entries(orders).filter(
                      ([id]) => !e.allocations.some((a) => a.order_id === id),
                    ),
                  )}
                />
                <Field
                  name="allocated_amount"
                  label={'分配金额 · ' + e.currency}
                  value={e.unallocated}
                />
                <Field name="fx_diff_cny" label="汇差 CNY" optional hint="未知留空" />
                <Field name="note" label="备注" optional />
              </EntryForm>
            ) : (
              <p>暂无可核销订单</p>
            ))}
          {e.entry_type === 'claim_payout' && (
            <small>请按索赔到账流水号与折人民币金额整笔核对。</small>
          )}
        </div>
      )}
    </section>
  )
}
function Fees({ desk }: { desk: Desk }) {
  const { orders, batches } = refs(desk)
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>跨期费用与变动成本</h2>
        <small>人民币 CNY</small>
      </div>
      <details>
        <summary>＋ 登记费用或更新入账状态</summary>
        <p>每笔基础成本须单独登记。沿用同一凭证行号从预计推进至出账或实付，仅计最新状态。</p>
        <EntryForm
          desk={desk}
          submit="保存费用"
          save={(v) =>
            desk.w.api('finance/fees', 'fee', {
              ...v,
              category: v.category === 'base' ? 'other' : v.category,
              base_cost: v.category === 'base',
              already_deducted: !!v.already_deducted,
              batch_id: v.batch_id || null,
            })
          }
        >
          <Pick label="原订单" name="order_id" options={orders} />
          <Pick label="关联批次" name="batch_id" options={batches} optional />
          <Pick
            name="category"
            label="费用类别"
            options={{ base: '基础变动成本', ...categories }}
          />
          <Field label="人民币金额" name="amount_cny" />
          <Field label="费用归属期" name="accrual_period" type="month" />
          <Field label="入账期" name="posting_period" type="month" />
          <Field label="分摊依据" name="allocation_rule" />
          <Pick name="status" label="状态" options={states} />
          <Field label="凭证行号" name="evidence_ref" />
          <label className="row">
            <input type="checkbox" name="already_deducted" />
            已扣，不重复扣减
          </label>
        </EntryForm>
      </details>
      {desk.fees.map((f) => (
        <div className="bar ledger-row" key={f.fee_id}>
          <div>
            <b>
              {orders[f.order_id]} · {f.base_cost ? '基础变动成本' : categories[f.category]}
            </b>
            <p>
              {f.accrual_period} 归属 → {f.posting_period} 入账 · {f.allocation_rule} ·{' '}
              {f.evidence_ref}
            </p>
          </div>
          <div>
            {money(f.amount_cny)} 元{' '}
            <small>
              {states[f.status]}
              {f.already_deducted ? ' · 已扣' : ''}
            </small>
          </div>
        </div>
      ))}
    </section>
  )
}
function MaskedFields() {
  return (
    <>
      <Field name="party_name" label="主体简称" />
      <Field name="bank_name" label="开户行" />
      <Field
        name="proposed_account_masked"
        label="脱敏账号"
        hint="****8821"
        pattern="[*]{4}[0-9]{4}"
      />
    </>
  )
}
const verification = { callback: '回拨已存固定电话', video: '独立视频核验', in_person: '当面核验' }
function AccountSafety({ desk }: { desk: Desk }) {
  const { changes, w } = desk
  return (
    <section className="panel stack safe-bank">
      <h2>
        <Icon name="audit" />
        收款账户变更防诈骗
      </h2>
      <p className="safety">
        先从独立渠道核验，再由负责人审批。只登记脱敏尾号，审批不会改写收款资料。
      </p>
      <details>
        <summary>＋ 登记外部变更请求</summary>
        <EntryForm
          desk={desk}
          submit="登记待核验"
          save={(v) => w.api(accounts, 'accountChange', v)}
        >
          <MaskedFields />
          <Field name="source_ref" label="来信凭证" />
        </EntryForm>
      </details>
      {!changes.length && <p>暂无变更请求</p>}
      {changes.map((c) => {
        const path = accounts + '/' + c.change_id
        return (
          <div className="ledger-row stack" key={c.change_id} id={'focus-' + c.change_id}>
            <div className="bar">
              <strong>
                {c.party_name ?? '外部消息'} {c.proposed_account_masked}
              </strong>
              <span className="badge">
                {
                  {
                    pending_independent_verification: '待独立核验',
                    verified: '待负责人审批',
                    approved: '已批准',
                    rejected: '已驳回',
                  }[c.status]
                }
              </span>
            </div>
            <small>
              {c.bank_name} {c.source_ref}
            </small>
            <EvidenceAttachments w={w} type="account_change" id={c.change_id} />
            {c.status === 'pending_independent_verification' && (
              <EntryForm
                desk={desk}
                submit="记录独立核验"
                save={(v) => w.api(path + '/verify', 'accountChange', v)}
              >
                {!c.proposed_account_masked && <MaskedFields />}
                <Pick name="independent_channel" label="独立核验渠道" options={verification} />
                <Field name="verification_evidence_ref" label="独立凭证编号" />
              </EntryForm>
            )}
            {c.independent_channel && (
              <p>
                {verification[c.independent_channel]} · {c.verification_evidence_ref} · 核验人{' '}
                {c.verifier_name ?? c.verified_by} · {new Date(c.verified_at!).toLocaleString()}
              </p>
            )}
            {w.access.owner && !c.decided_at && (
              <EntryForm
                desk={desk}
                submit="提交审批决定"
                save={(v) => w.api(path + '/decide', 'accountChange', v)}
              >
                <Pick
                  label="负责人决定"
                  name="decision"
                  options={
                    c.status === 'verified'
                      ? { approved: '批准生效', rejected: '驳回' }
                      : { rejected: '驳回' }
                  }
                />
                <Field name="decision_note" label="审批意见" />
              </EntryForm>
            )}
            {c.decided_at && (
              <small>
                审批人 {c.decider_name ?? c.decided_by} · {new Date(c.decided_at).toLocaleString()}{' '}
                · {c.decision_note}
              </small>
            )}
          </div>
        )
      })}
    </section>
  )
}
