import { useEffect, useState } from 'react'
import { QuotaPolicy, type Data } from '@ftw/contracts'
import { errorText } from './api'
import type { Workspace } from './use-workspace'

type Summary = Data<'aiUsage'>
const kinds = ['text', 'image'] as const
const prices = ['text_unit_cost_cny', 'image_unit_cost_cny'] as const
const limits = {
  daily_text_limit: '每日文本上限（次）',
  monthly_text_limit: '每月文本上限（次）',
  daily_image_limit: '每日生图上限（张）',
  monthly_image_limit: '每月生图上限（张）',
} as const
const money = (v: string | null) =>
  v === null ? '未估算' : '¥ ' + v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
const modeLabel = { mock: '离线模拟', live: '真实调用' }
function MeterCard({ kind, data }: { kind: (typeof kinds)[number]; data: Summary }) {
  const mode = data[`${kind}_mode`]
  return (
    <section className="usage-card">
      <div className="bar">
        <h3>{kind === 'text' ? '文本生成 · 次' : '棚拍出图 · 张'}</h3>
        <span>{modeLabel[mode]}</span>
      </div>
      {(['daily', 'monthly'] as const).map((period) => {
        const used = data[`${period}_${kind}`]
        const held = data[`${period}_${kind}_held`]
        const occupied = used + held
        const limit = data.policy[`${period}_${kind}_limit`]
        const label = period === 'daily' ? '今日' : '本月'
        return (
          <div key={period}>
            <div className="bar">
              <span>
                {label} <b>{used.toLocaleString('zh-CN')}</b> {limit !== null ? ' / ' + limit : ''}
                {held > 0 && ' · 预占 ' + held}
              </span>
              <span>
                {limit === null
                  ? '不限'
                  : occupied >= limit
                    ? '已达上限'
                    : '剩余 ' + (limit - occupied)}
              </span>
            </div>
            {limit !== null && (
              <progress
                aria-label={label + (kind === 'text' ? '文本次数' : '生图张数')}
                max={limit}
                value={Math.min(occupied, limit)}
              />
            )}
          </div>
        )
      })}
    </section>
  )
}

export function AiQuotaPanel({ workspace, manage }: { workspace: Workspace; manage: boolean }) {
  const { api, run, busy, caution, settings } = workspace
  const [data, set] = useState<Summary>()
  const [error, warn] = useState('')
  useEffect(() => {
    let active = true
    void api('ai/usage', 'aiUsage')
      .then((r) => {
        if (active) {
          set(r)
          warn('')
        }
      })
      .catch((err) => {
        if (active) warn(errorText(err))
      })
    return () => {
      active = false
    }
  }, [api, settings.default_timezone])
  if (error)
    return (
      <p className="note bad" role="alert">
        {error}
      </p>
    )
  if (!data) return <p role="status">正在读取 AI 用量…</p>
  const { policy } = data
  const noPrice = prices.every((key) => policy[key] === null)
  function save(form: HTMLFormElement) {
    const fields = new FormData(form)
    const parsed = QuotaPolicy.safeParse({
      ...Object.fromEntries(
        Object.keys(limits).map((k) => [k, fields.get(k) ? Number(fields.get(k)) : null]),
      ),
      ...Object.fromEntries(prices.map((k) => [k, fields.get(k) || null])),
      enforce_in_mock: fields.has('enforce_in_mock'),
    })
    if (!parsed.success)
      return caution('限额请填写正整数，单价请填写非负金额，最多 9 位整数、6 位小数。')
    void run(async () => set(await api('ai/quota', 'aiUsage', parsed.data)), 'AI 限额已保存。')
  }
  return (
    <section className="panel stack ai-quota">
      <div className="bar">
        <h2>AI 用量与费用</h2>
        <small>按店铺时区 {data.timezone} 统计 · 批发与零售共享额度</small>
      </div>
      <div className="usage-grid">
        {kinds.map((kind) => (
          <MeterCard key={kind} kind={kind} data={data} />
        ))}
        <section className="usage-card cost-card">
          <h3>本月累计</h3>
          <div>
            <span>已报告 Token</span>
            <strong>{data.total_tokens?.toLocaleString('zh-CN') ?? '暂无数据'}</strong>
          </div>
          <div>
            <span>估算费用（元）</span>
            {data.estimated_cost_cny !== null ? (
              <strong>{money(data.estimated_cost_cny)}</strong>
            ) : (
              <p>{noPrice ? '未配置估算单价 · 不估算金额' : '用量或单价不完整 · 暂不合计'}</p>
            )}
          </div>
        </section>
      </div>
      <small>
        文本含文案、商品提取和询盘分析，每个渠道分别计次。真实与模拟用量分开统计。
        {policy.enforce_in_mock ? '模拟限额已启用。' : '模拟模式仅统计，不拦截。'}
      </small>
      {data.monthly_text_held + data.monthly_image_held > 0 && (
        <p className="note">
          本月有 {data.monthly_text_held + data.monthly_image_held}{' '}
          次调用正在执行或结果待核实，剩余额度已扣除预占量。
        </p>
      )}
      <h3>{manage ? '本月成员用量' : '我的本月用量'}</h3>
      {data.members.length ? (
        <table className="usage-table">
          <thead>
            <tr>
              <th>成员</th>
              <th>岗位</th>
              <th>文本（次）</th>
              <th>生图（张）</th>
              <th>估算费用（元）</th>
            </tr>
          </thead>
          <tbody>
            {data.members.map((row) => (
              <tr key={row.user_id}>
                <th scope="row">{row.display_name}</th>
                <td>{row.role}</td>
                <td>
                  <span>文本</span>
                  {row.monthly_text} 次
                </td>
                <td>
                  <span>生图</span>
                  {row.monthly_image} 张
                </td>
                <td>
                  <span>费用</span>
                  {money(row.estimated_cost_cny)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <small>本月还没有调用记录。</small>
      )}
      {manage && (
        <form
          className="stack divider"
          key={JSON.stringify(policy)}
          onSubmit={(e) => {
            e.preventDefault()
            save(e.currentTarget)
          }}
        >
          <div className="bar">
            <h3>限额熔断设置</h3>
            <small>上限留空表示不限，单价仅用于估算后续调用。</small>
          </div>
          <div className="quota-fields">
            {(Object.keys(limits) as (keyof typeof limits)[]).map((k) => (
              <label key={k}>
                {limits[k]}
                <input
                  disabled={busy}
                  type="number"
                  min="1"
                  max="2147483647"
                  step="1"
                  placeholder="不限"
                  name={k}
                  defaultValue={policy[k] ?? ''}
                />
              </label>
            ))}
            {prices.map((k, i) => (
              <label key={k}>
                {i ? '每张图单价（元）' : '每千 Token 单价（元）'}
                <input
                  disabled={busy}
                  inputMode="decimal"
                  maxLength={16}
                  placeholder="不估算"
                  name={k}
                  defaultValue={policy[k] ?? ''}
                />
              </label>
            ))}
          </div>
          <div className="bar">
            <label>
              <input
                disabled={busy}
                type="checkbox"
                name="enforce_in_mock"
                defaultChecked={policy.enforce_in_mock}
              />
              离线模拟也启用限额校验
            </label>
            <button disabled={busy} className="primary">
              保存 AI 限额
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
