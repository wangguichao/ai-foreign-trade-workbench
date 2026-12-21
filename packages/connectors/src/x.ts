import { createHash } from 'node:crypto'
import type { Connector, Target, OAuthTokenStore, OAuthTokens } from './types'
import { type xConfig, xOAuthFingerprint } from './config'
import { type Account, type Failure, matches, multipart, receipt, request, validId } from './http'
import { authorization } from './oauth'

type Config = ReturnType<typeof xConfig>
type Tweet = {
  id: string
  text?: string
  entities?: { urls?: { expanded_url?: string; unwound_url?: string }[] }
}
let recent: { key: string; id: string; until: number } | undefined
function confirmed(t: Target, id: string) {
  return receipt(t, id, 'https://x.com/i/status/' + id)
}
async function refreshOAuth2(c: NonNullable<Config>, refreshToken: string) {
  if (c.auth.mode !== 'oauth2') return null
  const { clientId, clientSecret } = c.auth
  const headers = new Headers({ 'Content-Type': 'application/x-www-form-urlencoded' })
  if (clientSecret)
    headers.set(
      'Authorization',
      'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'),
    )
  try {
    const response = await fetch(c.api + '/2/oauth2/token', {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(c.timeout),
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
      }),
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      return null
    }
    const data = await response.json()
    const access = data?.access_token
    const refresh = data?.refresh_token ?? refreshToken
    if (
      data?.error ||
      typeof access !== 'string' ||
      !/^\S+$/.test(access) ||
      typeof refresh !== 'string' ||
      !/^\S+$/.test(refresh)
    )
      return null
    const seconds = Number(data.expires_in)
    return {
      accessToken: access,
      refreshToken: refresh,
      expiresIn:
        Number.isSafeInteger(seconds) &&
        seconds >= 0 &&
        Number.isFinite(new Date(Date.now() + seconds * 1000).getTime())
          ? seconds
          : undefined,
    }
  } catch {
    return null
  }
}

// Only for callers without a database. Share concurrent requests across connector instances.
const cached = new Map<string, OAuthTokens>()
const pending = new Map<string, Promise<OAuthTokens | null>>()
const memory: OAuthTokenStore = {
  async load(provider, fingerprint) {
    return cached.get(provider + ':' + fingerprint) ?? null
  },
  async refresh(provider, fingerprint, seed, exchange) {
    const key = provider + ':' + fingerprint
    const current = cached.get(key)
    if (
      current &&
      (current.accessToken !== seed.accessToken || current.refreshToken !== seed.refreshToken)
    )
      return current
    const active = pending.get(key)
    if (active) return active
    const task = exchange(seed.refreshToken).then((result) => {
      if (!result) return null
      const { accessToken, refreshToken, expiresIn } = result
      const expiresAt = expiresIn == null ? null : Date.now() + expiresIn * 1000
      const tokens = { accessToken, refreshToken, expiresAt }
      cached.set(key, tokens)
      return tokens
    })
    pending.set(key, task)
    try {
      return await task
    } finally {
      pending.delete(key)
    }
  },
}

export function xConnector(
  c: Config,
  store: OAuthTokenStore = memory,
): Connector & { identity(): Promise<Account | null> } {
  async function call<T extends object>(url: string, body?: object): Promise<T | Failure> {
    if (!c) return 'unauthorized'
    const { auth, timeout } = c
    const forbidden =
      auth.mode === 'oauth2' && url === c.api + '/2/media/upload'
        ? 'x_media_scope_missing'
        : 'unauthorized'
    if (auth.mode !== 'oauth2' || !auth.clientId || !auth.refreshToken)
      return request<T>(
        url,
        authorization(auth, body ? 'POST' : 'GET', url),
        timeout,
        body,
        false,
        undefined,
        forbidden,
      )
    try {
      const fingerprint = xOAuthFingerprint(c)
      const refresh = (observed: OAuthTokens) =>
        store.refresh('x', fingerprint, observed, (token) => refreshOAuth2(c, token))
      const current = (await store.load('x', fingerprint)) ?? {
        accessToken: auth.bearer,
        refreshToken: auth.refreshToken,
        expiresAt: null,
      }
      const due =
        !current.accessToken ||
        (current.expiresAt !== null && current.expiresAt <= Date.now() + 300000)
      const tokens = due ? await refresh(current) : current
      if (!tokens?.accessToken) return 'unauthorized'
      // A text-only post has no preceding upload to catch an expired environment token.
      // Check an unknown lifetime with a safe GET before the irreversible call.
      if (
        !due &&
        body &&
        url === c.api + '/2/tweets' &&
        !('media' in body) &&
        tokens.expiresAt === null
      ) {
        if (!(await identity())) return 'unauthorized'
        const latest = (await store.load('x', fingerprint)) ?? tokens
        return request<T>(url, 'Bearer ' + latest.accessToken, timeout, body)
      }
      // A rejected upload may be retried before publishing. Never replay POST /2/tweets.
      const renew = async () => {
        const next = await refresh(tokens)
        return next?.accessToken ? 'Bearer ' + next.accessToken : null
      }
      return await request<T>(
        url,
        'Bearer ' + tokens.accessToken,
        timeout,
        body,
        false,
        !body || url === c.api + '/2/media/upload' ? renew : undefined,
        forbidden,
      )
    } catch {
      // Storage or authentication failures must not fall back to a stale, single-use seed.
      return 'unauthorized'
    }
  }
  async function identity() {
    if (!c) return null
    const result = await call<{ data: Account }>(c.api + '/2/users/me')
    if (
      typeof result === 'string' ||
      !validId(result.data?.id) ||
      (c.user && result.data.id !== c.user)
    )
      return null
    return result.data
  }
  async function userId() {
    if (!c || c.user) return c?.user
    const key = createHash('sha256')
      .update(JSON.stringify([c.api, c.auth]))
      .digest('hex')
    if (recent?.key === key && recent.until > Date.now()) return recent.id
    const me = await identity()
    if (me) recent = { key, id: me.id, until: Date.now() + 60000 }
    return me?.id
  }
  return {
    identity,
    capabilities(channel) {
      const ready = !!c && channel === 'x'
      return { publish: ready, lookup: ready }
    },
    async submit(t, afterUpload) {
      const p = t.payload
      if (
        !c ||
        t.action !== 'publish' ||
        t.channel !== 'x' ||
        p?.channel !== t.channel ||
        !p.text?.trim() ||
        p.tracking_url !== t.tracking_url ||
        (t.media?.length ?? 0) > 4
      )
        return 'unauthorized'
      const ids: string[] = []
      for (const file of t.media ?? []) {
        const legacy = c.auth.mode === 'oauth1'
        const result = await call<{ data?: { id?: string }; media_id_string?: string }>(
          legacy ? c.upload + '/1.1/media/upload.json' : c.api + '/2/media/upload',
          legacy
            ? multipart('media', file)
            : { media: file.buffer.toString('base64'), media_category: 'tweet_image' },
        )
        if (typeof result === 'string') return result
        const id = legacy ? result.media_id_string : result.data?.id || result.media_id_string
        if (!validId(id)) return 'timeout'
        if (afterUpload && !(await afterUpload(id))) return 'unauthorized'
        ids.push(id)
      }
      const result = await call<{ data: { id: string } }>(c.api + '/2/tweets', {
        text: p.text,
        ...(ids.length ? { media: { media_ids: ids } } : {}),
      })
      if (typeof result === 'string') return result
      return validId(result.data?.id) ? confirmed(t, result.data.id) : 'timeout'
    },
    async lookup(t) {
      if (!c || t.channel !== 'x' || t.action !== 'publish') return null
      const user = await userId()
      if (!user) return null
      const result = await call<{ data: Tweet[] }>(
        c.api + '/2/users/' + user + '/tweets?max_results=20&tweet.fields=entities,text',
      )
      if (typeof result === 'string' || !Array.isArray(result.data)) return null
      const hits = result.data.filter(
        (tweet) =>
          validId(tweet?.id) &&
          (matches(t, tweet.text) ||
            (Array.isArray(tweet.entities?.urls) &&
              tweet.entities.urls.some(
                (link) => matches(t, link?.expanded_url) || matches(t, link?.unwound_url),
              ))),
      )
      return hits.length === 1 ? confirmed(t, hits[0].id) : null
    },
  }
}
