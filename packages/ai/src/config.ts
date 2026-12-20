import { aiErrors, EditMode, Quality, type Data } from '@ftw/contracts'

export class AiError extends Error {
  constructor(
    readonly code: keyof typeof aiErrors,
    readonly upstreamStatus?: number,
    readonly expectsJson = false,
  ) {
    super(aiErrors[code])
  }
}

export function config(kind: 'TEXT' | 'IMAGE', env: NodeJS.ProcessEnv = process.env) {
  const read = (name: string) => env['AI_' + kind + '_' + name]?.trim()
  const key = read('API_KEY') || env.OPENAI_API_KEY?.trim()
  const model = read('MODEL') || env['OPENAI_' + kind + '_MODEL']?.trim()
  if (env.AI_PROVIDER_MODE !== 'live' || !key || !model) return null
  try {
    const url = new URL(
      read('BASE_URL') || env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1',
    )
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^[-\w./:@+]{1,160}$/.test(model) ||
      /^sk-/i.test(model) ||
      model.includes('://') ||
      /(?:^|\D)(?:\d{1,3}\.){3}\d{1,3}(?:$|\D)/.test(model) ||
      [env.AI_TEXT_API_KEY, env.AI_IMAGE_API_KEY, env.OPENAI_API_KEY].some(
        (k) => k?.trim() && model.includes(k.trim()),
      )
    )
      throw Error()
    const timeout = Number(read('TIMEOUT_MS') || (kind === 'TEXT' ? 60000 : 300000))
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647) throw Error()
    const quality = Quality.nullable().parse(read('QUALITY') || null)
    const edit = EditMode.parse(read('EDIT_MODE') || 'auto')
    const format = read('RESPONSE_FORMAT') || 'b64_json'
    const output = read('OUTPUT_FORMAT'),
      background = read('BACKGROUND')
    if (
      !['b64_json', 'url'].includes(format) ||
      (output && !['png', 'jpeg', 'webp'].includes(output)) ||
      (background && !['auto', 'opaque', 'transparent'].includes(background))
    )
      throw Error()
    return {
      kind,
      key,
      model,
      timeout,
      base: url.href.replace(/\/+$/, ''),
      host: url.hostname,
      quality,
      edit,
      format,
      output,
      background,
    }
  } catch {
    throw new AiError('ai_config')
  }
}
export type Gateway = NonNullable<ReturnType<typeof config>>
export function aiStatus(env: NodeJS.ProcessEnv = process.env): Readonly<Data<'aiStatus'>> {
  function status(kind: 'TEXT' | 'IMAGE') {
    try {
      return config(kind, env)
    } catch {
      return null
    }
  }
  const text = status('TEXT'),
    image = status('IMAGE')
  function summary(c: Gateway | null) {
    const host =
      c && ['api.openai.com', 'api.openai-hk.com', 'router.yy2img.ai'].includes(c.host)
        ? c.host
        : null
    return { ready: !!c, host, model: c?.model ?? null }
  }
  return {
    mode: text || image ? 'live' : 'mock',
    text: summary(text),
    image: { ...summary(image), quality: image?.quality ?? null, edit_mode: image?.edit ?? 'auto' },
  }
}
