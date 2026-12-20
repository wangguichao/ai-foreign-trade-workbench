import { useEffect, useState } from 'react'
import { ImageSize, Quality, Channel, type VisualRequest, type Facts } from '@ftw/contracts'
import { Icon } from './icons'
import { channels, direct, manual, industries, fieldName } from './labels'
import type { Workspace } from './use-workspace'
import { ChannelPreview } from './channel-preview'
import { ReleasePanel } from './release-panel'

function summary(value: Facts[string]['value']) {
  if (Array.isArray(value))
    return value.map((row) => row.model + '（' + row.from + '–' + row.to + '）').join('、')
  return typeof value === 'object' ? value.upper + ' / ' + value.lower + ' mm' : String(value)
}
export function MarketingStudio({ workspace }: { workspace: Workspace }) {
  const {
    products,
    product,
    selection,
    reset,
    access,
    busy,
    generate,
    navigate,
    api,
    media,
    content,
  } = workspace
  const [preview, setPreview] = useState({ id: '', url: '', failed: false })
  const image = selection.assetId === preview.id ? preview.url : ''
  useEffect(() => {
    const id = selection.assetId
    if (!id) return
    let active = true
    void api('media/' + id + '/preview', 'preview')
      .then((url) => {
        if (active) setPreview({ id, url, failed: false })
      })
      .catch(() => {
        if (active) setPreview({ id, url: '', failed: true })
      })
    return () => {
      active = false
    }
  }, [selection.assetId, api])
  const selected = selection.channels
  const facts = Object.entries(product?.facts ?? {}).filter(
    ([key, fact]) => fact.verification === 'verified' && key !== 'brand_review',
  )
  return (
    <div className="studio">
      <div className="stack">
        <section className="panel stack">
          <h2>
            <Icon name="products" />
            商品与素材
          </h2>
          {product && (
            <div className="product-summary stack">
              <select
                aria-label="选择商品"
                value={product.product_id}
                disabled={busy}
                onChange={(event) => reset({ productId: event.target.value })}
              >
                {products.map((item) => (
                  <option key={item.product_id} value={item.product_id}>
                    {item.name_zh} · {item.sku}
                  </option>
                ))}
              </select>
              <div className="bar">
                <span className="badge">{industries[product.pack_code]}</span>
                <small>
                  {product.sku} · V{product.version_no}
                </small>
              </div>
              {facts.length ? (
                <small>
                  已核实 ·{' '}
                  {facts
                    .slice(0, 2)
                    .map(
                      ([key, fact]) =>
                        fieldName(key) +
                        ' ' +
                        summary(fact.value) +
                        (key === 'units_per_pack' ? ' 件/箱' : ''),
                    )
                    .join(' · ')}
                </small>
              ) : (
                <small>暂无已核实规格</small>
              )}
            </div>
          )}
          <button className="link" disabled={busy} onClick={() => navigate('products')}>
            {product ? '去编辑商品档案' : '前往商品中心建档'}
            <Icon name="arrow" size={15} />
          </button>
          <MediaPicker workspace={workspace} image={image} />
          <VisualPanel workspace={workspace} ready={!!image} />
          {preview.failed && preview.id === selection.assetId && (
            <small role="alert">主图读取失败，请重新选择或刷新页面。</small>
          )}
        </section>
        <section className="panel stack">
          <div className="bar">
            <h2>
              <Icon name="send" />
              发布渠道
            </h2>
            <small>已选 {selected.length} 个</small>
          </div>
          {[direct, manual].map((group) => (
            <div key={group[0]} className="channel-group">
              <small>{group === direct ? '直发渠道' : '人工导出包'}</small>
              {group.map((channel) => (
                <label key={channel}>
                  <input
                    type="checkbox"
                    checked={selected.includes(channel)}
                    disabled={busy}
                    onChange={(event) =>
                      reset({
                        channels: event.target.checked
                          ? [...selected, channel]
                          : selected.filter((item) => item !== channel),
                      })
                    }
                  />
                  {channels[channel]}
                </label>
              ))}
            </div>
          ))}
          <button
            className="primary"
            disabled={!access.operator || busy || !media || !product || !image || !selected.length}
            onClick={generate}
          >
            <Icon name="studio" />
            生成多渠道营销草稿
          </button>
          <small>
            {workspace.ai?.text.ready ? '实时文案按渠道调用，可能计费。' : '文案使用离线模拟。'}
            生成草稿不会调用生图接口。
          </small>
          {!access.operator && <small>由运营生成草稿，可在「演示调试」切换岗位。</small>}
        </section>
      </div>
      <ChannelPreview workspace={workspace} image={image} />
      <ReleasePanel
        key={[content?.version_id, media?.rights_status, content?.report?.report_id].join('/')}
        workspace={workspace}
        image={image}
      />
    </div>
  )
}

function VisualPanel({ workspace, ready }: { workspace: Workspace; ready: boolean }) {
  const { selection, media, ai, draw, drawing, busy, access, product } = workspace
  const [size, setSize] = useState<VisualRequest['size']>('1024x1024')
  const [quality, setQuality] = useState<VisualRequest['quality']>('low')
  const [style, setStyle] = useState('')
  const [target, setTarget] = useState<Channel>()
  const channel = target && selection.channels.includes(target) ? target : selection.channels[0]
  const live = ai?.image.ready
  const needsReview = live && media?.rights_status !== 'approved'
  return (
    <details className="visual">
      <summary>AI 生成营销配图</summary>
      <div className="stack">
        <small>
          {live
            ? '实时生图会发送已授权的脱敏图片，请先核对画面无个人信息。'
            : '离线模拟 · 仅演示排版，不收取费用。'}
        </small>
        <label>
          目标渠道
          <select
            disabled={busy}
            value={channel ?? ''}
            onChange={(e) => setTarget(Channel.parse(e.target.value))}
          >
            {!channel && <option value="">请先选择发布渠道</option>}
            {selection.channels.map((c) => (
              <option value={c} key={c}>
                {channels[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          画幅
          <select
            disabled={busy}
            value={size}
            onChange={(e) => setSize(ImageSize.parse(e.target.value))}
          >
            <option value="1024x1024">1:1 专页方图 (1024×1024)</option>
            <option value="1536x1024">3:2 横版展示 (1536×1024)</option>
            <option value="1280x720">16:9 X 宽图 (1280×720)</option>
            <option value="auto">跟随参考图 (auto)</option>
          </select>
        </label>
        <label>
          画质
          <select
            disabled={busy}
            value={quality}
            onChange={(e) => setQuality(Quality.parse(e.target.value))}
          >
            <option value="low">经济省费 (low)</option>
            <option value="medium">标准 (medium)</option>
            <option value="auto">自动 (auto)</option>
          </select>
        </label>
        <small>实时生成每次仅出一张。标准和自动档费用可能显著高于经济档。</small>
        <label>
          画面风格（选填）
          <input
            disabled={busy}
            maxLength={180}
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            placeholder="洁净工业棚拍白底，突出金属质感"
          />
        </label>
        <button
          disabled={!ready || !product || !channel || busy || !access.operator || needsReview}
          onClick={() => draw({ size, quality, channel, style_note: style.trim() || undefined })}
        >
          {drawing ? '正在生成，请勿重复提交…' : '基于当前主图生成配图'}
        </button>
        {needsReview && <small>实时生图需先由负责人确认主图授权。</small>}
        {!access.operator && <small>仅运营可生成配图。</small>}
      </div>
    </details>
  )
}

function MediaPicker({ workspace, image }: { workspace: Workspace; image: string }) {
  const { assets, media, upload, access, busy, reset, review } = workspace
  const [dragging, drag] = useState(false)
  const canUpload = access.upload && !busy
  const approved = media?.rights_status === 'approved'
  return (
    <>
      <label
        className={'drop ' + (dragging ? 'dragging' : '')}
        onDragOver={(event) => {
          event.preventDefault()
          drag(canUpload)
        }}
        onDragLeave={() => drag(false)}
        onDrop={(event) => {
          event.preventDefault()
          drag(false)
          if (canUpload) upload(event.dataTransfer.files[0])
        }}
      >
        {image ? (
          <img src={image} alt="已去除元数据的商品主图" />
        ) : (
          <Icon name="upload" size={29} />
        )}
        <b>
          {access.upload
            ? image
              ? '点击或拖入新主图'
              : '点击上传或拖入商品图'
            : '请运营或资料员上传商品图'}
        </b>
        <small>PNG / JPEG / WebP · ≤ 10 MiB</small>
        <input
          type="file"
          disabled={!canUpload}
          aria-label="上传商品主图"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            upload(event.target.files?.[0])
            event.target.value = ''
          }}
        />
      </label>
      {media && (
        <>
          <div className="assets" aria-label="历史素材">
            {assets.map((item, index) => (
              <button
                key={item.version_id}
                className="choice bar"
                disabled={busy}
                aria-pressed={item === media}
                onClick={() => {
                  if (item !== media) reset({ assetId: item.version_id })
                }}
              >
                <span>
                  {item.kind === 'derived' ? 'AI 生成' : '主图'} #{assets.length - index} ·{' '}
                  {item.width_px}×{item.height_px}
                </span>
                <span className={'badge ' + (item.rights_status === 'approved' ? 'ok' : 'warn')}>
                  {item.rights_status === 'approved'
                    ? '已授权'
                    : item.rights_status === 'expired'
                      ? '已过期'
                      : item.rights_status === 'revoked'
                        ? '已撤销'
                        : '待复核'}
                </span>
              </button>
            ))}
          </div>
          <div className={'note stack ' + (approved ? 'ok' : 'warn')}>
            <b>{approved ? '已通过素材授权复核' : '待负责人确认授权'}</b>
            {approved ? (
              <small>美国 · 所选渠道的适用范围以预检为准</small>
            ) : access.owner ? (
              <>
                <small>演示授权 · 美国全渠道，有效期 30 天</small>
                <button disabled={busy || !image} onClick={review}>
                  确认素材授权
                </button>
              </>
            ) : (
              <small>需负责人确认素材授权，可在右上角「演示调试」切换角色体验。</small>
            )}
          </div>
        </>
      )}
    </>
  )
}
