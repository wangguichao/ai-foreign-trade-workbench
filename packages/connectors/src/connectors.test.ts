import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { tracking } from '@ftw/contracts'
import {
  connectorStatus,
  createConnector,
  destinationDigest,
  socialChannels,
  type Remote,
  type Target,
  type Receipt,
} from './index'

const binary = Buffer.from([0, 255, 10, 127, 2, 0, 0])
function target(channel: 'facebook_page' | 'x', withPhoto = true): Target {
  const tracking_url = tracking(channel, 'demo', 'p', 'cv_18', 'https://shop.test/p/')
  const common = {
    tracking_url,
    locale: 'en',
    images: withPhoto ? ['image'] : [],
    alt_text: [],
    references: [],
  }
  const text = 'test ' + tracking_url
  return {
    channel,
    attempt_id: randomUUID(),
    account_id: 'account',
    payload_hash: 'digest',
    tracking_url,
    action: 'publish',
    scenario: 'ok',
    payload:
      channel === 'x'
        ? { ...common, channel, text, hashtags: [], weighted_length: 28 }
        : {
            ...common,
            channel,
            message: text,
            link: tracking_url,
            photo: 'image',
            caption: 'title',
          },
    media: withPhoto ? [{ buffer: binary, mime: 'image/png', filename: 'demo.png' }] : [],
  }
}
const unused: Remote = {
  async write() {
    assert.fail()
  },
  async read() {
    assert.fail()
  },
}
type Call = { method: string; url: string; auth: string; type: string; bytes: Buffer }
async function stub(t: TestContext) {
  const calls: Call[] = []
  const replies: { status: number; data: object; hang: boolean }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push({
      method: req.method!,
      url: req.url!,
      auth: req.headers.authorization!,
      type: req.headers['content-type']!,
      bytes: Buffer.concat(chunks),
    })
    const reply = replies.shift()
    if (!reply) return void res.writeHead(500).end()
    if (reply.hang) return
    res
      .writeHead(reply.status, { 'content-type': 'application/json' })
      .end(JSON.stringify(typeof reply.data === 'function' ? reply.data() : reply.data))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const env = {
    CHANNEL_PUBLISH_MODE: 'live',
    FACEBOOK_GRAPH_BASE_URL: base + '/v22.0',
    FACEBOOK_PAGE_ID: '123',
    FACEBOOK_PAGE_ACCESS_TOKEN: randomUUID(),
    X_API_BASE_URL: base,
    X_UPLOAD_BASE_URL: base,
    X_OAUTH2_ACCESS_TOKEN: randomUUID(),
    FACEBOOK_TIMEOUT_MS: '350',
    X_TIMEOUT_MS: '350',
  }
  return {
    calls,
    base,
    env,
    reply(data: object, status = 200, hang = false) {
      replies.push({ status, data, hang })
    },
  }
}
async function form(call: Call, field: string) {
  const data = await new Response(new Uint8Array(call.bytes), {
    headers: { 'content-type': call.type },
  }).formData()
  const file = data.get(field)
  assert(file instanceof File)
  assert.equal(file.type, 'image/png')
  assert.equal(file.name, 'demo.png')
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), binary)
  return data
}
test('Facebook Page • binary, feed, auth, timeout, exact and unique recovery', async (t) => {
  const { env, reply, calls } = await stub(t)
  const connector = createConnector(unused, env)
  const photo = target('facebook_page'),
    feed = target('facebook_page', false)
  assert.deepEqual(connector.capabilities('facebook_page'), { publish: true, lookup: true })
  reply({ id: 'photo', post_id: '123_4' })
  const result = await connector.submit(photo)
  assert(typeof result === 'object')
  assert.equal(result.receipt_ref, 'fb:123_4')
  assert.equal(result.external_url, 'https://www.facebook.com/123_4')
  assert.equal(calls[0].url, '/v22.0/123/photos')
  const data = await form(calls[0], 'source')
  assert.equal(data.get('caption'), 'test ' + photo.tracking_url)
  assert.equal(data.get('published'), 'true')
  reply({ id: '123_5' })
  assert.equal(((await connector.submit(feed)) as Receipt).external_post_id, '123_5')
  assert.equal(calls[1].url, '/v22.0/123/feed')
  assert.deepEqual(JSON.parse(calls[1].bytes.toString()), {
    message: 'test ' + feed.tracking_url,
    link: feed.tracking_url,
  })
  for (const [status, code] of [
    [401, 0],
    [400, 190],
    [400, 200],
    [400, 10],
    [403, 0],
  ]) {
    reply({ error: { code } }, status)
    assert.equal(await connector.submit(feed), 'unauthorized')
  }
  reply({}, 200, true)
  assert.equal(await connector.submit(photo), 'timeout')
  const record = {
    id: '123_6',
    message: photo.tracking_url,
    permalink_url: 'https://www.facebook.com/123/posts/6',
  }
  reply({ data: [{ ...record, id: 'other', message: photo.tracking_url + '0' }, record] })
  const found = await connector.lookup(photo)
  assert.equal(found?.external_url, record.permalink_url)
  assert.equal(found?.external_post_id, '123_6')
  assert.equal(
    calls.at(-1)?.url,
    '/v22.0/123/published_posts?fields=id,message,permalink_url,created_time&limit=25',
  )
  reply({ data: [record, { ...record, id: 'duplicate' }] })
  assert.equal(await connector.lookup(photo), null)
  for (const call of calls) {
    assert.equal(call.auth, 'Bearer ' + env.FACEBOOK_PAGE_ACCESS_TOKEN)
    assert(!call.url.includes(env.FACEBOOK_PAGE_ACCESS_TOKEN) && !call.url.includes('access_token'))
  }
})
test('X • OAuth 1.0a signs the endpoint and query only, binary v1.1 upload then v2 post', async (t) => {
  const { env, base, reply, calls } = await stub(t)
  const auth = {
    ...env,
    X_API_KEY: randomUUID(),
    X_API_SECRET: randomUUID() + '&',
    X_ACCESS_TOKEN: randomUUID(),
    X_ACCESS_TOKEN_SECRET: randomUUID() + '/',
    X_USER_ID: '42',
  }
  const connector = createConnector(unused, auth)
  assert.equal(connectorStatus(auth).x.auth_mode, 'oauth1')
  reply({ media_id_string: '1234567890123456789' })
  reply({ data: { id: '456' } })
  const tweet = target('x')
  const result = await connector.submit(tweet)
  assert(typeof result === 'object')
  assert.equal(result.external_url, 'https://x.com/i/status/456')
  await form(calls[0], 'media')
  assert.equal(calls[0].url, '/1.1/media/upload.json')
  assert.equal(calls[1].url, '/2/tweets')
  assert.deepEqual(JSON.parse(calls[1].bytes.toString()), {
    text: 'test ' + tweet.tracking_url,
    media: { media_ids: ['1234567890123456789'] },
  })
  reply({ data: [] })
  assert.equal(await connector.lookup(tweet), null)
  assert.equal(calls[2].url, '/2/users/42/tweets?max_results=20&tweet.fields=entities,text')
  const nonces = new Set()
  for (const call of calls) {
    assert.match(call.auth, /^OAuth /)
    const params = Object.fromEntries(
      [...call.auth.matchAll(/(oauth_\w+)="([^"]+)"/g)].map((m) => [
        m[1],
        decodeURIComponent(m[2]),
      ]),
    )
    assert.equal(params.oauth_signature_method, 'HMAC-SHA1')
    assert.equal(params.oauth_consumer_key, auth.X_API_KEY)
    assert.equal(params.oauth_token, auth.X_ACCESS_TOKEN)
    nonces.add(params.oauth_nonce)
    const { oauth_signature, ...fields } = params
    const url = new URL(base + call.url)
    const normalized = [...Object.entries(fields), ...url.searchParams]
      .map(([k, v]) => k + '=' + encodeURIComponent(v))
      .sort()
      .join('&')
    const input = [call.method, base + url.pathname, normalized].map(encodeURIComponent).join('&')
    const key = [auth.X_API_SECRET, auth.X_ACCESS_TOKEN_SECRET].map(encodeURIComponent).join('&')
    assert.equal(oauth_signature, createHmac('sha1', key).update(input).digest('base64'))
  }
  assert.equal(nonces.size, 3)
})
test('X • OAuth 2.0, failed upload stops, timeout and t.co recovery with cached identity', async (t) => {
  const { env, reply, calls } = await stub(t)
  const connector = createConnector(unused, env)
  const tweet = target('x')
  reply({ data: { id: '789' } })
  reply({ data: { id: '888' } })
  const result = await connector.submit(tweet)
  assert(typeof result === 'object')
  assert.equal(result.receipt_ref, 'x:888')
  assert.equal(calls[0].url, '/2/media/upload')
  assert.deepEqual(JSON.parse(calls[0].bytes.toString()), {
    media: binary.toString('base64'),
    media_category: 'tweet_image',
  })
  assert.deepEqual(JSON.parse(calls[1].bytes.toString()).media.media_ids, ['789'])
  reply({}, 401)
  assert.equal(await connector.submit(tweet), 'unauthorized')
  assert.equal(calls.length, 3)
  for (const status of [429, 503, 200]) {
    reply({}, status, status === 200)
    assert.equal(await connector.submit(target('x', false)), 'timeout')
  }
  reply({ data: { id: '22' } })
  for (const key of ['expanded_url', 'unwound_url']) {
    reply({
      data: [
        {
          id: '99',
          text: 'test https://t.co/a',
          entities: { urls: [{ [key]: tweet.tracking_url }] },
        },
      ],
    })
    assert.equal((await connector.lookup(tweet))?.external_post_id, '99')
  }
  assert.equal(calls.filter((c) => c.url === '/2/users/me').length, 1)
  assert.equal(calls.at(-1)?.url, '/2/users/22/tweets?max_results=20&tweet.fields=entities,text')
  for (const call of calls) assert.equal(call.auth, 'Bearer ' + env.X_OAUTH2_ACCESS_TOKEN)
})
test('X • 401 rotates once, reuses the new pair and keeps the queue bound to user and client', async (t) => {
  const { env, reply, calls } = await stub(t)
  const config = {
    ...env,
    X_USER_ID: '42',
    X_OAUTH2_CLIENT_ID: randomUUID(),
    X_OAUTH2_CLIENT_SECRET: randomUUID(),
    X_OAUTH2_REFRESH_TOKEN: randomUUID() + '+/=',
  }
  const access = randomUUID()
  const refresh = randomUUID()
  const digest = destinationDigest('x', config)
  assert.equal(digest, destinationDigest('x', { ...config, X_OAUTH2_ACCESS_TOKEN: access }))
  assert.notEqual(digest, destinationDigest('x', { ...config, X_USER_ID: '43' }))
  assert.notEqual(digest, destinationDigest('x', { ...config, X_OAUTH2_CLIENT_ID: randomUUID() }))
  const x = socialChannels(config).x
  const me = { data: { id: '42' } }
  reply({}, 401)
  reply({ access_token: access, refresh_token: refresh, expires_in: 7200 })
  reply(me)
  assert.equal((await x.identity())?.id, '42')
  assert.deepEqual(
    calls.map((c) => c.url),
    ['/2/users/me', '/2/oauth2/token', '/2/users/me'],
  )
  const token = calls[1]
  assert.equal(token.method, 'POST')
  assert.match(token.type, /^application\/x-www-form-urlencoded/)
  assert(
    token.auth ===
      'Basic ' +
        Buffer.from(config.X_OAUTH2_CLIENT_ID + ':' + config.X_OAUTH2_CLIENT_SECRET).toString(
          'base64',
        ),
  )
  const form = new URLSearchParams(token.bytes.toString())
  assert.equal(form.get('grant_type'), 'refresh_token')
  assert(form.get('client_id') === config.X_OAUTH2_CLIENT_ID)
  assert(form.get('refresh_token') === config.X_OAUTH2_REFRESH_TOKEN)
  assert(calls[0].auth === 'Bearer ' + env.X_OAUTH2_ACCESS_TOKEN)
  assert(calls[2].auth === 'Bearer ' + access)
  reply({}, 403)
  assert.equal(await x.submit(target('x')), 'x_media_scope_missing')
  assert(calls[3].auth === 'Bearer ' + access)
  assert.equal(calls.length, 4)
  reply({}, 401)
  assert.equal(await x.submit(target('x', false)), 'unauthorized')
  assert.equal(calls[4].url, '/2/tweets')
  assert.equal(calls.length, 5)
  reply({}, 401)
  reply({ access_token: randomUUID(), expires_in: 7200 })
  reply({}, 401)
  assert.equal(await x.identity(), null)
  assert(new URLSearchParams(calls[6].bytes.toString()).get('refresh_token') === refresh)
  assert.equal(calls.length, 8)
})
test('X • verify an unknown expiry before a text post, never replay the post', async (t) => {
  const { env, reply, calls } = await stub(t)
  const config = { ...env, X_OAUTH2_CLIENT_ID: randomUUID(), X_OAUTH2_REFRESH_TOKEN: randomUUID() }
  const access = randomUUID()
  reply({}, 401)
  reply({ access_token: access, refresh_token: randomUUID(), expires_in: 7200 })
  reply({ data: { id: '42' } })
  reply({}, 401)
  assert.equal(await socialChannels(config).x.submit(target('x', false)), 'unauthorized')
  assert.deepEqual(
    calls.map((c) => c.url),
    ['/2/users/me', '/2/oauth2/token', '/2/users/me', '/2/tweets'],
  )
  assert(calls.at(-1)?.auth === 'Bearer ' + access)
})
test('X • concurrent cold start and early renewal share one exchange each', async (t) => {
  const { env, reply, calls } = await stub(t)
  const config = {
    ...env,
    X_OAUTH2_ACCESS_TOKEN: '',
    X_OAUTH2_CLIENT_ID: randomUUID(),
    X_OAUTH2_REFRESH_TOKEN: randomUUID(),
  }
  assert.equal(connectorStatus(config).x.ready, true)
  for (const seconds of [240, 7200]) {
    const access = randomUUID()
    reply({ access_token: access, expires_in: seconds })
    reply({ data: { id: '42' } })
    reply({ data: { id: '42' } })
    const results = await Promise.all([
      socialChannels(config).x.identity(),
      socialChannels(config).x.identity(),
    ])
    assert(results.every((r) => r?.id === '42'))
    assert(calls.slice(-2).every((c) => c.auth === 'Bearer ' + access))
  }
  const exchanges = calls.filter((c) => c.url === '/2/oauth2/token')
  assert.equal(exchanges.length, 2)
  assert(
    exchanges.every(
      (c) =>
        !c.auth &&
        new URLSearchParams(c.bytes.toString()).get('refresh_token') ===
          config.X_OAUTH2_REFRESH_TOKEN,
    ),
  )
})
test('router • offline by default, live fails closed, status exposes no credentials', async (t) => {
  const { env, calls } = await stub(t)
  const tweet = target('x')
  let stored: Receipt | null = null
  const offline = createConnector(
    {
      async write(r) {
        stored = r
      },
      async read() {
        return stored
      },
    },
    { ...env, CHANNEL_PUBLISH_MODE: undefined },
  )
  assert.equal(await offline.submit({ ...tweet, scenario: 'timeout_then_reconcile' }), 'timeout')
  assert.equal((await offline.lookup(tweet))?.receipt_ref, 'mock-' + tweet.attempt_id)
  assert.deepEqual(connectorStatus(env), {
    mode: 'live',
    facebook_page: { ready: true },
    x: { ready: true, auth_mode: 'oauth2' },
    wordpress: { ready: false },
  })
  const live = createConnector(unused, env)
  const wp: Target = { ...tweet, channel: 'wordpress' }
  assert.deepEqual(live.capabilities('wordpress'), { publish: false, lookup: false })
  assert.equal(await live.submit(wp), 'unauthorized')
  assert.equal(await live.lookup(wp), null)
  assert.equal(await live.submit({ ...tweet, channel: 'facebook_page' }), 'unauthorized')
  assert.equal(await live.submit({ ...tweet, payload: undefined }), 'unauthorized')
  const missing = createConnector(unused, {
    ...env,
    X_API_BASE_URL: 'http://example.invalid',
    FACEBOOK_PAGE_ACCESS_TOKEN: '',
  })
  assert.equal(await missing.submit(tweet), 'unauthorized')
  assert.equal(await missing.submit(target('facebook_page')), 'unauthorized')
  assert.equal(calls.length, 0)
})
test('probe • live defaults to GET only and explicit single demo requires live', async (t) => {
  const { env, calls, reply } = await stub(t)
  const probe = async (mode: string, args: string[] = []) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [resolve(__dirname, '../../../scripts/probe-social.mjs'), ...args],
      {
        cwd: __dirname,
        env: { ...env, CHANNEL_PUBLISH_MODE: mode, SystemRoot: process.env.SystemRoot },
      },
    )
    assert(
      !stdout.includes(env.X_OAUTH2_ACCESS_TOKEN) &&
        !stdout.includes(env.FACEBOOK_PAGE_ACCESS_TOKEN),
    )
  }
  await probe('mock', ['--confirm-live-post'])
  assert.equal(calls.length, 0)
  reply({ id: '123', name: 'demo' })
  reply({ data: { id: '12', name: 'test' } })
  await probe('live')
  assert.deepEqual(
    calls.map((c) => [c.method, c.url]),
    [
      ['GET', '/v22.0/123?fields=id,name'],
      ['GET', '/2/users/me'],
    ],
  )
  reply({ id: '123', name: 'demo' })
  reply({ post_id: '123_1' })
  reply(() => ({ data: [{ id: '123_1', message: JSON.parse(calls[3].bytes.toString()).message }] }))
  await probe('live', ['--channel', 'facebook_page', '--confirm-live-post'])
  assert.deepEqual(
    calls.slice(2).map((c) => c.method),
    ['GET', 'POST', 'GET'],
  )
  assert.match(JSON.parse(calls[3].bytes.toString()).message, /^\[DEMO\]/)
})
