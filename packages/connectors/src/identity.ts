import { get } from 'node:https'
import { lookup } from 'node:dns'
import { publicHttps, type ManagedChannel } from '@ftw/contracts'
import { type Env, facebookConfig, xConfig } from './config'
import { facebookPage } from './facebook-page'
import { xConnector } from './x'

function site(env: Env) {
  const raw = env.WORDPRESS_URL ?? ''
  if (
    !publicHttps(raw) ||
    raw.includes('?') ||
    new URL(raw).port ||
    !env.WORDPRESS_USERNAME ||
    env.WORDPRESS_USERNAME.includes(':') ||
    !env.WORDPRESS_APP_PASSWORD
  )
    return null
  return raw.replace(/\/+$/, '') + '/wp-json/wp/v2/users/me'
}
export function configured(channel: ManagedChannel, env: Env) {
  return !!(channel === 'wordpress'
    ? site(env)
    : channel === 'x'
      ? xConfig(env)
      : facebookConfig(env))
}
// Resolve once in the TLS connection. Never follow redirects or connect to a private address.
function wordpress(env: Env): Promise<string | null> {
  const url = site(env)
  if (!url) return Promise.resolve(null)
  return new Promise((resolve) => {
    const request = get(
      url,
      {
        auth: env.WORDPRESS_USERNAME + ':' + env.WORDPRESS_APP_PASSWORD,
        agent: false,
        family: 4,
        signal: AbortSignal.timeout(10000),
        lookup(host, _, callback) {
          lookup(host, { family: 4 }, (error, address) => {
            if (
              error ||
              /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.(?:0|168)|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89]|22[4-9]|2[3-5]\d)\./.test(
                address,
              )
            )
              return callback(error ?? Error('invalid_address'), '', 4)
            callback(null, address, 4)
          })
        },
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          data += chunk
          if (data.length > 65536) res.destroy(Error('size_limit'))
        })
        res.on('error', () => resolve(null))
        res.on('end', () => {
          try {
            const user = JSON.parse(data)
            resolve(
              res.statusCode === 200 && Number.isInteger(user.id) && user.id > 0 ? user.name : null,
            )
          } catch {
            resolve(null)
          }
        })
      },
    )
    request.on('error', () => resolve(null))
  })
}
export async function testIdentity(channel: ManagedChannel, env: Env, accessToken?: string) {
  if (channel === 'wordpress') return wordpress(env)
  if (channel === 'facebook_page') {
    const page = await facebookPage(facebookConfig(env)).identity()
    return page?.name || page?.id
  }
  const x = xConfig(env)
  if (x?.auth.mode === 'oauth2') {
    // An identity test must never exchange a refresh token.
    x.auth.refreshToken = ''
    x.auth.bearer = accessToken || x.auth.bearer
    if (!x.auth.bearer) return null
  }
  const me = await xConnector(x).identity()
  return me?.name || me?.id
}
