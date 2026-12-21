import type { Channel, Scenario, Payload } from '@ftw/contracts'
export type OAuthSeed = { accessToken: string; refreshToken: string }
export type OAuthTokens = OAuthSeed & { expiresAt: number | null }
export type OAuthExchange = (
  refreshToken: string,
) => Promise<(OAuthSeed & { expiresIn?: number }) | null>
export interface OAuthTokenStore {
  load(provider: string, fingerprint: string): Promise<OAuthTokens | null>
  // Pass the pair actually observed by this request, including after a 401.
  refresh(
    provider: string,
    fingerprint: string,
    seed: OAuthSeed,
    exchange: OAuthExchange,
  ): Promise<OAuthTokens | null>
}
export type Target = {
  attempt_id: string
  account_id: string
  channel: Channel
  payload_hash: string
  tracking_url: string | null
  action: string
  scenario: Scenario
  payload?: Payload
  media?: { buffer: Buffer; mime: string; filename: string }[]
}
export type Receipt = Target & {
  external_post_id: string
  external_url: string
  receipt_ref: string
}
export interface Remote {
  write(r: Receipt): Promise<void>
  read(id: string): Promise<Receipt | null>
}
export interface Connector {
  capabilities(channel: Channel): { publish: boolean; lookup: boolean }
  submit(
    target: Target,
    afterUpload?: (mediaId: string) => Promise<boolean>,
  ): Promise<Receipt | 'timeout' | 'unauthorized' | 'x_media_scope_missing'>
  lookup(target: Target): Promise<Receipt | null>
}
