import { useEffect, useRef } from 'react'
import { Icon } from './icons'
import { industries } from './labels'
import { MediaGallery, ReviewNotice, UploadZone } from './media-gallery'
import { PhotoInfo, PhotoView, sourceOf } from './photo-viewer'
import type { Workspace } from './use-workspace'

export function StepSource({ workspace, ready }: { workspace: Workspace; ready: boolean }) {
  const { products, product, reset, navigate, media, busy, goToStep, stepBlock, showPhoto } =
    workspace
  const previous = useRef(media?.version_id)
  const stage = useRef<HTMLElement>(null)
  useEffect(() => {
    if (media && previous.current !== media.version_id) {
      stage.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
    previous.current = media?.version_id
  }, [media])
  const disabled = busy || !!stepBlock || !ready
  return (
    <div className="studio source-layout">
      <section className="panel stack source-panel">
        <div className="bar">
          <h2>
            <Icon name="products" />
            商品与素材
          </h2>
          <button className="link" disabled={busy} onClick={() => navigate('products')}>
            {!workspace.access.editor ? '查看档案' : product ? '编辑档案' : '前往商品中心建档'}
            <Icon name="arrow" size={15} />
          </button>
        </div>
        {product && (
          <div className="product-summary stack">
            <select
              aria-label="选择商品"
              value={product.product_id}
              disabled={busy}
              onChange={(e) => reset({ productId: e.target.value })}
            >
              {products.map((p) => (
                <option key={p.product_id} value={p.product_id}>
                  {p.name_zh} · {p.sku}
                </option>
              ))}
            </select>
            <div className="bar">
              <span className="badge">{industries[product.pack_code]}</span>
              <small>
                {product.name_en} · V{product.version_no}
              </small>
            </div>
          </div>
        )}
        {product && workspace.mediaState === 'ready' && <UploadZone workspace={workspace} />}
        <ReviewNotice workspace={workspace} ready={ready} />
        <MediaGallery workspace={workspace} />
      </section>
      <section className="panel stack stage" ref={stage} aria-label="主图确认">
        <div className="bar">
          {media ? (
            <PhotoInfo item={media} workspace={workspace} />
          ) : (
            <h2>
              <Icon name="image" />
              主图预览
            </h2>
          )}
          {media && (
            <div className="row">
              <button disabled={busy} onClick={() => workspace.download(media.version_id)}>
                下载高清图
              </button>
              {workspace.access.upload && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => workspace.archiveMedia(media)}
                >
                  归档隐藏
                </button>
              )}
              {sourceOf(workspace, media) && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => showPhoto({ item: media, compare: true })}
                >
                  <Icon name="compare" />
                  原图 / AI 对比
                </button>
              )}
              <button disabled={busy} onClick={() => showPhoto({ item: media, compare: false })}>
                <Icon name="expand" />
                高清全屏查看
              </button>
            </div>
          )}
        </div>
        {media ? (
          <PhotoView workspace={workspace} item={media} compare={false} />
        ) : workspace.mediaState !== 'ready' ? (
          <div className="canvas empty-stage" role="status">
            {stepBlock}
            {workspace.mediaState === 'failed' && (
              <button onClick={workspace.retryMedia}>重新加载素材</button>
            )}
          </div>
        ) : (
          <div className="canvas empty-stage">
            <Icon name="image" size={52} />
            <h3>{product ? '从一张商品原图开始' : '请先选择商品'}</h3>
            <p>
              {product
                ? '上传后在这里放大核对外观、颜色和细节，再决定是否需要 AI 棚拍。'
                : '请在商品中心选择已有商品或保存新档案。'}
            </p>
            {product && workspace.access.upload && (
              <button
                disabled={busy}
                onClick={() => document.getElementById('source-file')?.click()}
              >
                <Icon name="upload" />
                选择商品图
              </button>
            )}
          </div>
        )}
        <div className="bar stage-actions">
          <button disabled={disabled} onClick={() => goToStep(3)}>
            跳过棚拍，直接用此图写文案 →
          </button>
          <button className="primary" disabled={disabled} onClick={() => goToStep(2)}>
            确认图片无误，进入 AI 棚拍 →
          </button>
        </div>
      </section>
    </div>
  )
}
