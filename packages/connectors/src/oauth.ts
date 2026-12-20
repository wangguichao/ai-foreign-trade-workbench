import { createHmac, randomBytes } from 'node:crypto'
import type { xConfig } from './config'

type Auth = NonNullable<ReturnType<typeof xConfig>>['auth']
function encode(s: string) {
  return encodeURIComponent(s).replace(
    /[!'()*]/g,
    (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase(),
  )
}

// RFC 5849 §3.4. Our POST bodies are JSON or multipart, never form-urlencoded.
export function authorization(auth: Auth, method: string, url: string) {
  if (auth.mode === 'oauth2') return 'Bearer ' + auth.bearer
  const uri = new URL(url)
  const fields: Record<string, string> = {
    oauth_consumer_key: auth.key,
    oauth_token: auth.token,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_version: '1.0',
  }
  const normalized = [...uri.searchParams, ...Object.entries(fields)]
    .map(([k, v]) => [encode(k), encode(v)])
    .sort(([a, b], [c, d]) => (a === c ? (b === d ? 0 : b < d ? -1 : 1) : a < c ? -1 : 1))
    .map((pair) => pair.join('='))
    .join('&')
  const base = [method, uri.origin + uri.pathname, normalized].map(encode).join('&')
  fields.oauth_signature = createHmac('sha1', encode(auth.secret) + '&' + encode(auth.tokenSecret))
    .update(base)
    .digest('base64')
  return (
    'OAuth ' +
    Object.entries(fields)
      .map(([k, v]) => k + '="' + encode(v) + '"')
      .join(', ')
  )
}
