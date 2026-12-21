import { useEffect, useRef, useState } from 'react'
import { Icon } from './icons'
import { MediaGallery } from './media-gallery'
import { DetailHint, PhotoInfo, PhotoView, sourceOf, type Media } from './photo-viewer'
import { useElapsed } from './use-elapsed'
import type { Workspace } from './use-workspace'
import { scenes, VisualStudio, type VisualOptions } from './visual-studio'

const phases = ['校验与处理参考图', 'AI 渲染棚拍光影与场景', '生成高清预览并入库']

function Rendering({ elapsed }: { elapsed: number }) {
  const phase = elapsed < 4 ? 0 : elapsed < 26 ? 1 : 2
  const canvas = useRef<HTMLDivElement>(null)
  useEffect(() => {
    canvas.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [])
  return (
    <div className="rendering" ref={canvas}>
      <div className="render-clock">
        <Icon name="studio" size={34} />
        <h2 role="timer">已耗时 {elapsed} 秒</h2>
        <p>{elapsed > 40 ? '仍在等待成图，请勿重复提交' : 'AI 棚拍通常需 20–40 秒'}</p>
      </div>
      <ol className="phases" aria-label="预计渲染阶段">
        {phases.map((name, index) => (
          <li
            key={name}
            aria-current={phase === index ? 'step' : undefined}
            className={index < phase ? 'past' : ''}
          >
            {index + 1}. {name}
          </li>
        ))}
      </ol>
      <small>阶段按耗时估计，收到成图后将自动打开高清对比。</small>
    </div>
  )
}

function ResultView({
  workspace,
  item,
  scene,
}: {
  workspace: Workspace
  item: Media
  scene: string
}) {
  const [split, setSplit] = useState(true)
  const { showPhoto, busy } = workspace
  const parent = sourceOf(workspace, item)
  return (
    <>
      <div className="bar viewer-tools">
        <div className="row">
          <PhotoInfo workspace={workspace} item={item} />
          {parent && <small>来源 · {parent.kind === 'derived' ? '上版棚拍' : '原图'}</small>}
        </div>
        <div className="row">
          <button disabled={busy} onClick={() => workspace.download(item.version_id)}>
            下载高清图
          </button>
          {workspace.access.upload && (
            <button className="link" disabled={busy} onClick={() => workspace.archiveMedia(item)}>
              归档隐藏
            </button>
          )}
          {parent && (
            <div className="segments" role="group" aria-label="查看方式">
              <button aria-pressed={split} onClick={() => setSplit(true)}>
                原图 / AI 对比
              </button>
              <button aria-pressed={!split} onClick={() => setSplit(false)}>
                单图查看
              </button>
            </div>
          )}
          <button
            disabled={busy}
            className="link"
            onClick={() => showPhoto({ item, compare: !!parent })}
          >
            <Icon name="expand" size={16} />
            {parent ? '全屏高清对比' : '高清全屏查看'}
          </button>
        </div>
      </div>
      <PhotoView workspace={workspace} item={item} compare={split} />
      {item.kind === 'derived' ? (
        <DetailHint />
      ) : (
        <p className="detail-hint">
          已选场景 <b>{scene}</b> · 点击「生成棚拍营销图」开始渲染。
        </p>
      )}
    </>
  )
}

export function StepVisual({
  workspace,
  ready,
  options,
}: {
  workspace: Workspace
  ready: boolean
  options: VisualOptions
}) {
  const { media, busy, drawing, drawingSince, goToStep } = workspace
  const elapsed = useElapsed(drawingSince)
  return (
    <div className="studio visual-layout">
      <VisualStudio
        key={media?.version_id}
        workspace={workspace}
        options={options}
        elapsed={elapsed}
      />
      <section className="panel stack stage" aria-label="棚拍效果">
        {drawing ? (
          <Rendering elapsed={elapsed} />
        ) : (
          media && (
            <ResultView
              key={media.version_id}
              workspace={workspace}
              item={media}
              scene={options.custom ? '自定义提示词' : scenes[options.scene][0]}
            />
          )
        )}
        <MediaGallery workspace={workspace} compact />
        <div className="bar stage-actions">
          <button className="link" disabled={busy} onClick={() => goToStep(1)}>
            ← 返回第 1 步换原图
          </button>
          <button
            id="adopt-image"
            className="primary"
            disabled={busy || !ready}
            onClick={() => goToStep(3)}
          >
            采用这张图，下一步：写文案与发布 →
          </button>
        </div>
      </section>
    </div>
  )
}
