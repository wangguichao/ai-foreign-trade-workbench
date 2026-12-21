import type { Channel, Data } from '@ftw/contracts'
import { createHash } from 'node:crypto'

export type Env = Record<string, string | undefined>
function endpoint(value: string | undefined, fallback: string) {
  try {
    const url = new URL(value?.trim() || fallback)
    if (url.username || url.password || url.search || url.hash) return null
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
      return null
    return url.href.replace(/\/+$/, '')
  } catch {
    return null
  }
}
function timeout(value?: string) {
  const ms = Number(value)
  return Number.isSafeInteger(ms) && ms > 0 && ms <= 2147483647 ? ms : 30000
}
function field(value?: string) {
  return value && /^\S+$/.test(value) ? value : ''
}
export function facebookConfig(env: Env) {
  const base = endpoint(env.FACEBOOK_GRAPH_BASE_URL, 'https://graph.facebook.com/v22.0')
  const id = field(env.FACEBOOK_PAGE_ID)
  const token = field(env.FACEBOOK_PAGE_ACCESS_TOKEN)
  if (!base || !/^[\w-]+$/.test(id) || !token) return null
  return { page: base + '/' + id, id, token, timeout: timeout(env.FACEBOOK_TIMEOUT_MS) }
}
export function xConfig(env: Env) {
  const api = endpoint(env.X_API_BASE_URL, 'https://api.x.com')
  const upload = endpoint(env.X_UPLOAD_BASE_URL, 'https://upload.x.com')
  const user = env.X_USER_ID || ''
  if (!api || !upload || (user && !/^[\w-]+$/.test(user))) return null
  const key = field(env.X_API_KEY),
    secret = field(env.X_API_SECRET)
  const token = field(env.X_ACCESS_TOKEN),
    tokenSecret = field(env.X_ACCESS_TOKEN_SECRET)
  const bearer = field(env.X_OAUTH2_ACCESS_TOKEN)
  const clientId = field(env.X_OAUTH2_CLIENT_ID)
  const clientSecret = field(env.X_OAUTH2_CLIENT_SECRET)
  const refreshToken = field(env.X_OAUTH2_REFRESH_TOKEN)
  const auth =
    key && secret && token && tokenSecret
      ? { mode: 'oauth1' as const, key, secret, token, tokenSecret }
      : bearer || (clientId && refreshToken)
        ? { mode: 'oauth2' as const, bearer, clientId, clientSecret, refreshToken }
        : null
  return auth && { api, upload, user, auth, timeout: timeout(env.X_TIMEOUT_MS) }
}
export function xOAuthFingerprint(c: NonNullable<ReturnType<typeof xConfig>>) {
  if (c.auth.mode !== 'oauth2') throw Error('oauth2_required')
  return createHash('sha256')
    .update(JSON.stringify([c.api, c.user, c.auth.clientId, c.auth.refreshToken]))
    .digest('hex')
}
export function connectorStatus(env: Env = process.env): Data<'connectorStatus'> {
  const live = env.CHANNEL_PUBLISH_MODE === 'live'
  const x = live ? xConfig(env) : null
  return {
    mode: live ? 'live' : 'mock',
    facebook_page: { ready: live && !!facebookConfig(env) },
    x: { ready: !!x, auth_mode: x?.auth.mode ?? null },
    wordpress: { ready: false },
  }
}

// Pin queued work to the configured Page or X authorization. An X token rotation
// must not silently redirect an already queued post to a different user.
export function destinationDigest(channel: Channel, env: Env = process.env) {
  if (env.CHANNEL_PUBLISH_MODE !== 'live') return null
  const fb = channel === 'facebook_page' && facebookConfig(env)
  const x = channel === 'x' && xConfig(env)
  const destination = fb
    ? fb.page
    : x
      ? x.auth.mode === 'oauth1'
        ? [x.api, x.auth.mode, x.upload, x.user, x.auth.token]
        : [
            x.api,
            'oauth2',
            x.user,
            x.auth.clientId && x.auth.refreshToken ? xOAuthFingerprint(x) : x.auth.bearer,
          ]
      : 'disabled'
  return createHash('sha256')
    .update(JSON.stringify([channel, destination]))
    .digest('hex')
}
