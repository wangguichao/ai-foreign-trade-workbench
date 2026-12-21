import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import {
  connectorStatus,
  xConfig,
  xOAuthFingerprint,
  type OAuthTokenStore,
  type OAuthTokens,
} from '@ftw/connectors'
import type { Database, SQL } from './db'

type Env = Record<string, string | undefined>
type Row = {
  fingerprint: string
  access_token_enc: string
  refresh_token_enc: string
  expires_at: Date | null
}

function codec(env: Env, provider: string, fingerprint: string) {
  const secret = env.TOKEN_ENCRYPTION_KEY || env.X_OAUTH2_CLIENT_SECRET || env.DATABASE_URL
  if (!secret?.trim()) throw Error('oauth_key_missing')
  const key = Buffer.from(hkdfSync('sha256', secret, 'ftw:connector_oauth_tokens', provider, 32))
  const aad = (field: string) => Buffer.from(JSON.stringify([provider, fingerprint, field]))
  function encrypt(field: string, value: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(aad(field))
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
  }
  function decrypt(field: string, value: string) {
    const bytes = Buffer.from(value, 'base64')
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), {
      authTagLength: 16,
    })
    cipher.setAAD(aad(field))
    cipher.setAuthTag(bytes.subarray(12, 28))
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
  }
  return {
    encrypt,
    decrypt,
    decode(row: Row): OAuthTokens {
      return {
        accessToken: decrypt('access', row.access_token_enc),
        refreshToken: decrypt('refresh', row.refresh_token_enc),
        expiresAt: row.expires_at?.getTime() ?? null,
      }
    },
  }
}

async function read(sql: SQL, provider: string, fingerprint: string, env: Env) {
  const { decode } = codec(env, provider, fingerprint)
  const result = await sql.query(
    'SELECT * FROM connector_oauth_tokens WHERE provider=$1 AND fingerprint=$2',
    [provider, fingerprint],
  )
  return result.rows.length ? decode(result.rows[0] as Row) : null
}

// API status stays read-only and never performs an exchange or returns token data.
export async function storedConnectorStatus(sql: SQL, env: Env = process.env, namespace = '') {
  const status = connectorStatus(env)
  const x = status.x.ready && xConfig(env)
  if (x && x.auth.mode === 'oauth2' && x.auth.clientId && x.auth.refreshToken) {
    try {
      await read(sql, 'x' + namespace, xOAuthFingerprint(x), namespace ? process.env : env)
    } catch {
      status.x.ready = false
    }
  }
  return status
}

export function credentialsCodec(scope: string, env: Env = process.env) {
  return codec(env, 'channel_credentials:' + scope, scope)
}
export function oauthTokenStore(
  db: Database,
  env: Env = process.env,
  namespace = '',
): OAuthTokenStore {
  return {
    load(provider, fingerprint) {
      provider += namespace
      return db.transaction((sql) => read(sql, provider, fingerprint, env))
    },
    async refresh(provider, fingerprint, seed, exchange) {
      provider += namespace
      try {
        return await db.transaction(async (sql) => {
          const { encrypt, decode } = codec(env, provider, fingerprint)
          // The unique key also serializes the first exchange when no row exists yet.
          await sql.query(
            `INSERT INTO connector_oauth_tokens(provider,fingerprint,access_token_enc,refresh_token_enc)
             VALUES ($1,$2,$3,$4) ON CONFLICT (provider) DO NOTHING`,
            [
              provider,
              fingerprint,
              encrypt('access', seed.accessToken),
              encrypt('refresh', seed.refreshToken),
            ],
          )
          const locked = await sql.query(
            'SELECT * FROM connector_oauth_tokens WHERE provider=$1 FOR UPDATE',
            [provider],
          )
          const row = locked.rows[0] as Row
          // Compare the observed pair, even if a 401 arrived before the recorded expiry.
          // A new operator seed replaces a different fingerprint only on successful exchange.
          const current =
            row.fingerprint === fingerprint ? decode(row) : { ...seed, expiresAt: null }
          if (
            current.accessToken !== seed.accessToken ||
            current.refreshToken !== seed.refreshToken
          )
            return current
          const next = await exchange(current.refreshToken)
          if (!next?.accessToken || !next.refreshToken) return null
          const { accessToken, refreshToken, expiresIn } = next
          const expiresAt = expiresIn == null ? null : Date.now() + expiresIn * 1000
          await sql.query(
            `UPDATE connector_oauth_tokens SET fingerprint=$2, access_token_enc=$3,
             refresh_token_enc=$4, expires_at=$5, updated_at=clock_timestamp() WHERE provider=$1`,
            [
              provider,
              fingerprint,
              encrypt('access', accessToken),
              encrypt('refresh', refreshToken),
              expiresAt === null ? null : new Date(expiresAt),
            ],
          )
          return { accessToken, refreshToken, expiresAt }
        })
      } catch {
        // Roll back before hiding DB, cryptographic and exchange errors from the caller.
        return null
      }
    },
  }
}
