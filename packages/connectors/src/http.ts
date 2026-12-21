import type { Target, Receipt } from './types'

export type Account = { id: string; name?: string }
export type Failure = 'unauthorized' | 'timeout' | 'x_media_scope_missing'
export async function request<T extends object>(
  url: string,
  authorization: string,
  timeout: number,
  body?: FormData | object,
  meta = false,
  renew?: () => Promise<string | null>,
  forbidden: Failure = 'unauthorized',
): Promise<T | Failure> {
  try {
    const json = body && !(body instanceof FormData)
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        Authorization: authorization,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body instanceof FormData ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    if ([401, 403].includes(response.status)) {
      void response.body?.cancel().catch(() => {})
      if (response.status === 401 && renew) {
        const next = await renew()
        if (next) return request<T>(url, next, timeout, body, meta, undefined, forbidden)
      }
      if (response.status === 403) return forbidden
      return 'unauthorized'
    }
    const data = await response.json()
    if (meta && [190, 200, 10].includes(Number(data?.error?.code))) return 'unauthorized'
    if (!response.ok || !data || typeof data !== 'object' || data.error) return 'timeout'
    return data as T
  } catch {
    return 'timeout'
  }
}
export function multipart(field: string, file: NonNullable<Target['media']>[number]) {
  const body = new FormData()
  body.set(field, new Blob([new Uint8Array(file.buffer)], { type: file.mime }), file.filename)
  return body
}
export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[\w-]{1,120}$/.test(id)
}
export function receipt(t: Target, id: string, url: string): Receipt {
  return {
    attempt_id: t.attempt_id,
    channel: t.channel,
    action: t.action,
    scenario: t.scenario,
    account_id: t.account_id,
    tracking_url: t.tracking_url,
    payload_hash: t.payload_hash,
    external_post_id: id,
    external_url: url,
    receipt_ref: (t.channel === 'x' ? 'x:' : 'fb:') + id,
  }
}
// Match a full query value, never a version prefix. Ambiguous results stay pending.
export function matches(t: Target, text?: string) {
  if (typeof text !== 'string' || !t.tracking_url) return false
  if (/^content_version_id=[a-z0-9_-]+$/.test(t.tracking_url))
    return text.split(/\s+/).includes(t.tracking_url)
  if (!URL.canParse(t.tracking_url)) return false
  const version = new URL(t.tracking_url).searchParams.get('content_version_id')
  for (const link of text.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
    const candidate = link.replace(/[.,!;)]+$/, '')
    if (candidate === t.tracking_url) return true
    if (version && URL.canParse(candidate)) {
      const values = new URL(candidate).searchParams.getAll('content_version_id')
      if (values.length === 1 && values[0] === version) return true
    }
  }
  return (
    !!version &&
    text.split(/\s+/).some((part) => part === 'content_version_id=' + version || part === version)
  )
}
