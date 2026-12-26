import { randomUUID, createHash } from 'node:crypto'
import { Pool } from 'pg'
import stable from 'fast-json-stable-stringify'
import type { Role } from '@ftw/contracts'
export const uid = () => randomUUID()
export const hash = (data: unknown) => createHash('sha256').update(stable(data)).digest('hex')
export interface SQL {
  query(sql: string, args?: unknown[]): Promise<{ rows: unknown[] }>
}
export interface Database {
  transaction<T>(work: (client: SQL) => Promise<T>): Promise<T>
}
export function database() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 3000,
  })
  return {
    close: () => pool.end(),
    async transaction<T>(work: (client: SQL) => Promise<T>) {
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        const value = await work(c)
        await c.query('COMMIT')
        return value
      } catch (e) {
        await c.query('ROLLBACK')
        throw e
      } finally {
        c.release()
      }
    },
  }
}
export class Fault extends Error {
  constructor(
    public status: number,
    public code: string,
    public field: string | null = null,
    public owner: Role = '负责人',
  ) {
    super(code)
  }
}
export function requireThat(ok: unknown, status: number, code: string, field?: string): asserts ok {
  if (!ok) throw new Fault(status, code, field)
}
export const demo = {
  tenant_id: 'yuanfan',
  entity_id: 'factory',
  store_id: 'sample',
  workspace: 'B2B',
}
export type Scope = typeof demo
const decisions = ['dashboard.read', 'compliance.read']
const accounting = ['finance', 'compliance.export']
export const actions: Record<Role, string[]> = {
  资料员: [...decisions, 'read', 'catalog', 'upload', 'audit', 'document', 'milestone.accept'],
  运营: [
    ...decisions,
    'read',
    'upload',
    'generate',
    'check',
    'publish',
    'audit',
    'inquiry',
    'quote',
    'document',
    'milestone.accept',
    'order.create',
    'fulfillment',
  ],
  负责人: [
    ...decisions,
    ...accounting,
    'finance.decide',
    'compliance.manage',
    'document',
    'milestone.accept',
    'order.create',
    'fulfillment',
    'shipment.release',
    'inquiry',
    'quote',
    'message.approve',
    'quote.approve',
    'quote.confirm',
    'connections',
    'read',
    'catalog',
    'upload',
    'review',
    'generate',
    'check',
    'approve',
    'publish',
    'audit',
  ],
  管理员: [...decisions, 'compliance.manage', 'read', 'connections', 'audit'],
  财务: [...decisions, ...accounting, 'audit'],
}
export type Actor = {
  scope: Scope
  role: Role
  request: string
  userId?: string
  sessionId?: string
}
export const user = (role: Role) => 'demo-' + role
type Row = Record<string, unknown>
export class Session {
  constructor(
    readonly sql: SQL,
    readonly actor: Actor,
  ) {}
  get userId() {
    return this.actor.userId ?? user(this.actor.role)
  }
  get scope() {
    return this.actor.scope
  }
  get entity() {
    return { tenant_id: this.scope.tenant_id, entity_id: this.scope.entity_id }
  }
  async rows<T = Row>(statement: string, ...values: unknown[]): Promise<T[]> {
    // @s and @e are internal SQL fragments. Only values are bound from requests.
    const params: unknown[] = []
    const query = statement.replace(/@(s|e)(?:\.(\w+))?|\?/g, (token, level, alias) => {
      if (token === '?') return '$' + params.push(values.shift())
      return Object.entries(level === 's' ? this.scope : this.entity)
        .map(([k, v]) => (alias ? alias + '.' : '') + k + '=$' + params.push(v))
        .join(' AND ')
    })
    return (await this.sql.query(query, params)).rows as T[]
  }
  async one<T = Row>(query: string, ...values: unknown[]) {
    const row = (await this.rows<T>(query, ...values))[0]
    requireThat(row, 403, 'scope_denied')
    return row
  }
  async insert(
    table: string,
    data: Row,
    level: 'entity' | 'store' | 'root' = 'store',
    ignore = false,
  ) {
    const row = {
      ...(level === 'entity' ? this.entity : level === 'store' ? this.scope : {}),
      created_by: this.userId,
      ...data,
    }
    const keys = Object.keys(row)
    return this.sql.query(
      `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1))}) ${ignore ? 'ON CONFLICT DO NOTHING' : ''}`,
      Object.values(row),
    )
  }
  async permitted(action: string) {
    return !!(
      await this.rows(
        'SELECT 1 FROM role_grants WHERE @s AND user_id=? AND role_id=? AND action=? FOR SHARE',
        this.userId,
        this.actor.role,
        action,
      )
    ).length
  }
  async lock() {
    await this.one('SELECT entity_id FROM entities WHERE @e FOR UPDATE')
  }
  audit(action: string, object_id: string | null, result = 'ok', extra: Row = {}) {
    return this.insert('audit_events', {
      event_id: uid(),
      request_id: this.actor.request,
      role_id: this.actor.role,
      action,
      object_id,
      result,
      ...extra,
    })
  }
}
export function paginate<T>(rows: T[], cursor: string | undefined, key: keyof T, limit = 20) {
  const start = cursor ? rows.findIndex((r) => r[key] === cursor) + 1 : 0
  requireThat(!cursor || start > 0, 422, 'invalid_cursor')
  const items = rows.slice(start, start + limit)
  return { items, next_cursor: start + limit < rows.length ? String(items.at(-1)?.[key]) : null }
}
