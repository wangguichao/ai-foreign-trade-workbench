import { ImageSize, Quality, type VisualRequest } from '@ftw/contracts'
import { config, AiError, type Gateway } from './config'
import { sensitive, type Context } from './mock'
import { controlled, post, maxImage, usage } from './http'
import { download } from './download'

export type ImageInput = Pick<VisualRequest, 'size' | 'quality' | 'style_note' | 'channel'> & {
  facts: Context
  references: { buffer: Buffer; mime: string }[]
}
type Edit = Gateway['edit'] | 'generate'
function editModes(c: Gateway, images: number): Edit[] {
  if (!images) return ['generate']
  if (c.edit !== 'auto') return [c.edit]
  if (c.host.includes('openai-hk')) return ['multipart_array', 'multipart_single']
  return ['multipart_single', 'multipart_array']
}
function request(c: Gateway, input: ImageInput, mode: Edit) {
  const { references, channel, facts, style_note, size } = input
  const quality = input.quality ?? c.quality
  const prompt =
    'Create one clean product marketing image for ' +
    channel +
    '. Preserve geometry, holes, materials and proportions. No added parts, logos, text, labels or certifications. Use only the following data: ' +
    JSON.stringify({ facts, style_note })
  const fields = {
    model: c.model,
    n: 1,
    size,
    response_format: c.format,
    ...(quality && { quality }),
    ...(c.output && { output_format: c.output }),
    ...(c.background && { background: c.background }),
  }
  const images = () =>
    references.map((r) => ({
      image_url: 'data:' + r.mime + ';base64,' + r.buffer.toString('base64'),
    }))
  if (mode === 'generate') return { path: '/images/generations', body: { ...fields, prompt } }
  const path = '/images/edits'
  if (mode === 'json_images') return { path, body: { ...fields, prompt, images: images() } }
  if (mode === 'chat_completions')
    return {
      path: '/chat/completions',
      body: {
        ...fields,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              ...images().map((i) => ({ type: 'image_url', image_url: { url: i.image_url } })),
            ],
          },
        ],
      },
    }
  const body = new FormData()
  for (const [key, value] of Object.entries({ ...fields, prompt })) body.set(key, String(value))
  references.forEach(({ buffer, mime }, i) =>
    body.append(
      mode === 'multipart_array' ? 'image[]' : 'image',
      new Blob([new Uint8Array(buffer)], { type: mime }),
      'ref-' + i + '.' + mime.split('/')[1],
    ),
  )
  return { path, body }
}

function decode(value: string) {
  const raw = value.replace(/^data:image\/[^;]+;base64,/i, '').replace(/\s/g, '')
  if (!raw || raw.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw))
    throw new AiError('ai_invalid')
  const buffer = Buffer.from(raw, 'base64')
  if (buffer.length > maxImage) throw new AiError('ai_size')
  return buffer
}
function mimeOf(b: Buffer) {
  const sig = b.subarray(0, 12).toString('hex')
  if (sig.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (sig.startsWith('ffd8ff')) return 'image/jpeg'
  if (sig.startsWith('52494646') && sig.endsWith('57454250')) return 'image/webp'
  throw new AiError('ai_invalid')
}

export async function generateImage(
  input: ImageInput,
  renderMock: (input: ImageInput) => Promise<Buffer>,
  env = process.env,
  options: { allowTestLoopback?: boolean } = {},
) {
  if (
    !ImageSize.safeParse(input.size).success ||
    !Quality.optional().safeParse(input.quality).success
  )
    throw new AiError('ai_config')
  if (sensitive.test(input.style_note ?? '')) throw new AiError('ai_sensitive')
  const c = config('IMAGE', env)
  if (!c)
    return {
      buffer: await renderMock(input),
      mime: 'image/png',
      model: 'mock',
      live: false,
      usage: {},
      revised_prompt: null,
    }
  const signal = AbortSignal.timeout(c.timeout)
  return controlled(signal, async () => {
    const modes = editModes(c, input.references.length)
    for (const [index, mode] of modes.entries()) {
      const { path, body } = request(c, input, mode)
      let reply
      try {
        reply = await post(c, path, body, signal, 30 * 1024 * 1024)
      } catch (e) {
        if (
          index === 0 &&
          modes.length > 1 &&
          e instanceof AiError &&
          [400, 422].includes(e.upstreamStatus ?? 0)
        ) {
          if (e.expectsJson) modes[1] = 'json_images'
          continue
        }
        throw e
      }
      const data = reply.data?.[0]
      const chat = reply.choices?.[0]?.message?.content
      const src =
        typeof chat === 'string'
          ? (chat.match(/!\[[^\]]*\]\(([^)\s]+)\)/)?.[1] ??
            chat.match(/data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/i)?.[0])
          : undefined
      const b64 = data?.b64_json ?? (src?.startsWith('data:') ? src : undefined)
      const url = data?.url ?? src
      const buffer =
        typeof b64 === 'string'
          ? decode(b64)
          : typeof url === 'string'
            ? await download(url, signal, options.allowTestLoopback)
            : null
      if (!buffer) throw new AiError('ai_invalid')
      return {
        buffer,
        mime: mimeOf(buffer),
        model: c.model,
        live: true,
        usage: usage(reply),
        revised_prompt: typeof data?.revised_prompt === 'string' ? data.revised_prompt : null,
      }
    }
    throw new AiError('ai_invalid')
  })
}
