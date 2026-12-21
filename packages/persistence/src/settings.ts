import { credentialKeys, ManagedChannel, Settings, type Data, type Channel } from '@ftw/contracts'
import { configured, testIdentity, xConfig, xOAuthFingerprint } from '@ftw/connectors'
import { credentialsCodec, storedConnectorStatus, oauthTokenStore } from './oauth-store'
import { hash, requireThat, Session, type Database, Fault } from './db'
import { reset } from './catalog'

export async function settings(s: Session) {
  const row = await s.one<Settings>(
    'SELECT brand_name,store_name,social_handle,landing_url,cta_text,default_timezone FROM workspace_settings WHERE @e AND store_id=?',
    s.scope.store_id,
  )
  return Settings.parse(row)
}
export async function saveSettings(s: Session, v: Settings) {
  await s.rows(
    `UPDATE workspace_settings SET brand_name=?,store_name=?,social_handle=?,landing_url=?,cta_text=?,default_timezone=?,updated_at=clock_timestamp(),updated_by=? WHERE @e AND store_id=?`,
    v.brand_name,
    v.store_name,
    v.social_handle,
    v.landing_url,
    v.cta_text,
    v.default_timezone,
    s.userId,
    s.scope.store_id,
  )
  await s.audit('settings.update', s.scope.store_id)
  return settings(s)
}

type Config = Record<string, string>
type Env = Record<string, string | undefined>
const scopeKey = (s: Session, channel: ManagedChannel) => hash([s.scope, channel])
function overlay(env: Env, channel: ManagedChannel, config: Config) {
  for (const key of credentialKeys[channel]) env[key] = config[key]
}
export async function channelEnvironment(s: Session, only?: Channel, statusOnly = false) {
  const env: Env = { ...process.env }
  const overrides = new Map<ManagedChannel, string>()
  const unavailable = new Set<ManagedChannel>()
  const rows = await s.rows<{ channel: ManagedChannel; config_enc: string }>(
    'SELECT channel,config_enc FROM channel_credentials WHERE @s' + (only ? ' AND channel=?' : ''),
    only,
  )
  for (const { channel, config_enc } of rows) {
    overrides.set(channel, hash(config_enc))
    try {
      const config = JSON.parse(
        credentialsCodec(scopeKey(s, channel)).decrypt('config', config_enc),
      )
      overlay(env, channel, config)
    } catch {
      if (!statusOnly) throw new Fault(503, 'credential_unavailable')
      // Keep administration accessible without silently enabling the environment account.
      overlay(env, channel, {})
      unavailable.add(channel)
    }
  }
  const namespace = overrides.has('x') ? ':' + scopeKey(s, 'x') : ''
  return { env, overrides, namespace, unavailable }
}
export async function channelStatus(s: Session) {
  const { env, namespace } = await channelEnvironment(s, undefined, true)
  return storedConnectorStatus(s.sql, env, namespace)
}
export async function connections(s: Session) {
  const { env, overrides, unavailable } = await channelEnvironment(s, undefined, true)
  const result: Data<'connections'> = []
  for (const channel of ManagedChannel.options) {
    const last = (
      await s.rows<{ action: string; result: string; evidence_ref: string; occurred_at: Date }>(
        "SELECT action,result,evidence_ref,occurred_at FROM audit_events WHERE @s AND object_id=? AND action IN ('connector.configure','connector.test') ORDER BY occurred_at DESC LIMIT 1",
        channel,
      )
    )[0]
    result.push({
      channel,
      unavailable: unavailable.has(channel),
      source: overrides.has(channel) ? 'page' : configured(channel, env) ? 'environment' : 'none',
      last_test:
        !unavailable.has(channel) && last?.action === 'connector.test'
          ? {
              ok: last.result === 'ok',
              message: last.evidence_ref,
              at: last.occurred_at.toISOString(),
            }
          : null,
    })
  }
  return result
}
export async function configure(s: Session, channel: ManagedChannel, config: Config | null) {
  if (config === null) {
    await s.rows('DELETE FROM channel_credentials WHERE @s AND channel=?', channel)
    if (channel === 'x')
      await s.rows(
        'DELETE FROM connector_oauth_tokens WHERE provider=?',
        'x:' + scopeKey(s, channel),
      )
  } else {
    requireThat(
      Object.keys(config).every((k) => credentialKeys[channel].includes(k)),
      422,
      'invalid_credentials',
    )
    const env: Env = { ...process.env }
    overlay(env, channel, config)
    requireThat(configured(channel, env), 422, 'invalid_credentials')
    let encrypted: string
    try {
      encrypted = credentialsCodec(scopeKey(s, channel)).encrypt('config', JSON.stringify(config))
    } catch {
      throw new Fault(503, 'credential_unavailable')
    }
    const { tenant_id, entity_id, store_id, workspace } = s.scope
    await s.rows(
      `INSERT INTO channel_credentials(tenant_id,entity_id,store_id,workspace,channel,config_enc,updated_by)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT (tenant_id,entity_id,store_id,workspace,channel)
      DO UPDATE SET config_enc=excluded.config_enc,updated_at=clock_timestamp(),updated_by=excluded.updated_by`,
      tenant_id,
      entity_id,
      store_id,
      workspace,
      channel,
      encrypted,
      s.userId,
    )
  }
  const account = await s.one<{ account_id: string }>(
    'SELECT account_id FROM connector_accounts WHERE @s AND channel=?',
    channel,
  )
  await reset(s, 'c.account_id=?', account.account_id)
  await s.audit('connector.configure', channel, config ? 'saved' : 'cleared')
  return { ok: true }
}
export async function prepareConnectionTest(s: Session, channel: ManagedChannel, db: Database) {
  const { env, overrides, namespace } = await channelEnvironment(s, channel)
  const ready = configured(channel, env)
  return async () => {
    let message = ready
      ? '身份验证失败，请检查账号、访问令牌有效期、读取权限与网络'
      : '请先配置此渠道的凭据'
    let ok = false
    try {
      const x = channel === 'x' && xConfig(env)
      const saved =
        x && x.auth.mode === 'oauth2' && x.auth.clientId && x.auth.refreshToken
          ? await oauthTokenStore(db, process.env, namespace).load('x', xOAuthFingerprint(x))
          : null
      const name = ready ? await testIdentity(channel, env, saved?.accessToken) : null
      if (typeof name === 'string' && name.trim()) {
        const keys = credentialKeys[channel].filter((k) => !/USER_ID|PAGE_ID|USERNAME|URL/.test(k))
        const secrets = [...keys.map((k) => env[k]), saved?.accessToken, saved?.refreshToken]
        if (!secrets.some((v) => v && name.includes(v))) {
          message = '已连接 ' + name.trim().slice(0, 120)
          ok = true
        }
      }
    } catch {
      message = '无法读取身份信息，请检查连接设置与加密配置'
    }
    return {
      write: async (writer: Session) => {
        const current = await channelEnvironment(writer, channel)
        requireThat(
          current.overrides.get(channel) === overrides.get(channel),
          409,
          'publish_mode_changed',
        )
        await writer.audit('connector.test', channel, ok ? 'ok' : 'failed', {
          evidence_ref: message,
        })
        return (await connections(writer)).find((c) => c.channel === channel)
      },
    }
  }
}
