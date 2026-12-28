import type { Data } from '@ftw/contracts'
import type { Workspace } from './use-workspace'
import { Icon } from './icons'
import { today } from './inquiry-data'
import { EvidenceAttachments } from './evidence-attachments'
import { Field, submit, digits, yuan } from './fulfillment-fields'

type Props = { w: Workspace; b: Data<'batch'>; refresh: () => void }
type Claim = Data<'claim'>
const steps = ['requested', 'approved', 'received'] as const
const labels = { requested: '申请', approved: '获批', received: '实际到账' }

function deadlineText(deadline: string, zone: string) {
  const days = Math.round((Date.parse(deadline) - Date.parse(today(zone))) / 86400000)
  return days < 0 ? '已过期 ' + -days + ' 天' : days === 0 ? '今日截止' : '剩 ' + days + ' 天'
}

export function ClaimDesk({
  w,
  b,
  refresh,
  stock,
  complete,
  claim: c,
}: Props & { stock: Data<'stock'>; complete: boolean; claim?: Claim }) {
  const step = steps.find((s) => !c?.events.some((e) => e.status === s))
  return (
    <section className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="wallet" />
          索赔核销
        </h2>
        <span className={'badge ' + (step ? 'warn' : 'ok')}>
          {c
            ? step
              ? step === 'received'
                ? '获批待到账'
                : '待登记' + labels[step]
              : '已核销'
            : stock.gap === '0'
              ? '数量相符'
              : '待核对'}
        </span>
      </div>
      <small>
        发货 {digits(b.sent_qty)} 件 / 首批上架{' '}
        {stock.listed_qty === null ? '待补' : digits(stock.listed_qty) + ' 件'} / 采购{' '}
        {yuan(b.unit_cost_cny)} / 件
      </small>
      {stock.gap === null ? (
        <p className="note">等待完整发货箱单与上架回执，暂不估算差异。</p>
      ) : (
        <div className="f-breakdown">
          <div>
            <small>首报差异</small>
            <b>
              {digits(stock.gap)} 件 · {yuan(stock.exposure)}
            </b>
          </div>
          <div>
            <small>待检 · 另列跟踪</small>
            <b>{c ? digits(c.inspection_qty) + ' 件 · ' + yuan(c.heldCost) : '待定位'}</b>
          </div>
          <div>
            <small>确认短少</small>
            <b>{c ? digits(c.confirmed_missing_qty) + ' 件 · ' + yuan(c.missingCost) : '待核实'}</b>
          </div>
        </div>
      )}
      {!c && stock.gap !== null && stock.gap !== '0' && (
        <>
          <p className="note warn">
            {digits(stock.gap)} 件待核对，涉及采购成本 {yuan(stock.exposure)}
            。先排查拆单、计量单位与上架延迟，差异不代表丢货或可追回金额。
          </p>
          {!complete ? (
            <small>请物流补齐四个节点的原始回执。</small>
          ) : (
            <form
              className="stack"
              onSubmit={submit(w, async (data) => {
                await w.api('claims', 'claim', {
                  ...data,
                  batch_id: b.batch_id,
                  inspection_qty: Number(data.inspection_qty),
                  inspection_reason: data.inspection_reason || null,
                  confirmed_missing_qty: Number(data.confirmed_missing_qty),
                })
                refresh()
                w.tell('已确认短少，待检件独立跟踪')
              })}
            >
              <div className="f-fields">
                <Field
                  label="待检合计（件）"
                  type="number"
                  name="inspection_qty"
                  min={0}
                  max={Number(stock.gap)}
                />
                <Field
                  label="确认短少（件）"
                  type="number"
                  name="confirmed_missing_qty"
                  max={Number(stock.gap)}
                />
                <Field label="待检原因" name="inspection_reason" hint="有待检件时必填" optional />
                <Field label="合同举证截止日" type="date" name="evidence_deadline" />
              </div>
              <Field label="定位依据" name="evidence_ref" hint="箱号、重量、交接照与清点记录" />
              <small>
                请填写本次差异中全部待检件数，系统只补记尚未转入的数量。确认后锁定交接回执。
              </small>
              <button className="primary" disabled={w.busy}>
                确认短少与待检
              </button>
            </form>
          )}
        </>
      )}
      {c && (
        <>
          <div>
            <div className="bar">
              <b>举证截止 {c.evidence_deadline}</b>
              <span className={'badge ' + (c.requested ? 'ok' : 'warn')}>
                {c.requested
                  ? '已在期限内申请'
                  : deadlineText(c.evidence_deadline, w.settings.default_timezone)}
              </span>
            </div>
            <small>
              {c.evidence_ref}
              {c.inspection_reason ? ' · ' + c.inspection_reason : ''}
            </small>
          </div>
          <EvidenceAttachments w={w} type="claim_evidence" id={c.claim_id} />
          <div className="f-payout">
            {steps.map((s, i) => {
              const event = c.events.find((e) => e.status === s)
              return (
                <div key={s} className={event ? 'f-booked' : ''}>
                  <small>
                    0{i + 1} {labels[s]}
                  </small>
                  <strong>{event ? yuan(event.amount_cny) : '待登记'}</strong>
                  {event && (
                    <small>
                      {event.event_date}
                      <br />
                      {event.evidence_ref}
                      {event.settlement_ref && (
                        <>
                          <br />
                          流水 {event.settlement_ref}
                        </>
                      )}
                    </small>
                  )}
                </div>
              )
            })}
          </div>
          <div className="f-net bar">
            <div>
              <b>采购成本净差</b>
              <small>
                {c.net === null
                  ? '获批不计实收，到账后核销'
                  : yuan(c.missingCost) + ' − ' + yuan(c.received) + '，不含待检成本'}
              </small>
            </div>
            <strong>{c.net === null ? '待到账' : yuan(c.net)}</strong>
          </div>
          {step && (
            <form
              key={step}
              className="stack"
              onSubmit={submit(w, async (data) => {
                await w.api('claims/' + c.claim_id + '/events', 'claim', { ...data, status: step })
                refresh()
                w.tell(labels[step] + '凭证已登记')
              })}
            >
              <div className="f-fields">
                <Field label={labels[step] + '日期'} name="event_date" type="date" />
                <Field
                  label={labels[step] + '金额（元）'}
                  name="amount_cny"
                  type="money"
                  hint={step === 'requested' ? '短少成本 ' + yuan(c.missingCost) : '以凭证为准'}
                />
                <Field label={labels[step] + '凭证'} name="evidence_ref" />
                {step === 'received' && <Field label="赔付银行流水号" name="settlement_ref" />}
              </div>
              <button disabled={w.busy} className="primary">
                登记{labels[step]}
              </button>
            </form>
          )}
        </>
      )}
    </section>
  )
}

export function History({
  w,
  b,
  refresh,
  history,
  claimed,
}: Props & { history: Data<'retrospective'>; claimed: boolean }) {
  const group = history.groups.find(
    (g) =>
      g.warehouse_name === b.warehouse_name &&
      g.packaging_spec === b.packaging_spec &&
      g.carrier_name === b.carrier_name,
  )
  return (
    <section className="panel stack f-review">
      <h2>
        <Icon name="records" />
        历史短少复盘
      </h2>
      <p>
        {b.warehouse_name} · {b.packaging_spec} · {b.carrier_name}
      </p>
      {group ? (
        <div className="f-paper stack">
          <div className="bar">
            <span>已确认损失 · {group.batch_count} 批</span>
            <b>{digits(group.confirmed_missing_qty)} 件</b>
          </div>
          <div className="bar">
            <span>确认短少采购成本</span>
            <b>{yuan(group.confirmed_cost_cny)}</b>
          </div>
          <div className="bar">
            <span>已登记实际到账</span>
            <b>{yuan(group.received_cny)}</b>
          </div>
          <div className="bar f-line">
            <span>历史净差</span>
            <strong>
              {group.net_cny === null ? group.pending_count + ' 批待到账' : yuan(group.net_cny)}
            </strong>
          </div>
        </div>
      ) : (
        <p className="note">本组暂无已确认短少，首报差异不计入损失。</p>
      )}
      {history.decisions
        .filter((d) => d.batch_id === b.batch_id)
        .map((d) => (
          <div key={d.decision_id} className="f-step">
            <small>整改负责人 · {d.owner}</small>
            <b>{d.decision}</b>
            <p>下批观察 · {d.next_observation}</p>
          </div>
        ))}
      {claimed && (
        <details>
          <summary>＋ 登记本批整改决定</summary>
          <form
            className="stack"
            onSubmit={submit(w, async (data, form) => {
              await w.api('fulfillment/retrospective', 'decision', {
                ...data,
                batch_id: b.batch_id,
              })
              form.reset()
              form.closest('details')?.removeAttribute('open')
              refresh()
              w.tell('整改决定已保存')
            })}
          >
            <Field label="整改决定" name="decision" />
            <Field label="整改负责人" name="owner" />
            <Field label="下批观察项" name="next_observation" />
            <button className="primary" disabled={w.busy}>
              保存整改决定
            </button>
          </form>
        </details>
      )}
      {history.groups.length > 1 && (
        <details>
          <summary>比较所有仓库与包装组合</summary>
          {history.groups.map((g, i) => (
            <p key={i}>
              {g.warehouse_name} · {g.packaging_spec} · {g.carrier_name}
              <br />
              {g.confirmed_missing_qty} 件确认短少 · 成本 {yuan(g.confirmed_cost_cny)}
            </p>
          ))}
        </details>
      )}
    </section>
  )
}
