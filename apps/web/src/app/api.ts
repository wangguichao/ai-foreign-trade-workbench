import { ErrorBody, Responses, type Content, type Data } from '@ftw/contracts'
import { reasons } from './labels'
export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly requestId: string,
    code: string,
  ) {
    super(reasons[code] || '操作未完成，请检查当前版本与权限')
  }
}
export const errorText = (error: unknown) =>
  error instanceof RequestError
    ? error.message
    : '服务连接异常，请检查网络。提交后请先查看记录再重试。'
export type Space = 'B2B' | 'B2C'
const endpoint = (port: string, path: string) =>
  (port === 'same-origin'
    ? location.origin
    : location.protocol + '//' + location.hostname + ':' + port) +
  '/v1/' +
  path
async function check(response: Response) {
  if (response.ok) return
  const failure = ErrorBody.parse(await response.json())
  if (response.status === 401 && failure.code === 'auth_required')
    window.dispatchEvent(new Event('signed-out'))
  throw new RequestError(response.status, failure.request_id, failure.code)
}
export async function downloadImage(port: string, space: Space, id: string) {
  return downloadFile(port, space, 'media/' + id + '/download', 'media-' + id.slice(0, 8) + '.png')
}
export async function downloadFile(
  port: string,
  space: Space,
  path: string,
  filename: string,
  body?: object,
) {
  const response = await fetch(endpoint(port, path), {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include',
    cache: 'no-store',
    headers: { 'x-workspace': space, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  })
  await check(response)
  saveFile(await response.blob(), filename)
}
export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
export function createApi(port: string, space: Space) {
  return async function request<Kind extends keyof typeof Responses>(
    path: string,
    kind: Kind,
    body?: object,
    key?: string,
  ): Promise<Data<Kind>> {
    const form = body instanceof FormData
    const response = await fetch(endpoint(port, path), {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: {
        'x-workspace': space,
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...(!form && body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    })
    await check(response)
    const result = await response.json()
    return Responses[kind].parse(result.data) as Data<Kind>
  }
}
export type Api = ReturnType<typeof createApi>
export const approvalBody = (content: Content) => ({
  report_id: content.report?.report_id,
  payload_hash: content.payload_hash,
  action: content.action,
  account_id: content.account_id,
})
