import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Data } from '@ftw/contracts'
import { Icon } from './icons'
import type { Workspace } from './use-workspace'
import { useStudioPhoto } from './use-preview'
import { CompareSlider } from './compare-slider'

export type Media = Data<'asset'>
export function rights(item: Media) {
  return item.rights_status === 'approved'
    ? '可用'
    : item.rights_status === 'revoked'
      ? '已撤销'
      : item.rights_status === 'expired'
        ? '已过期'
        : '待复核'
}
export function kind(item: Media) {
  return item.kind === 'derived' ? 'AI 棚拍' : '原图'
}
export function sourceOf(workspace: Workspace, item: Media) {
  return item.kind === 'derived'
    ? workspace.assets.find((asset) => asset.version_id === item.parents[0])
    : undefined
}

export function PhotoInfo({ item, workspace }: { item: Media; workspace: Workspace }) {
  return (
    <div className="row photo-info">
      <b>{kind(item)}</b>
      <small>
        {item.width_px} × {item.height_px} px
      </small>
      <span className={'badge ' + (item.rights_status === 'approved' ? 'ok' : 'warn')}>
        {rights(item)}
      </span>
      {item.version_id === workspace.selection.latest?.assetId && (
        <span className="badge fresh">新生成</span>
      )}
    </div>
  )
}

export function PhotoView({
  workspace,
  item,
  compare,
}: {
  workspace: Workspace
  item: Media
  compare: boolean
}) {
  const parent = compare ? sourceOf(workspace, item) : undefined
  const main = useStudioPhoto(workspace.api, item.version_id)
  const source = useStudioPhoto(workspace.api, parent?.version_id)
  const loading = !main.image || (parent && !source.image)
  const limited = main.limited || (parent && source.limited)
  const upgrading = main.upgrading || (parent && source.upgrading)
  return (
    <div className="photo-frame">
      {main.failed || (parent && source.failed) ? (
        <p className="loading-photo canvas" role="alert">
          图片读取失败，请重新选择或刷新页面。
        </p>
      ) : loading ? (
        <div className="shimmer loading-photo" role="status">
          正在读取高清图…
        </div>
      ) : parent ? (
        <CompareSlider
          before={source.image}
          after={main.image}
          derivedParent={parent.kind === 'derived'}
        />
      ) : (
        <img className="single-photo" alt={kind(item)} src={main.image} />
      )}
      {!loading && (limited || upgrading) && (
        <span role="status" className="photo-status">
          {limited ? '高清图读取失败，当前为缩略图' : '正在载入高清细节…'}
        </span>
      )}
    </div>
  )
}

export function DetailHint() {
  return (
    <p className="detail-hint">
      <b>工业细节保真核对</b> · 核对孔位数量、螺纹比例、材质边界，以及是否新增了标志或认证。
    </p>
  )
}

export function Lightbox({
  workspace,
  photo,
  children,
}: {
  workspace: Workspace
  photo: NonNullable<Workspace['lightbox']>
  children: ReactNode
}) {
  const { item, compare, auto } = photo
  const dialog = useRef<HTMLDialogElement>(null)
  const parent = sourceOf(workspace, item)
  const [split, setSplit] = useState(compare && !!parent)
  // Reserve the initial notification space until close, even if it expires mid-drag.
  const [reserveToast] = useState(!!workspace.toast)
  const latest = workspace.selection.latest
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  function close() {
    dialog.current?.close()
    workspace.showPhoto(undefined)
    if (!auto) return
    workspace.tell(
      '已自动选中新棚拍图，确认满意后点击「采用这张图」即可进入第 3 步生成多渠道文案。',
    )
    requestAnimationFrame(() => {
      const button = document.getElementById('adopt-image')
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'end', behavior: 'smooth' })
    })
  }
  return (
    <dialog
      ref={dialog}
      className={reserveToast ? 'lightbox with-toast' : 'lightbox'}
      aria-label="高清大图核验"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close()
      }}
    >
      {children}
      <div className="stack">
        <div className="bar">
          <h2>
            {split ? '原图 / AI 棚拍对比' : '高清大图核验'}
            {latest?.assetId === item.version_id && <small>耗时 {latest.elapsed}</small>}
          </h2>
          <button disabled={workspace.busy} onClick={() => workspace.download(item.version_id)}>
            下载高清图
          </button>
          <button aria-label="关闭大图" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="bar">
          <PhotoInfo item={item} workspace={workspace} />
          {parent && (
            <button aria-pressed={split} onClick={() => setSplit(!split)}>
              <Icon name="compare" />
              {split ? '单图查看' : '原图 / AI 对比'}
            </button>
          )}
        </div>
        <PhotoView item={item} compare={split} workspace={workspace} />
        <div className="bar">
          <DetailHint />
          <button className="primary" onClick={close}>
            {parent ? '确认效果，关闭对比' : '确认图片，关闭查看'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
