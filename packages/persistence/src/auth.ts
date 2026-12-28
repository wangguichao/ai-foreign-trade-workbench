import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { type Member, type Role } from '@ftw/contracts'
import { actions, requireThat, Session, uid } from './db'

export const authMode = () => (process.env.AUTH_MODE === 'demo' ? 'demo' : 'session')
export const sessionLifetime = 12 * 3600 * 1000
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const fields = 'user_id,email,display_name,role_id AS role,must_change_password,status'
type Login = Member & { password_hash: string }

function hashPassword(password: string) {
  requireThat(
    password.length >= 8 && password.length <= 256 && password.trim(),
    422,
    'weak_password',
  )
  const salt = randomBytes(16)
  return ['scrypt', salt.toString('hex'), scryptSync(password, salt, 64).toString('hex')].join('$')
}
function verify(password: string, encoded?: string) {
  const [, salt, key] = encoded?.split('$') ?? []
  const got = scryptSync(password, salt ? Buffer.from(salt, 'hex') : Buffer.alloc(16), 64)
  const expected = key ? Buffer.from(key, 'hex') : Buffer.alloc(64)
  return got.length === expected.length && timingSafeEqual(got, expected) && !!encoded
}
export async function login(s: Session, email: string, password: string) {
  const account = (
    await s.rows<Login>(
      'SELECT ' + fields + ',password_hash FROM users WHERE @e AND lower(email)=lower(?) FOR SHARE',
      email,
    )
  )[0]
  requireThat(
    verify(password, account?.password_hash) && account?.status === 'active',
    401,
    'invalid_login',
  )
  const token = randomBytes(32).toString('hex')
  const actor = new Session(s.sql, { ...s.actor, userId: account.user_id, role: account.role })
  await actor.rows(
    `INSERT INTO sessions(session_id,token_hash,tenant_id,entity_id,store_id,user_id,role_id,expires_at)
    VALUES (?,?,?,?,?,?,?,?)`,
    uid(),
    digest(token),
    s.scope.tenant_id,
    s.scope.entity_id,
    s.scope.store_id,
    account.user_id,
    account.role,
    new Date(Date.now() + sessionLifetime),
  )
  await actor.audit('auth.login', account.user_id)
  return token
}
export async function authenticate(s: Session, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return
  const row = (
    await s.rows<Member & { session_id: string }>(
      `SELECT u.user_id,u.email,u.display_name,u.role_id AS role,u.must_change_password,u.status,t.session_id
    FROM sessions t JOIN users u USING (tenant_id,entity_id,user_id,role_id)
    WHERE @e.t AND t.store_id=? AND t.token_hash=? AND t.revoked_at IS NULL
    AND t.expires_at>clock_timestamp() AND u.status='active'
    AND EXISTS (SELECT 1 FROM role_grants g WHERE @s.g AND g.user_id=u.user_id AND g.role_id=u.role_id)`,
      s.scope.store_id,
      digest(token),
    )
  )[0]
  return row
}
export async function logout(s: Session) {
  await s.rows(
    'UPDATE sessions SET revoked_at=now() WHERE @e AND session_id=? AND user_id=?',
    s.actor.sessionId,
    s.userId,
  )
  await s.audit('auth.logout', s.userId)
  return { ok: true }
}
export async function changePassword(s: Session, current: string, next: string) {
  const account = await s.one<Login>(
    'SELECT password_hash FROM users WHERE @e AND user_id=? FOR UPDATE',
    s.userId,
  )
  requireThat(verify(current, account.password_hash), 403, 'invalid_login')
  requireThat(current !== next, 422, 'weak_password')
  await s.rows(
    'UPDATE users SET password_hash=?,must_change_password=false WHERE @e AND user_id=?',
    hashPassword(next),
    s.userId,
  )
  await s.rows(
    'UPDATE sessions SET revoked_at=now() WHERE @e AND user_id=? AND session_id<>? AND revoked_at IS NULL',
    s.userId,
    s.actor.sessionId,
  )
  await s.audit('auth.password', s.userId)
  return { ok: true }
}
export function members(s: Session) {
  return s.rows<Member>('SELECT ' + fields + ' FROM users WHERE @e ORDER BY created_at')
}
export async function resetPassword(s: Session, userId: string, requested?: string) {
  requireThat(userId !== s.userId, 409, 'reset_self')
  const account = await s.one<{ role_id: Role; password_hash: string }>(
    'SELECT role_id,password_hash FROM users WHERE @e AND user_id=? FOR UPDATE',
    userId,
  )
  requireThat(
    s.actor.role === '负责人' || (s.actor.role === '管理员' && account.role_id !== '负责人'),
    403,
    'scope_denied',
  )
  const temporary_password = requested ?? randomBytes(12).toString('base64url')
  requireThat(!verify(temporary_password, account.password_hash), 422, 'weak_password')
  await s.rows(
    'UPDATE users SET password_hash=?,must_change_password=true WHERE @e AND user_id=?',
    hashPassword(temporary_password),
    userId,
  )
  await s.rows(
    'UPDATE sessions SET revoked_at=now() WHERE @e AND user_id=? AND revoked_at IS NULL',
    userId,
  )
  await s.audit('user.reset_password', userId)
  return { temporary_password, must_change_password: true }
}
export async function addMember(
  s: Session,
  input: { email: string; password: string; display_name: string; role: Role },
  must_change_password = true,
) {
  requireThat(s.actor.role === '负责人' || input.role !== '负责人', 403, 'scope_denied')
  const user_id = uid()
  await s.insert(
    'users',
    {
      user_id,
      email: input.email.toLowerCase(),
      display_name: input.display_name,
      password_hash: hashPassword(input.password),
      role_id: input.role,
      must_change_password,
    },
    'entity',
  )
  for (const workspace of ['B2B', 'B2C']) {
    const w = new Session(s.sql, { ...s.actor, scope: { ...s.scope, workspace } })
    for (const action of actions[input.role])
      await w.insert('role_grants', { user_id, role_id: input.role, action })
  }
  await s.audit('user.create', user_id)
}
export async function setMemberStatus(s: Session, userId: string, status: Member['status']) {
  requireThat(userId !== s.userId, 409, 'own_account')
  const account = await s.one<Member>(
    'SELECT ' + fields + ' FROM users WHERE @e AND user_id=?',
    userId,
  )
  requireThat(s.actor.role === '负责人' || account.role !== '负责人', 403, 'scope_denied')
  if (status === 'disabled' && account.role === '负责人' && account.status === 'active')
    requireThat(
      (await members(s)).some(
        (u) => u.user_id !== userId && u.role === '负责人' && u.status === 'active',
      ),
      409,
      'last_owner',
    )
  await s.rows('UPDATE users SET status=? WHERE @e AND user_id=?', status, userId)
  if (status === 'disabled')
    await s.rows(
      'UPDATE sessions SET revoked_at=now() WHERE @e AND user_id=? AND revoked_at IS NULL',
      userId,
    )
  await s.audit('user.status', userId, status)
}
