import { createHash } from 'node:crypto'
import {
  createConnector,
  connectorStatus,
  destinationDigest,
  type Connector,
  type OAuthTokenStore,
  type Receipt,
  type Target,
} from '@ftw/connectors'
import type { Publish, Data, Role } from '@ftw/contracts'
import { channelEnvironment } from './settings'
import { authMode } from './auth'
import { Session, requireThat, uid, hash, type Database, type Scope } from './db'
import { content, valid } from './marketing'
import { asset, type Asset } from './catalog'
import { oauthTokenStore } from './oauth-store'
type Input = ReturnType<typeof Publish.parse>
type RecordRow = Data<'attempt'> &
  Input & { request_hash: string; created_by: string; fence: number; busy: boolean }
const projection = `SELECT *, '/v1/publish-attempts/'||attempt_id AS query_url, lease_until>clock_timestamp() AS busy FROM publish_attempts WHERE @s`
export const attempts = (s: Session) =>
  s.rows<RecordRow>(projection + ' ORDER BY submitted_at DESC')
export const attempt = (s: Session, id: string) =>
  s.one<RecordRow>(projection + ' AND attempt_id=?', id)
async function enqueue(s: Session, id: string, event_type: string) {
  await s.insert('outbox_events', {
    event_id: uid(),
    attempt_id: id,
    event_type,
    request_id: s.actor.request,
  })
}
// Preserve legacy mock keys. A queued simulation must never become a live post after a restart.
function requestDigest(
  scope: Scope,
  input: Input,
  c: Pick<Target, 'channel' | 'payload_hash'>,
  config: Awaited<ReturnType<typeof channelEnvironment>>,
) {
  const { content_version_id, connector_account_id, action, approval_id, scenario } = input
  const body = { content_version_id, connector_account_id, action, approval_id, scenario }
  const fields: unknown[] = [scope, body, c.payload_hash, content_version_id]
  const destination = destinationDigest(c.channel, config.env)
  if (destination) fields.push('live', destination)
  if (
    destination &&
    (c.channel === 'x' || c.channel === 'facebook_page' || c.channel === 'wordpress')
  ) {
    const version = config.overrides.get(c.channel)
    if (version) fields.push(version)
  }
  return hash(fields)
}
export async function publish(s: Session, input: Input, key: string) {
  requireThat(/^[a-zA-Z0-9_-]{1,100}$/.test(key), 422, 'invalid_key', 'Idempotency-Key')
  const c = await content(s, input.content_version_id)
  const target_key = c.version_id
  const request_hash = requestDigest(s.scope, input, c, await channelEnvironment(s, c.channel))
  const prior = await s.rows<RecordRow>(
    projection +
      ` AND connector_account_id=? AND (idempotency_key=? OR
        (status <> 'cancelled' AND target_key=? AND content_version_id=? AND action=?))
        ORDER BY (idempotency_key=?) DESC LIMIT 1`,
    input.connector_account_id,
    key,
    target_key,
    c.version_id,
    input.action,
    key,
  )
  const schedule = input.scheduled_for ? new Date(input.scheduled_for) : null
  if (prior.length) {
    const original = prior[0].scheduled_for
    requireThat(
      prior[0].request_hash === request_hash &&
        (original ? new Date(original).getTime() : null) === (schedule?.getTime() ?? null),
      409,
      'idempotency_conflict',
    )
    await s.audit('publish.deduplicated', prior[0].attempt_id)
    return prior[0]
  }
  if (schedule) {
    const delay = schedule.getTime() - Date.now()
    requireThat(delay >= 60000 && delay <= 90 * 86400000, 422, 'invalid_schedule', 'scheduled_for')
  }
  requireThat(
    c.approval_id === input.approval_id &&
      c.account_id === input.connector_account_id &&
      c.action === input.action &&
      (await valid(s, c)),
    422,
    'approval_required',
  )
  const attempt_id = uid()
  const status = schedule ? 'scheduled' : 'pending_receipt'
  await s.insert('publish_attempts', {
    ...input,
    attempt_id,
    request_hash,
    target_key,
    idempotency_key: key,
    status,
    phase: schedule ? 'scheduled' : 'queued',
    scheduled_for: schedule,
    next_check_at: schedule ?? new Date(Date.now() + 30000),
  })
  await s.audit(schedule ? 'publish.scheduled' : 'publish.queued', attempt_id, status, {
    version_id: c.version_id,
    evidence_ref: c.approval_id,
  })
  if (!schedule) await enqueue(s, attempt_id, 'submit')
  return attempt(s, attempt_id)
}
export async function cancelAttempt(s: Session, id: string) {
  await s.lock()
  // The relay operates across entities. Serialize cancellation with its row update.
  const row = await s.one<RecordRow>(projection + ' AND attempt_id=? FOR UPDATE', id)
  requireThat(row.status === 'scheduled', 409, 'cannot_cancel')
  await s.rows(
    `UPDATE publish_attempts SET status='cancelled', phase='cancelled', next_check_at=NULL
     WHERE @s AND attempt_id=?`,
    id,
  )
  await s.audit('publish.cancelled', id, 'cancelled', { version_id: row.content_version_id })
  return attempt(s, id)
}
export async function reconcile(s: Session, id: string) {
  const a = await attempt(s, id)
  if (a.status === 'pending_receipt' && !a.busy && a.phase !== 'queued') {
    await enqueue(s, id, 'lookup')
    await s.audit('reconcile', id)
  }
  return a
}
export type JobRef = Scope & {
  event_id: string
  attempt_id: string
  request_id: string
  event_type: string
}
export async function due(db: Database) {
  return db.transaction(async (sql) => {
    await sql.query(`WITH ready AS (
      UPDATE publish_attempts SET status='pending_receipt', phase='queued',
        next_check_at=now()+interval '30 seconds'
      WHERE status='scheduled' AND scheduled_for<=now() RETURNING *
    )
    INSERT INTO outbox_events (tenant_id,entity_id,store_id,workspace,created_by,event_id,attempt_id,request_id,event_type)
    SELECT tenant_id,entity_id,store_id,workspace,'worker',gen_random_uuid()::text,attempt_id,
      gen_random_uuid()::text,'submit' FROM ready`)
    // Recreate lost deliveries. A durable send marker permits only lookup.
    await sql.query(`WITH due AS (
 UPDATE publish_attempts SET next_check_at=now()+interval '30 seconds'
 WHERE status='pending_receipt' AND next_check_at<=now() AND (lease_until IS NULL OR lease_until<=now()) RETURNING *)
 INSERT INTO outbox_events (tenant_id,entity_id,store_id,workspace,created_by,event_id,attempt_id,request_id,event_type)
 SELECT tenant_id,entity_id,store_id,workspace,'worker',gen_random_uuid()::text,attempt_id,gen_random_uuid()::text,
 CASE WHEN phase='queued' THEN 'submit' ELSE 'lookup' END FROM due`)
    return (
      await sql.query(
        'SELECT tenant_id,entity_id,store_id,workspace,event_id,attempt_id,request_id,event_type FROM outbox_events WHERE delivered_at IS NULL AND available_at<=now() ORDER BY available_at LIMIT 50',
      )
    ).rows as JobRef[]
  })
}
export async function delivered(db: Database, id: string) {
  await db.transaction((sql) =>
    sql.query('UPDATE outbox_events SET delivered_at=now() WHERE event_id=$1', [id]),
  )
}
type JobOptions = {
  readMedia?: (objectRef: string) => Promise<Buffer>
  prepareImage?: (bytes: Buffer) => Promise<Buffer>
  connector?: Connector
  tokenStore?: OAuthTokenStore
}
async function grant(s: Session, id: string, action: 'publish' | 'approve') {
  if (authMode() === 'demo' && id.startsWith('demo-')) {
    const role = id.slice(5) as Role
    return new Session(s.sql, { ...s.actor, role, userId: id }).permitted(action)
  }
  return !!(
    await s.rows(
      `SELECT 1 FROM users u JOIN role_grants g USING (tenant_id,entity_id,user_id,role_id)
    WHERE @s.g AND g.user_id=? AND g.action=? AND u.status='active' FOR SHARE`,
      id,
      action,
    )
  ).length
}
async function checkAccess(
  s: Session,
  a: RecordRow,
  c: Awaited<ReturnType<typeof content>>,
  lookup: boolean,
) {
  const account = await s.one<{ active: boolean; permissions: string[] }>(
    `SELECT status='active' AND (valid_to IS NULL OR valid_to>clock_timestamp()) AS active,permissions FROM connector_accounts WHERE @s AND account_id=? AND channel=? FOR SHARE`,
    a.connector_account_id,
    c.channel,
  )
  // Decryption failure must block delivery, never retry with environment credentials.
  const config = await channelEnvironment(s, c.channel, true)
  const approval = (
    await s.rows<{ created_by: string }>(
      'SELECT created_by FROM approval_events WHERE @s AND approval_id=? AND content_version_id=?',
      a.approval_id,
      c.version_id,
    )
  )[0]
  const authorized =
    config.unavailable.size === 0 &&
    account.active &&
    c.account_id === a.connector_account_id &&
    account.permissions.includes(lookup ? 'lookup' : 'publish') &&
    (await grant(s, a.created_by, 'publish')) &&
    requestDigest(s.scope, a, c, config) === a.request_hash
  const approved =
    c.approval_id === a.approval_id &&
    !!approval &&
    (await grant(s, approval.created_by, 'approve')) &&
    (await valid(s, c))
  return { authorized, approved, config }
}
async function loadMedia(files: Asset[], options: JobOptions) {
  const media: NonNullable<Target['media']> = []
  for (const file of files) {
    const bytes = await options.readMedia?.(file.object_ref)
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256)
      throw Error('invalid_image')
    const buffer = options.prepareImage ? await options.prepareImage(bytes) : bytes
    const mime = file.mime
    media.push({ buffer, mime, filename: 'image-' + media.length + '.' + mime.split('/')[1] })
  }
  return media
}
export async function processJob(db: Database, job: JobRef, options: JobOptions = {}) {
  const { tenant_id, entity_id, store_id, workspace, attempt_id: id } = job
  const scope = { tenant_id, entity_id, store_id, workspace }
  const tx = <T>(fn: (s: Session) => Promise<T>) =>
    db.transaction((sql) => fn(new Session(sql, { scope, request: job.request_id, role: '运营' })))
  const call = await tx(async (s) => {
    await s.lock()
    const a = await attempt(s, id)
    if (a.status !== 'pending_receipt' || a.busy) return
    const lookup = a.phase !== 'queued'
    if (lookup !== (job.event_type === 'lookup')) return
    const c = await content(s, a.content_version_id)
    const { authorized, approved, config } = await checkAccess(s, a, c, lookup)
    if (!authorized || !approved) {
      const status = lookup ? 'pending_receipt' : !authorized ? 'draft_fallback' : 'failed'
      const code = authorized ? 'approval_invalid' : 'unauthorized'
      await s.rows(
        'UPDATE publish_attempts SET status=?,phase=?,error_code=?,next_check_at=NULL WHERE @s AND attempt_id=?',
        status,
        lookup ? 'manual_check' : 'blocked',
        code,
        id,
      )
      await s.audit('worker.blocked', id, status, { reason_code: code, created_by: 'worker' })
      return
    }
    const seq = a.fence + 1
    const phase = lookup ? 'lookup' : 'submit'
    await s.rows(
      `UPDATE publish_attempts SET phase=?,fence=?,lease_until=now()+interval '30 seconds',next_check_at=now()+interval '30 seconds' WHERE @s AND attempt_id=?`,
      phase,
      seq,
      id,
    )
    await s.insert('attempt_calls', { attempt_id: id, seq, phase, created_by: 'worker' })
    const target: Target = {
      attempt_id: id,
      account_id: c.account_id,
      channel: c.channel,
      payload_hash: c.payload_hash,
      tracking_url: c.tracking_url,
      action: a.action,
      scenario: a.scenario,
    }
    const files: Asset[] = []
    const live = !!options.connector || connectorStatus().mode === 'live'
    if (live && !lookup && (c.channel === 'facebook_page' || c.channel === 'x')) {
      for (const version of c.payload.images) files.push(await asset(s, version))
    }
    return { seq, target, lookup, files, payload: c.payload, live, config }
  })
  if (!call) return
  const connector =
    options.connector ??
    createConnector(
      {
        write: async (receipt) => {
          await tx((s) =>
            s.insert(
              'mock_receipts',
              { attempt_id: id, receipt, created_by: 'worker' },
              'store',
              true,
            ),
          )
        },
        read: () =>
          tx(
            async (s) =>
              (
                await s.rows<{ receipt: Receipt }>(
                  'SELECT receipt FROM mock_receipts WHERE @s AND attempt_id=?',
                  id,
                )
              )[0]?.receipt ?? null,
          ),
      },
      call.config.env,
      options.tokenStore ?? oauthTokenStore(db, process.env, call.config.namespace),
    )
  // Reading objects and uploading media can outlive a grant or the original lease.
  const renew = (mediaId?: string) =>
    tx(async (s) => {
      await s.lock()
      const a = await attempt(s, id)
      if (a.fence !== call.seq || !a.busy || a.phase !== 'submit' || a.status !== 'pending_receipt')
        return false
      if (mediaId)
        await s.audit('worker.media', id, 'uploaded', {
          evidence_ref: 'x-media:' + mediaId,
          created_by: 'worker',
        })
      const { authorized, approved } = await checkAccess(
        s,
        a,
        await content(s, a.content_version_id),
        false,
      )
      if (!authorized || !approved) return false
      await s.rows(
        "UPDATE publish_attempts SET lease_until=clock_timestamp()+interval '60 seconds' WHERE @s AND attempt_id=? AND fence=?",
        id,
        call.seq,
      )
      return true
    })
  async function invoke(active: NonNullable<typeof call>) {
    const { target, files, payload } = active
    if (!active.live && authMode() !== 'demo') return 'unauthorized' as const
    if (active.lookup) return connector.lookup({ ...target, payload })
    if (!connector.capabilities(target.channel).publish) return 'unauthorized' as const
    let media: Target['media']
    if (files.length) {
      try {
        media = await loadMedia(files, options)
      } catch {
        return 'invalid_image' as const
      }
      if (!(await renew())) return 'unauthorized' as const
    }
    return active.live
      ? connector.submit({ ...target, payload, media }, renew)
      : connector.submit(target)
  }
  const result = await invoke(call)
  await tx(async (s) => {
    await s.lock()
    const current = await attempt(s, id)
    if (current.fence !== call.seq || current.status !== 'pending_receipt') return
    const receipt =
      result &&
      typeof result === 'object' &&
      Object.entries(call.target).every(([k, v]) => result[k as keyof Target] === v) &&
      result.external_post_id &&
      result.receipt_ref
        ? result
        : null
    const status = receipt
      ? 'succeeded'
      : result === 'invalid_image' || result === 'x_media_scope_missing'
        ? 'failed'
        : result === 'unauthorized'
          ? 'draft_fallback'
          : 'pending_receipt'
    const error_code = receipt
      ? null
      : result === 'unauthorized' ||
          result === 'invalid_image' ||
          result === 'x_media_scope_missing'
        ? result
        : call.lookup
          ? 'manual_check'
          : 'timeout'
    const ref = receipt?.receipt_ref ?? null
    const phase = receipt ? 'confirmed' : error_code
    if (receipt)
      await s.insert('external_objects', {
        connector_account_id: receipt.account_id,
        object_type: receipt.channel,
        external_post_id: receipt.external_post_id,
        external_url: receipt.external_url,
        receipt_ref: ref,
        attempt_id: id,
        created_by: 'worker',
      })
    await s.rows(
      'UPDATE attempt_calls SET finished_at=now(),error_code=?,receipt_ref=? WHERE @s AND attempt_id=? AND seq=?',
      error_code,
      ref,
      id,
      call.seq,
    )
    await s.rows(
      `UPDATE publish_attempts SET status=?,phase=?,error_code=?,checked_at=now(),next_check_at=?,lease_until=NULL,external_post_id=?,external_url=?,receipt_ref=? WHERE @s AND attempt_id=? AND fence=?`,
      status,
      phase,
      error_code,
      error_code === 'timeout' ? new Date(Date.now() + 60000) : null,
      receipt?.external_post_id ?? null,
      receipt?.external_url ?? null,
      ref,
      id,
      call.seq,
    )
    await s.audit(call.lookup ? 'worker.lookup' : 'worker.submit', id, status, {
      reason_code: error_code,
      evidence_ref: ref,
      created_by: 'worker',
    })
  })
}
