// Run pnpm compile once, then pnpm probe:ai --provider openai-hk|yy2img|custom.
// Live only. One text request, one generation, one single-reference and one multi-reference edit.
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'

const api = createRequire(new URL('../apps/api/package.json', import.meta.url))
const require = createRequire(import.meta.url)
async function main() {
  const {
    values: { provider },
  } = parseArgs({ options: { provider: { type: 'string', default: 'custom' } } })
  const hosts = new Map([
    ['openai-hk', 'api.openai-hk.com'],
    ['yy2img', 'router.yy2img.ai'],
    ['custom', ''],
  ])
  if (!hosts.has(provider)) throw Error()
  if (existsSync('.env')) process.loadEnvFile('.env')
  const env = { ...process.env }
  if (env.AI_PROVIDER_MODE !== 'live') {
    console.log('当前为离线模式，未调用接口。实时探针需要 AI_PROVIDER_MODE=live，会产生费用。')
    return
  }
  const host = hosts.get(provider)
  if (host) {
    // Never redirect an existing credential to a different host based on a CLI flag.
    const configured = new URL(
      env.AI_IMAGE_BASE_URL || env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    )
    if (configured.hostname !== host) {
      console.error('所选供应商与配置的生图网关不一致，请核对 AI_IMAGE_BASE_URL。未发送请求。')
      process.exitCode = 1
      return
    }
    env.AI_IMAGE_EDIT_MODE ||= 'auto'
    env.AI_IMAGE_QUALITY ||= 'low'
  }
  const temp = relative(process.cwd(), tmpdir())
  if (!isAbsolute(temp) && !temp.startsWith('..')) throw Error()
  const sharp = api('sharp')
  const { aiStatus, generateText, generateImage, AiError } = require('../packages/ai/dist/index.js')
  const { templates } = api('@ftw/contracts')
  const status = aiStatus(env)
  const facts = [{ key: 'material', original: '不锈钢', translation: 'Stainless steel' }]
  const run = async (label, work) => {
    const start = performance.now()
    try {
      const { usage, details } = await work()
      console.log(label, Math.round(performance.now() - start) + ' ms', usage, details)
    } catch (error) {
      console.error(
        label,
        error instanceof AiError ? error.message : '未能完成，请检查配置、图片或临时目录。',
      )
      process.exitCode = 1
      return false
    }
    return true
  }
  if (status.text.ready) {
    await run('文案', async () => {
      const { usage } = await generateText(
        templates()[0],
        [facts, 'x', 'probe', 'sample', ['sample'], 'demo'],
        env,
      )
      return { usage, details: '结构化文案校验通过' }
    })
  } else console.log('文案配置不完整或无效，已跳过。')
  if (!status.image.ready) {
    console.log('生图配置不完整或无效，已跳过。')
    if (!status.text.ready) process.exitCode = 1
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'ftw-probe-'))
  const refs = await Promise.all(
    ['#447970', '#d5ad79'].map(async (background) => ({
      mime: 'image/png',
      buffer: await sharp({ create: { width: 512, height: 512, channels: 3, background } })
        .png()
        .toBuffer(),
    })),
  )
  for (const [label, count] of [
    ['文生图', 0],
    ['单图编辑', 1],
    ['多图编辑', 2],
  ]) {
    const ok = await run(label, async () => {
      const { buffer, mime, usage } = await generateImage(
        {
          channel: 'facebook_page',
          size: '1024x1024',
          facts,
          style_note:
            'Studio photograph of a simple steel flange on a clean solid background. Use reference colors.',
          references: refs.slice(0, count),
        },
        async () => {
          throw Error()
        },
        env,
      )
      const { width, height } = await sharp(buffer, { limitInputPixels: 32000000 }).metadata()
      const name = 'sample-' + count + '.' + mime.split('/')[1]
      await writeFile(join(dir, name), buffer, { mode: 0o600 })
      return {
        usage,
        details:
          width +
          '×' +
          height +
          ' · ' +
          buffer.length +
          ' B · %TEMP%/' +
          relative(tmpdir(), dir) +
          '/' +
          name,
      }
    })
    if (!ok) break
  }
}
main().catch(() => {
  console.error('探针未完成，请先运行 pnpm compile 并核对环境变量、供应商和系统临时目录。')
  process.exitCode = 1
})
