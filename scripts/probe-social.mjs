// pnpm compile && pnpm probe:social [--channel x|facebook_page] [--confirm-live-post]
// Even an identity GET may rotate a single-use X refresh token. Use the worker's
// migrated database and encryption key. Memory-only rotations die with this process.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'

async function main() {
  const { values } = parseArgs({
    options: {
      channel: { type: 'string' },
      'confirm-live-post': { type: 'boolean', default: false },
    },
  })
  if (existsSync('.env')) process.loadEnvFile('.env')
  if (process.env.CHANNEL_PUBLISH_MODE !== 'live') {
    console.log('模拟模式，未发起请求。')
    return
  }
  const require = createRequire(import.meta.url)
  const { socialChannels, connectorStatus } = require('../packages/connectors/dist/index.js')
  const status = connectorStatus()
  const selected = ['facebook_page', 'x'].filter(
    (k) => status[k].ready && (!values.channel || values.channel === k),
  )
  const post = values['confirm-live-post']
  if (!selected.length || (post && selected.length !== 1)) {
    console.error(
      '请核对配置。发帖探针只能选择一个已配置渠道，使用 --channel x 或 --channel facebook_page。',
    )
    process.exitCode = 1
    return
  }
  const rotating =
    selected.includes('x') &&
    status.x.auth_mode === 'oauth2' &&
    !!process.env.X_OAUTH2_CLIENT_ID &&
    !!process.env.X_OAUTH2_REFRESH_TOKEN
  let db
  try {
    let store
    if (rotating && process.env.DATABASE_URL) {
      const { database, oauthTokenStore } = require('../packages/persistence/dist/index.js')
      db = database()
      store = oauthTokenStore(db)
    } else if (rotating) {
      console.warn('未配置 DATABASE_URL，X 刷新令牌若发生轮换，退出后将丢失。')
    }
    const routes = socialChannels(process.env, store)
    await probe(selected, routes, post, rotating)
  } finally {
    await db?.close()
  }
}
async function probe(selected, routes, post, rotating) {
  const { tracking } = createRequire(import.meta.url)('../packages/contracts/dist/index.js')
  for (const channel of selected) {
    const start = Date.now()
    const route = routes[channel]
    const account = await route.identity()
    if (!account) {
      console.error(channel, '账号读取失败', Date.now() - start, 'ms')
      process.exitCode = 1
      continue
    }
    const name = String(account.name ?? '')
      .replace(/[\p{C}]/gu, '')
      .slice(0, 120)
    const label = [account.id, name].join(' ')
    const sensitive =
      (channel === 'x' && rotating) ||
      Object.entries(process.env).some(
        ([key, value]) =>
          /^(TOKEN_ENCRYPTION_KEY|(X_|FACEBOOK_).*(TOKEN|SECRET|API_KEY))$/.test(key) &&
          value &&
          label.includes(value),
      )
    console.log(channel, sensitive ? '账号信息已隐藏' : label, Date.now() - start, 'ms')
    if (!post) continue
    const version = randomUUID()
    const url = tracking(channel, 'demo', 'probe', version)
    const text = '[DEMO] Social publishing test\n' + url
    const payload = {
      channel,
      tracking_url: url,
      images: [],
      alt_text: [],
      references: [],
      locale: 'en',
      ...(channel === 'x'
        ? { text, hashtags: [], weighted_length: 55 }
        : { message: text, link: url, caption: text, photo: 'demo' }),
    }
    const target = {
      channel,
      attempt_id: version,
      account_id: account.id,
      payload_hash: version,
      tracking_url: url,
      action: 'publish',
      scenario: 'ok',
      payload,
    }
    const submitted = await route.submit(target)
    const found = await route.lookup(target)
    if (
      found &&
      (submitted === 'timeout' || found.external_post_id === submitted.external_post_id)
    ) {
      console.log(channel, '已查证 [DEMO] 回执', Date.now() - start, 'ms')
    } else {
      console.error(channel, '回执未确认，请人工核查，勿重复发帖。')
      process.exitCode = 1
    }
  }
}
main().catch(() => {
  console.error('探针未完成，请核对参数、编译结果与账号配置。已尝试发帖时请先核查平台记录。')
  process.exitCode = 1
})
