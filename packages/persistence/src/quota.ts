import { aiStatus, AiError } from '@ftw/ai'
import type { QuotaPolicy, Data } from '@ftw/contracts'
import { Fault, Session, uid, type Database, type Actor } from './db'
import { settings } from './settings'

type Operation = 'draft' | 'visual' | 'extract' | 'inquiry'
type Usage = Record<string, number>
type Job<T> = { object_id: string | null; call: () => Promise<T> }
export type Meter = <T extends { usage: Usage }>(
  operation: Operation,
  jobs: Job<T>[],
) => Promise<T[]>
const defaults: QuotaPolicy = {
  daily_text_limit: 200,
  monthly_text_limit: 3000,
  daily_image_limit: 40,
  monthly_image_limit: 500,
  text_unit_cost_cny: null,
  image_unit_cost_cny: null,
  enforce_in_mock: false,
}
async function policy(s: Session) {
  const [row] = await s.rows<QuotaPolicy>(
    `SELECT daily_text_limit,monthly_text_limit,daily_image_limit,monthly_image_limit,
      text_unit_cost_cny::text,image_unit_cost_cny::text,enforce_in_mock
     FROM ai_quota_policies WHERE @e ORDER BY version_no DESC LIMIT 1`,
  )
  return row ?? defaults
}
export async function saveQuota(s: Session, input: QuotaPolicy) {
  const keys = Object.keys(defaults) as (keyof QuotaPolicy)[]
  const version = await s.one<{ version_no: string }>(
    `INSERT INTO ai_quota_policies(tenant_id,entity_id,updated_by,${keys.join(',')})
     VALUES (?,?,?,${keys.map(() => '?').join(',')}) RETURNING version_no::text`,
    s.scope.tenant_id,
    s.scope.entity_id,
    s.userId,
    ...keys.map((k) => input[k]),
  )
  await s.audit('ai.quota.update', s.scope.entity_id, 'ok', { version_id: version.version_no })
  return usageDashboard(s)
}

async function period(s: Session) {
  const { default_timezone: timezone } = await settings(s)
  const bounds = await s.one<{ day: Date; month: Date; instant: Date }>(
    `SELECT statement_timestamp() AS instant,
     date_trunc('day',statement_timestamp(),?) AS day,
     date_trunc('month',statement_timestamp(),?) AS month`,
    timezone,
    timezone,
  )
  return { ...bounds, timezone }
}
export class QuotaExceeded extends Fault {
  constructor(readonly summary: string) {
    super(429, 'ai_quota_exceeded', null, '管理员')
  }
}

// All channel slots are admitted together. Network and storage work never hold the entity lock.
async function reserve(s: Session, operation: Operation, slots: string[]) {
  const kind = operation === 'visual' ? 'image' : 'text'
  const engine = aiStatus()[kind]
  const mode = engine.ready ? 'live' : 'mock'
  const limits = await policy(s)
  const { day, month, instant, timezone } = await period(s)
  if (mode === 'live' || limits.enforce_in_mock) {
    const count = await s.one<{ daily: number; monthly: number }>(
      `SELECT coalesce(sum(units) FILTER(WHERE created_at>=?),0)::int daily,
              coalesce(sum(units),0)::int monthly
       FROM ai_quota_usage WHERE @e AND kind=? AND mode=? AND created_at>=?`,
      day,
      kind,
      mode,
      month,
    )
    const summary = (used: number, limit: number | null) => ({
      used,
      limit,
      remaining: limit === null ? null : Math.max(0, limit - used),
    })
    const daily = summary(count.daily, limits[`daily_${kind}_limit`])
    const monthly = summary(count.monthly, limits[`monthly_${kind}_limit`])
    if ([daily, monthly].some((v) => v.remaining !== null && slots.length > v.remaining))
      throw new QuotaExceeded(
        JSON.stringify({
          operation,
          kind,
          mode,
          timezone,
          requested: slots.length,
          daily,
          monthly,
        }),
      )
  }
  const context = { kind, mode, created_at: instant }
  for (const usage_id of slots) await s.insert('ai_quota_reservations', { usage_id, ...context })
  return { ...context, model_ref: engine.model ?? 'mock', price: limits[`${kind}_unit_cost_cny`] }
}

export function usageMeter(
  db: Database,
  actor: Actor,
  authorize: (s: Session) => Promise<void>,
): Meter {
  return async (operation, jobs) => {
    const slots = jobs.map(() => uid())
    const { price, ...context } = await db.transaction(async (sql) => {
      const s = new Session(sql, actor)
      await s.lock()
      await authorize(s)
      return reserve(s, operation, slots)
    })
    const results = await Promise.allSettled(jobs.map((job) => job.call()))
    // Settle separately so a later stale business write cannot erase an upstream charge.
    await db.transaction(async (sql) => {
      const s = new Session(sql, actor)
      for (const [i, result] of results.entries()) {
        const usage_id = slots[i]
        await s.one(
          'DELETE FROM ai_quota_reservations WHERE @s AND usage_id=? RETURNING usage_id',
          usage_id,
        )
        if (
          result.status === 'rejected' &&
          (context.mode === 'mock' ||
            (result.reason instanceof AiError &&
              ['ai_sensitive', 'ai_config'].includes(result.reason.code)))
        )
          continue
        const ok = result.status === 'fulfilled'
        const usage: Usage = ok ? result.value.usage : {}
        const input_tokens = usage.input_tokens ?? usage.prompt_tokens ?? null
        const output_tokens = usage.output_tokens ?? usage.completion_tokens ?? null
        const total_tokens =
          usage.total_tokens ??
          (input_tokens !== null && output_tokens !== null ? input_tokens + output_tokens : null)
        const image_count = context.kind === 'image' && ok ? 1 : 0
        const { cost } = await s.one<{ cost: string | null }>(
          'SELECT (?::numeric * ?::numeric * ?::numeric)::text AS cost',
          ok ? price : null,
          context.kind === 'image' ? image_count : total_tokens,
          context.kind === 'image' ? '1' : '0.001',
        )
        await s.insert('ai_usage_events', {
          usage_id,
          ...context,
          operation,
          object_id: jobs[i].object_id,
          input_tokens,
          output_tokens,
          total_tokens,
          image_count,
          estimated_cost_cny: cost,
          outcome: ok ? 'ok' : 'unconfirmed',
        })
      }
    })
    return results.map((result) => {
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
  }
}

export async function usageDashboard(s: Session) {
  const { day, month, timezone } = await period(s)
  const engines = aiStatus()
  const text_mode = engines.text.ready ? 'live' : 'mock'
  const image_mode = engines.image.ready ? 'live' : 'mock'
  const team = ['管理员', '负责人'].includes(s.actor.role)
  type Row = Data<'aiUsage'>['members'][number]
  const rows = await s.rows<Row>(
    `WITH usage AS (
       SELECT created_by,kind,created_at>=? AS today,units,total_tokens,estimated_cost_cny,held
       FROM ai_quota_usage WHERE @e AND created_at>=? AND
         ((kind='text' AND mode=?) OR (kind='image' AND mode=?))
     ), totals AS (
       SELECT created_by AS user_id,
         count(*) FILTER(WHERE today AND kind='text' AND NOT held)::int AS daily_text,
         count(*) FILTER(WHERE kind='text' AND NOT held)::int AS monthly_text,
         coalesce(sum(units) FILTER(WHERE today AND kind='image' AND NOT held),0)::int AS daily_image,
         coalesce(sum(units) FILTER(WHERE kind='image' AND NOT held),0)::int AS monthly_image,
         count(*) FILTER(WHERE today AND kind='text' AND held)::int AS daily_text_held,
         count(*) FILTER(WHERE kind='text' AND held)::int AS monthly_text_held,
         count(*) FILTER(WHERE today AND kind='image' AND held)::int AS daily_image_held,
         count(*) FILTER(WHERE kind='image' AND held)::int AS monthly_image_held,
         sum(total_tokens)::float8 AS total_tokens,
         CASE WHEN count(estimated_cost_cny)=count(*) THEN sum(estimated_cost_cny)::text END AS estimated_cost_cny
       FROM usage GROUP BY GROUPING SETS ((created_by),())
     )
     SELECT t.*,coalesce(u.display_name,t.user_id) AS display_name,
       coalesce(u.role_id,replace(t.user_id,'demo-','')) AS role
     FROM totals t LEFT JOIN users u ON @e.u AND u.user_id=t.user_id
     WHERE t.user_id IS NULL OR ?::boolean OR t.user_id=?
     ORDER BY t.user_id NULLS FIRST`,
    day,
    month,
    text_mode,
    image_mode,
    team,
    s.userId,
  )
  const [total, ...members] = rows
  return { ...total, members, policy: await policy(s), timezone, text_mode, image_mode }
}
