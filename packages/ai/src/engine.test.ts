import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { templates } from '@ftw/contracts'
import { AiError, aiStatus, generateImage, generateText, sanitize, type ImageInput } from './index'

test('本机网关 • 独立文案与配图、授权头隔离、格式回退和临时图片', async (t) => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  )
  const b64 = png.toString('base64')
  const uri = 'data:image/png;base64,' + b64
  const textKey = randomUUID(),
    imageKey = randomUUID()
  const calls: { path: string; body: string; authorized: boolean }[] = []
  let response: unknown,
    status = 200
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const path = req.url!,
      body = Buffer.concat(chunks).toString()
    const authorized =
      req.headers.authorization === 'Bearer ' + (body.includes('copy-model') ? textKey : imageKey)
    calls.push({ path, body, authorized })
    if (path === '/temporary') {
      assert.equal(req.headers.authorization, undefined)
      res.end(png)
    } else {
      res.statusCode = status
      status = 200
      res.end(JSON.stringify(response))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const env: NodeJS.ProcessEnv = {
    AI_PROVIDER_MODE: 'live',
    OPENAI_API_KEY: textKey,
    OPENAI_TEXT_MODEL: 'copy-model',
    OPENAI_BASE_URL: base + '/v1/',
    AI_IMAGE_BASE_URL: base + '/image/v1/',
    AI_IMAGE_MODEL: 'image-model',
    AI_IMAGE_API_KEY: imageKey,
    AI_IMAGE_QUALITY: 'low',
  }
  assert(!JSON.stringify(aiStatus(env)).includes(textKey))
  assert(!JSON.stringify(aiStatus(env)).includes(imageKey))
  const pack = templates()[0]
  const fact = {
    allowed: true,
    verification: 'verified' as const,
    source_ref: 'hidden-source',
    value: 'steel',
  }
  const facts = sanitize({ material: fact, units_per_pack: { ...fact, value: 'secret' } }, pack)
  const copy = (config = env) =>
    generateText(pack, [facts, 'x', 'demo', 'v1', ['photo'], 'demo'], config)
  const image: ImageInput = {
    channel: 'x',
    facts,
    references: [
      { mime: 'image/png', buffer: png },
      { mime: 'image/png', buffer: png },
    ],
    size: '1280x720',
  }
  const draw = (mode = 'auto', format = 'b64_json', input = image, local = false) =>
    generateImage(
      input,
      async () => png,
      { ...env, AI_IMAGE_EDIT_MODE: mode, AI_IMAGE_RESPONSE_FORMAT: format },
      { allowTestLoopback: local },
    )
  const last = () => calls.at(-1)!
  assert.equal((await copy({ ...env, AI_PROVIDER_MODE: 'mock' })).live, false)
  assert.equal((await copy({ ...env, OPENAI_API_KEY: '' })).live, false)
  assert.equal(
    (await generateImage(image, async () => png, { AI_PROVIDER_MODE: 'live' })).live,
    false,
  )
  assert.equal(calls.length, 0)
  const chat = (content: string) => ({
    choices: [{ message: { content } }],
    usage: { total_tokens: 21, private: 'x' },
  })
  const valid = JSON.stringify({
    title: 'Demo',
    body: 'Steel',
    channel: 'email',
    tracking_url: 'bad',
    images: ['bad'],
    references: ['private'],
  })
  for (const value of [valid, '```json\n' + valid + '\n```']) {
    response = chat(value)
    const { payload, usage } = await copy()
    assert.equal(last().path, '/v1/chat/completions')
    assert(last().authorized)
    assert(!/secret|hidden-source|photo/.test(last().body))
    assert.equal(JSON.parse(last().body).response_format.type, 'json_object')
    assert.equal(payload.channel, 'x')
    assert.deepEqual(payload.references, ['material'])
    assert.deepEqual(payload.images, ['photo'])
    assert.equal(payload.text, 'Steel\n' + payload.tracking_url)
    assert.deepEqual(usage, { total_tokens: 21 })
  }
  for (const [code, error] of [
    [200, 'ai_invalid'],
    [401, 'ai_auth'],
    [429, 'ai_rate'],
    [503, 'ai_gateway'],
  ] as const) {
    status = code
    response = chat(code === 200 ? '{invalid json' : 'invalid Bearer ' + textKey)
    await assert.rejects(
      copy(),
      (e) => e instanceof AiError && e.code === error && !String(e).includes(textKey),
    )
  }
  response = { data: [{ b64_json: uri }] }
  assert.deepEqual((await draw('multipart_array')).buffer, png)
  assert.equal(last().path, '/image/v1/images/edits')
  assert(last().authorized)
  assert.equal(last().body.split('name="image[]"').length, 3)
  assert.match(last().body, /name="quality"\s+low/)
  response = { data: [{ b64_json: b64 }] }
  await draw('multipart_single')
  assert.match(last().body, /name="response_format"\s+b64_json/)
  assert.equal(last().body.split('name="image"').length, 3)
  await draw('json_images')
  assert.deepEqual(JSON.parse(last().body).images, [{ image_url: uri }, { image_url: uri }])
  const before = calls.length
  status = 400
  await draw()
  assert.equal(calls.length, before + 2)
  assert.match(calls[before].body, /name="image"/)
  assert.match(last().body, /name="image\[\]"/)
  status = 422
  response = { error: 'expected image_url', data: [{ b64_json: b64 }] }
  await draw()
  assert.equal(JSON.parse(last().body).images.length, 2)
  const url = base + '/temporary'
  response = { data: [{ url }] }
  assert.deepEqual((await draw('auto', 'url', { ...image, references: [] }, true)).buffer, png)
  assert.equal(calls.at(-2)?.path, '/image/v1/images/generations')
  assert.equal(JSON.parse(calls.at(-2)!.body).response_format, 'url')
  assert.equal(last().path, '/temporary')
  response = chat('![image](' + url + ')')
  await draw('chat_completions', 'url', image, true)
  assert.equal(JSON.parse(calls.at(-2)!.body).messages[0].content[2].image_url.url, uri)
  response = chat(uri)
  assert.deepEqual((await draw('chat_completions')).buffer, png)
  for (const blocked of [
    url,
    'https://[::1]/',
    'https://[::ffff:7f00:1]/',
    'https://[fc00::]/',
    'https://' + [10, 0, 0, 1].join('.') + '/',
  ]) {
    response = { data: [{ url: blocked }] }
    await assert.rejects(draw(), { code: 'ai_url' })
  }
})
