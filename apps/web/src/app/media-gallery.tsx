import { useState } from 'react'
import { Icon } from './icons'
import { usable, type Workspace } from './use-workspace'
import { usePreview } from './use-preview'
import { kind, rights, sourceOf, type Media } from './photo-viewer'

function Thumbnail({
  item,
  workspace,
  compact,
}: {
  item: Media
  workspace: Workspace
  compact: boolean
}) {
  const { api, media, reset, busy, dirty, selection, showPhoto } = workspace
  const { image, failed } = usePreview(api, item.version_id)
  const fresh = selection.latest?.assetId === item.version_id
  const title = kind(item) + ' · ' + item.width_px + '×' + item.height_px + ' · ' + rights(item)
  return (
    <div className={'thumbnail' + (fresh ? ' newest' : '')}>
      <button
        className="pick-photo"
        disabled={busy || dirty || item.archived}
        aria-pressed={item === media}
        title={title}
        aria-label={title + (fresh ? ' · 新生成' : '')}
        onClick={() => {
          if (item !== media) reset({ assetId: item.version_id })
        }}
      >
        {image ? <img src={image} alt="" /> : failed ? '读取失败' : <i className="shimmer" />}
        {(!compact || item.rights_status !== 'approved') && (
          <span className={'badge ' + (item.rights_status === 'approved' ? 'ok' : 'warn')}>
            {rights(item)}
          </span>
        )}
        <b>{kind(item)}</b>
        {fresh && <span className="fresh">新生成</span>}
      </button>
      {!compact && (
        <div className="thumbnail-tools">
          {workspace.access.upload && (
            <button
              className="archive-small"
              disabled={busy || dirty}
              onClick={() => workspace.archiveMedia(item)}
            >
              {item.archived ? '恢复素材' : '归档隐藏'}
            </button>
          )}
          <button
            className="expand"
            disabled={busy}
            onClick={() => showPhoto({ item, compare: false })}
            aria-label={'高清核验' + title}
          >
            <Icon name="expand" size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

export function MediaGallery({
  workspace,
  compact = false,
}: {
  workspace: Workspace
  compact?: boolean
}) {
  const { assets, media, selection } = workspace
  const [limit, setLimit] = useState(8)
  const hidden = workspace.hiddenMedia
  const archived = !compact && workspace.access.upload && hidden.length > 0 && (
    <details>
      <summary>查看已归档并恢复 · {hidden.length}</summary>
      <div className="gallery">
        {hidden.map((item) => (
          <Thumbnail key={item.version_id} {...{ item, workspace, compact }} />
        ))}
      </div>
    </details>
  )
  if (!media) return archived || null
  const visible = new Set(assets.slice(0, limit))
  visible.add(media)
  const latest = assets.find((a) => a.version_id === selection.latest?.assetId)
  if (latest) visible.add(latest)
  const parent = sourceOf(workspace, media)
  if (compact && parent) visible.add(parent)
  const more = visible.size < assets.length && (
    <button className="link" onClick={() => setLimit(limit + 8)}>
      查看更多素材
    </button>
  )
  return (
    <>
      {!compact && (
        <div className="bar">
          <h3>本商品素材 · {assets.length}</h3>
          {more}
        </div>
      )}
      <div
        key={selection.latest?.assetId}
        className={compact ? 'filmstrip' : 'gallery'}
        aria-label={compact ? '快速切换素材' : '历史素材'}
      >
        {Array.from(visible, (item) => (
          <Thumbnail item={item} key={item.version_id} workspace={workspace} compact={compact} />
        ))}
        {compact && more}
      </div>
      {archived}
    </>
  )
}

export function ReviewNotice({
  workspace,
  ready,
  channel,
  reference,
}: {
  workspace: Workspace
  ready: boolean
  channel?: string
  reference?: Media
}) {
  const { assets, access, reset, review, busy } = workspace
  const media = reference ?? workspace.media
  if (!media || usable(media, channel)) return null
  const parent = assets.find((a) => media.parents.includes(a.version_id) && !usable(a, channel))
  const item = parent ?? media
  const reason = item.rights_status === 'approved' ? '缺少美国市场或目标渠道授权' : rights(item)
  return (
    <div className="note stack warn">
      {parent ? (
        <>
          <small>来源图{reason}，请先核对来源图。</small>
          <button disabled={busy} onClick={() => reset({ assetId: parent.version_id })}>
            选中来源图
          </button>
        </>
      ) : access.owner ? (
        <>
          <small>{reason} · 请核实美国全渠道授权，有效期 30 天。</small>
          <button disabled={busy || !ready} onClick={() => review(item)}>
            {reference ? '确认参考图可用' : '确认素材可用'}
          </button>
        </>
      ) : (
        <small>{reason} · 请负责人确认素材可用。</small>
      )}
    </div>
  )
}

export function UploadZone({ workspace }: { workspace: Workspace }) {
  const { media, upload, access, busy } = workspace
  const [dragging, drag] = useState(false)
  const canUpload = access.upload && !busy
  return (
    <>
      <label
        className={'drop ' + (dragging ? 'dragging' : '') + (media ? ' compact' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          drag(canUpload)
        }}
        onDragLeave={() => drag(false)}
        onDrop={(e) => {
          e.preventDefault()
          drag(false)
          if (canUpload) upload(e.dataTransfer.files[0])
        }}
      >
        <Icon name="upload" size={media ? 17 : 24} />
        <b>
          {access.upload
            ? media
              ? '点击或拖入新主图'
              : '点击上传或拖入商品图'
            : '负责人、运营或资料员可上传商品图'}
        </b>
        {!media && <small>PNG / JPEG / WebP · ≤ 10 MiB</small>}
        <input
          id="source-file"
          type="file"
          disabled={!canUpload}
          aria-label="上传商品主图"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            upload(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {access.upload && <small>上传即确认是自有商品图，可直接用于棚拍和发布。</small>}
    </>
  )
}
