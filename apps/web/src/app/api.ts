import { ErrorBody, Responses, type Content, type Data, type Role } from '@ftw/contracts'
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
export function createApi(port: string, space: Space, role: Role) {
  return async function request<Kind extends keyof typeof Responses>(
    path: string,
    kind: Kind,
    body?: object,
    key?: string,
  ): Promise<Data<Kind>> {
    const form = body instanceof FormData
    const response = await fetch(
      location.protocol + '//' + location.hostname + ':' + port + '/v1/' + path,
      {
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        headers: {
          'x-demo-role': encodeURIComponent(role),
          'x-workspace': space,
          ...(key ? { 'Idempotency-Key': key } : {}),
          ...(!form && body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: form ? body : body ? JSON.stringify(body) : undefined,
      },
    )
    const result = await response.json()
    if (!response.ok) {
      const failure = ErrorBody.parse(result)
      throw new RequestError(response.status, failure.request_id, failure.code)
    }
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
