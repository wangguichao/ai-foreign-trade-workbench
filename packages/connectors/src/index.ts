import type { Connector, Remote, OAuthTokenStore } from './types'
import type { Channel } from '@ftw/contracts'
import { mock } from './mock'
import { facebookConfig, xConfig, type Env } from './config'
import { facebookPage } from './facebook-page'
import { xConnector } from './x'
export type { Target, Receipt, Connector, Remote, OAuthTokenStore, OAuthTokens } from './types'
export { mock } from './mock'
export { testIdentity, configured } from './identity'
export { connectorStatus, destinationDigest, xOAuthFingerprint, xConfig } from './config'

export function socialChannels(env: Env, tokenStore?: OAuthTokenStore) {
  const live = env.CHANNEL_PUBLISH_MODE === 'live'
  return {
    facebook_page: facebookPage(live ? facebookConfig(env) : null),
    x: xConnector(live ? xConfig(env) : null, tokenStore),
  }
}
export function createConnector(
  remote: Remote,
  env: Env = process.env,
  tokenStore?: OAuthTokenStore,
): Connector {
  if (env.CHANNEL_PUBLISH_MODE !== 'live') return mock(remote, 'mock')
  const channels = socialChannels(env, tokenStore)
  const route = (channel: Channel) =>
    channel === 'x' || channel === 'facebook_page' ? channels[channel] : null
  return {
    capabilities(channel) {
      return route(channel)?.capabilities(channel) ?? { publish: false, lookup: false }
    },
    async submit(t, afterUpload) {
      return route(t.channel)?.submit(t, afterUpload) ?? 'unauthorized'
    },
    async lookup(t) {
      return route(t.channel)?.lookup(t) ?? null
    },
  }
}
