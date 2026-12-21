import { useId, useState } from 'react'
import { Channel, Quality, type VisualRequest } from '@ftw/contracts'
import { Icon } from './icons'
import { ReviewNotice } from './media-gallery'
import { usePreview } from './use-preview'
import { channels } from './labels'
import { kind, type Media } from './photo-viewer'
import { usable, type Workspace } from './use-workspace'

export const scenes = [
  [
    '工业纯白棚拍',
    '白底柔光，展示轮廓',
    'White seamless studio, soft reflections.',
    '#eef2f5',
    '#b9cbd3',
  ],
  [
    '海外汽修 / 车间实景',
    '汽修工位，展示用途',
    'Modern auto workshop bench, daylight.',
    '#a6d2dc',
    '#375667',
  ],
  [
    '深色高级质感',
    '侧逆光，突出工艺',
    'Slate plinth with sculpted rim light.',
    '#324252',
    '#0b121d',
  ],
  [
    '跨境出海 / 仓储质感',
    '出口仓景，适合官网',
    'Soft-focus export warehouse, B2B hero.',
    '#e3d7bf',
    '#947254',
  ],
]
const sizes = [
  ['1024x1024', '1:1'],
  ['1536x1024', '3:2'],
  ['1280x720', '16:9'],
  ['auto', '跟随原图'],
] as const
const inspirations = ['户外自然光实拍', '展台专业布光', '微距金属质感', '极简浅灰商拍']
const promptLimit = 500

// Stylized studio swatches, independent of the selected SKU.
function SceneArt({ index }: { index: number }) {
  const id = useId()
  const fill = (name: string) => 'url(#' + id + name + ')'
  const [, , , sky, floor] = scenes[index]
  return (
    <svg
      className="scene-art"
      viewBox="0 0 160 80"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={id + 'bg'} x2="0.25" y2="1">
          <stop stopColor={sky} />
          <stop offset=".7" stopColor={floor} />
          <stop offset="1" stopColor={sky} />
        </linearGradient>
        <linearGradient id={id + 'steel'}>
          {['#506273', '#eef6fb', '#899cad', '#293845', '#92afbc', '#eafaff', '#344954'].map(
            (c, i) => (
              <stop key={c} offset={i / 6} stopColor={c} />
            ),
          )}
        </linearGradient>
        <linearGradient id={id + 'top'} x2=".35" y2="1">
          <stop stopColor="#fafcfc" />
          <stop offset=".68" stopColor="#93a7b8" />
          <stop offset="1" stopColor="#f5fdff" />
        </linearGradient>
        <filter id={id + 'blur'}>
          <feGaussianBlur stdDeviation="1.5" />
        </filter>
      </defs>
      <rect width="160" height="80" fill={fill('bg')} />
      {index === 0 && <path d="M0 63L90 38l70 14v28H0" fill="#fff" opacity=".54" />}
      {index === 1 && (
        <g filter={fill('blur')}>
          <path fill="#d8f5ff" d="M3 5h154v20H3z" />
          <path stroke="#395767" strokeWidth="4" d="M25 0v48m30-48v32m60-32v40m22-40v55" />
          <path fill="#bd5c34" d="M4 33h34v22H4z" />
          <path stroke="#162e3e" strokeWidth="3" d="M6 38h28M6 44h28m87-11h37m-35 9h37" />
          <path fill="#9aa6a7" d="M0 54l160-10v36H0z" />
        </g>
      )}
      {index === 2 && (
        <>
          <path stroke="#acdbc9" strokeWidth="1.5" d="M0 53L44 0m68 42 36-42" />
          <path fill="#1a2733" stroke="#586776" d="M8 62l80-22 66 10-83 24z" />
          <path fill="#0c1721" d="M8 63l64 12 82-24v29H8z" />
        </>
      )}
      {index === 3 && (
        <g filter={fill('blur')}>
          <path fill="#fff6d8" d="M60 0h47v55H60z" />
          {[0, 1].map((n) => (
            <g key={n} transform={n ? 'translate(160 0) scale(-1 1)' : ''}>
              <path stroke="#655a4e" strokeWidth="4" d="M7 0v60M38 0v57M55 0v52" />
              <path stroke="#be6934" strokeWidth="5" d="M0 11l58 8M0 35l58-1M0 60l58-10" />
              <path fill="#edc48a" d="M10 16h24v16H10zM41 22h11v9H41zM10 38h25v15H10z" />
            </g>
          ))}
        </g>
      )}
      <ellipse cx="83" cy="61" rx="39" ry="7" fill="#111c29" opacity=".35" filter={fill('blur')} />
      <g transform="rotate(-9 79 44)">
        <path d="M47 36h64v15a32 13 0 0 1-64 0z" fill={fill('steel')} />
        <ellipse cx="79" cy="36" rx="32" ry="14" fill={fill('top')} stroke="#edf9ff" />
        <ellipse cx="79" cy="36" rx="28" ry="11" fill="none" stroke="#778e9f" />
        {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => (
          <ellipse
            key={n}
            cx={79 + 24 * Math.cos((n * Math.PI) / 4)}
            cy={36 + 9 * Math.sin((n * Math.PI) / 4)}
            rx="2.6"
            ry="1.5"
            fill="#304558"
          />
        ))}
        <path d="M62 25h34v11a17 6 0 0 1-34 0z" fill={fill('steel')} />
        <ellipse cx="79" cy="25" rx="17" ry="7" fill={fill('top')} stroke="#edf9ff" />
        <ellipse cx="79" cy="25" rx="12" ry="4.5" fill="#263d4b" />
        <path d="M48 40q30 22 62 0" fill="none" stroke="#fff" opacity=".65" />
      </g>
    </svg>
  )
}

export function useVisualOptions() {
  const [size, setSize] = useState<VisualRequest['size']>('1024x1024')
  const [quality, setQuality] = useState<VisualRequest['quality']>('low')
  const [scene, setScene] = useState(0)
  const [note, setNote] = useState('')
  const [custom, setCustom] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [target, setTarget] = useState<Channel>()
  return {
    size,
    setSize,
    quality,
    setQuality,
    scene,
    setScene,
    note,
    setNote,
    target,
    setTarget,
    custom,
    setCustom,
    prompt,
    setPrompt,
  }
}

export type VisualOptions = ReturnType<typeof useVisualOptions>

function StyleEditor({ options, busy }: { options: VisualOptions; busy: boolean }) {
  const { scene, setScene, note, setNote, custom, setCustom, prompt, setPrompt } = options
  return (
    <>
      <div className="segments style-mode" role="group" aria-label="棚拍风格">
        <button disabled={busy} aria-pressed={!custom} onClick={() => setCustom(false)}>
          预设风格（4）
        </button>
        <button disabled={busy} aria-pressed={custom} onClick={() => setCustom(true)}>
          自定义提示词
        </button>
      </div>
      {custom ? (
        <>
          <label>
            <span className="bar">
              描述想要的画面（中英文均可）
              <small>
                {prompt.length} / {promptLimit}
              </small>
            </span>
            <textarea
              rows={6}
              aria-label="自定义提示词"
              maxLength={promptLimit}
              value={prompt}
              disabled={busy}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="例如：北美汽配改装展展台灯光，浅灰水泥台面，45 度角自然光，突出金属拉丝质感"
            />
          </label>
          <div className="inspirations" role="group" aria-label="灵感速选">
            {inspirations.map((idea) => {
              const next = prompt.trim() ? prompt + '，' + idea : idea
              const full = next.length > promptLimit
              return (
                <button
                  key={idea}
                  disabled={busy || full}
                  title={full ? '剩余字数不足' : undefined}
                  onClick={() => setPrompt(next)}
                >
                  + {idea}
                </button>
              )
            })}
          </div>
          <small>请勿填写密钥、联系方式、网址或客户资料。</small>
        </>
      ) : (
        <>
          <div className="scene-grid">
            {scenes.map(([name, description], index) => (
              <button
                key={name}
                disabled={busy}
                aria-pressed={index === scene}
                onClick={() => setScene(index)}
              >
                <SceneArt index={index} />
                <b>{name}</b>
                <small>{description}</small>
                {index === scene && (
                  <span>
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
            ))}
          </div>
          <label>
            <span className="bar">
              画面补充（选填，最多 300 字）
              <small>{note.length} / 300</small>
            </span>
            <textarea
              rows={2}
              aria-label="画面补充"
              value={note}
              maxLength={300}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如，浅色哑光台面"
            />
          </label>
        </>
      )}
    </>
  )
}

function originalOf({ assets, media }: Workspace): Media | undefined {
  if (!media || media.kind === 'original') return media
  const byId = new Map(assets.map((item) => [item.version_id, item]))
  const visited = new Set<string>()
  function find(item: Media): Media | undefined {
    if (visited.has(item.version_id)) return
    visited.add(item.version_id)
    if (item.kind === 'original') return item
    for (const id of item.parents) {
      const parent = byId.get(id)
      const original = parent && find(parent)
      if (original) return original
    }
  }
  return find(media)
}

function LatestResult({ workspace }: { workspace: Workspace }) {
  const { selection, assets, api, showPhoto, busy } = workspace
  const latest = selection.latest
  const item = assets.find((asset) => asset.version_id === latest?.assetId)
  const { image } = usePreview(api, item?.version_id)
  if (!latest || !item) return null
  return (
    <div className="latest-result" aria-label="本次成图结果">
      {image ? <img src={image} alt="本次棚拍成图" /> : <Icon name="image" />}
      <div>
        <b>棚拍完成 · 耗时 {latest.elapsed}</b>
        <button className="link" disabled={busy} onClick={() => showPhoto({ item, compare: true })}>
          <Icon name="compare" size={16} />
          再次高清对比
        </button>
      </div>
    </div>
  )
}

export function VisualStudio({
  workspace,
  options,
  elapsed,
}: {
  workspace: Workspace
  options: VisualOptions
  elapsed: number
}) {
  const { selection, media, ai, draw, drawing, access, product } = workspace
  const busy = workspace.busy || workspace.dirty
  const { size, setSize, quality, setQuality, scene, note, target, setTarget, custom, prompt } =
    options
  const channel = target ?? selection.channels[0] ?? 'x'
  const live = ai?.image.ready
  const [remix, setRemix] = useState(false)
  const original = originalOf(workspace)
  const reference = remix ? media : original
  const { image, failed } = usePreview(workspace.api, reference?.version_id)
  const style_note = custom ? prompt.trim() : [scenes[scene][2], note.trim()].join(' ').trim()

  function disabledReason() {
    if (workspace.dirty) return '请先保存或放弃文案微调。'
    if (workspace.busy) return '正在处理上一项操作，请稍候。'
    if (!access.operator) return '请由负责人或运营生成棚拍图。'
    if (!product) return '请先在第 1 步选择商品。'
    if (!reference) return '请先在第 1 步上传该商品的原图，或选择当前 AI 图二创。'
    if (failed) return '参考图读取失败，请重新选择图片或刷新页面。'
    if (!image) return '正在读取棚拍参考底图，请稍候。'
    if (!usable(reference, channel)) return '当前参考图尚未确认可用，请核实授权。'
    if (custom && !style_note) return '请先输入想要的风格或场景描述。'
    return ''
  }
  const reason = disabledReason()
  return (
    <section className="panel stack visual">
      <div className="bar">
        <h2>
          <Icon name="studio" />
          外贸 AI 棚拍
        </h2>
        {product && <small>SKU · {product.sku}</small>}
      </div>
      <div className="reference-card" role="group" aria-label="棚拍参考底图">
        {image ? <img src={image} alt="棚拍参考底图" /> : <Icon name="image" size={32} />}
        <div>
          <b>棚拍参考底图 · {product?.name_zh}</b>
          {reference ? (
            <div className="row">
              <span className="badge">{kind(reference)}</span>
              <small>
                {reference.width_px} × {reference.height_px} px
              </small>
            </div>
          ) : (
            <small>未找到来源原图</small>
          )}
          {media?.kind === 'derived' && (original || !remix) && (
            <button className="link" disabled={busy} onClick={() => setRemix(!remix)}>
              {remix ? '切回原图重拍' : '改用当前 AI 图二创'}
            </button>
          )}
        </div>
      </div>
      <StyleEditor options={options} busy={busy} />
      <div className="segments" role="group" aria-label="画幅">
        {sizes.map(([value, label]) => (
          <button
            key={value}
            aria-pressed={value === size}
            disabled={busy}
            onClick={() => setSize(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="pair">
        <label>
          目标渠道
          <select
            disabled={busy}
            value={channel ?? ''}
            onChange={(e) => setTarget(Channel.parse(e.target.value))}
          >
            {Channel.options.map((c) => (
              <option value={c} key={c}>
                {channels[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          画质
          <select
            disabled={busy}
            value={quality}
            onChange={(e) => setQuality(Quality.parse(e.target.value))}
          >
            <option value="low">经济 low</option>
            <option value="medium">标准 medium</option>
            <option value="auto">自动 auto</option>
          </select>
        </label>
      </div>
      <button
        className={drawing ? 'working' : 'primary'}
        disabled={!!reason}
        aria-describedby={reason && !drawing ? 'draw-reason' : undefined}
        onClick={() => reference && draw(reference, { size, quality, channel, style_note })}
      >
        <Icon name="studio" />
        {drawing ? '正在生成棚拍图 · 已耗时 ' + elapsed + ' 秒' : '生成棚拍营销图'}
      </button>
      {reason && !drawing && (
        <small id="draw-reason" className="risk" role="status">
          {reason}
        </small>
      )}
      {reference && !drawing && (
        <ReviewNotice
          workspace={workspace}
          reference={reference}
          ready={!!image}
          channel={channel}
        />
      )}
      <LatestResult workspace={workspace} />
      <small>
        {live
          ? '实时生成 1 张，标准和自动档费用可能更高。请先核对脱敏图片。'
          : '当前仅生成本地排版预览，不计费。'}
      </small>
    </section>
  )
}
