import type { Connector, Remote } from './types'
export function mock(remote: Remote, mode = process.env.CHANNEL_PUBLISH_MODE || 'mock'): Connector {
  if (mode !== 'mock') throw Error('mock_only')
  return {
    capabilities(channel) {
      const enabled = ['wordpress', 'facebook_page', 'x'].includes(channel)
      return { publish: enabled, lookup: enabled }
    },
    async submit(t) {
      if (!this.capabilities(t.channel).publish || t.scenario === 'unauthorized')
        return 'unauthorized'
      const receipt = {
        ...t,
        external_post_id: '000-' + t.attempt_id,
        external_url: 'https://example.invalid/mock/' + t.attempt_id,
        receipt_ref: 'mock-' + t.attempt_id,
      }
      await remote.write(receipt)
      return t.scenario === 'timeout_then_reconcile' ? 'timeout' : receipt
    },
    async lookup(t) {
      if (!this.capabilities(t.channel).lookup) return null
      return remote.read(t.attempt_id)
    },
  }
}
