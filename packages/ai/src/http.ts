import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { Readable } from 'node:stream'
import { AiError, type Gateway } from './config'
export const maxImage = 20 * 1024 * 1024

export async function controlled<T>(signal: AbortSignal, work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof AiError) throw error
    throw new AiError(signal.aborted ? 'ai_timeout' : 'ai_network')
  }
}

interface Reply {
  choices?: { message?: { content?: unknown } }[]
  data?: { b64_json?: unknown; url?: unknown; revised_prompt?: unknown }[]
  usage?: Record<string, unknown>
}
export function usage(reply: Reply) {
  const counts: Record<string, number> = {}
  for (const key of [
    'input_tokens',
    'output_tokens',
    'total_tokens',
    'completion_tokens',
    'prompt_tokens',
  ]) {
    const n = reply.usage?.[key]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) counts[key] = n
  }
  return counts
}

// Slow image gateways may spend more than five minutes before sending headers.
// Keep fetch's multipart serialization but use the configured signal as the total deadline.
async function imagePost(req: Request) {
  const bytes = Buffer.from(await req.arrayBuffer())
  const send = req.url.startsWith('https:') ? https : http
  return new Promise<Response>((resolve, reject) => {
    const request = send(
      req.url,
      {
        method: 'POST',
        agent: false,
        signal: req.signal,
        headers: {
          ...Object.fromEntries(req.headers),
          'content-length': bytes.length,
          'accept-encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 500
        if (status < 200 || status > 599 || status === 204 || status === 205 || status === 304) {
          res.destroy()
          reject(new AiError('ai_invalid'))
          return
        }
        resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status }))
      },
    )
    request.on('error', reject)
    request.end(bytes)
  })
}
export async function post(
  c: Gateway,
  path: string,
  body: object,
  signal: AbortSignal,
  limit = 262144,
) {
  const form = body instanceof FormData
  const req = new Request(c.base + path, {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + c.key,
      ...(form ? {} : { 'Content-Type': 'application/json' }),
    },
    body: form ? body : JSON.stringify(body),
  })
  const res = c.kind === 'IMAGE' ? await imagePost(req) : await fetch(req)
  if (!res.ok) {
    const n = res.status
    let expectsJson = false
    if (path === '/images/edits' && (n === 400 || n === 422) && res.body) {
      // Only derive a format hint. Never propagate upstream error details.
      const reader = res.body.getReader()
      const { value } = await reader.read()
      expectsJson = /application\/json|image_url|"images"|json body/i.test(
        Buffer.from(value?.subarray(0, 4096) ?? []).toString(),
      )
      await reader.cancel()
    } else await res.body?.cancel()
    throw new AiError(
      n === 401 || n === 403
        ? 'ai_auth'
        : n === 429
          ? 'ai_rate'
          : n >= 500
            ? 'ai_gateway'
            : 'ai_rejected',
      n,
      expectsJson,
    )
  }
  const chunks: Uint8Array[] = []
  let size = 0
  if (!res.body) throw new AiError('ai_invalid')
  const reader = res.body.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw new AiError('ai_size')
    }
    chunks.push(value)
  }
  try {
    const raw = Buffer.concat(chunks).toString()
    if (c.key.length >= 8 && raw.includes(c.key)) throw Error()
    const reply: Reply = JSON.parse(raw)
    if (!reply || typeof reply !== 'object') throw Error()
    return reply
  } catch {
    throw new AiError('ai_invalid')
  }
}
