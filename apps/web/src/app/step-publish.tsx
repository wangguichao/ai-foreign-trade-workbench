import type { Channel } from '@ftw/contracts'
import { Icon, Platform } from './icons'
import { channels, direct, industries } from './labels'
import type { Workspace } from './use-workspace'
import { ChannelPreview } from './channel-preview'
import { ReleasePanel } from './release-panel'
import { kind, rights } from './photo-viewer'
import { useElapsed } from './use-elapsed'

const focus: Channel[] = ['x', 'facebook_page', 'facebook_group']
const extra: Channel[] = ['wordpress', 'facebook_profile', 'catalogue', 'email']

function Destinations({
  workspace,
  ready,
  elapsed,
}: {
  workspace: Workspace
  ready: boolean
  elapsed: number
}) {
  const { selection, connectors, reset, product, access, generate, generating, ai } = workspace
  const selected = selection.channels
  const disabled = workspace.busy || workspace.dirty
  function option(channel: Channel) {
    const live =
      connectors?.mode === 'live' &&
      (channel === 'x' || channel === 'facebook_page') &&
      connectors[channel].ready
    return (
      <label key={channel} className="channel">
        <input
          type="checkbox"
          checked={selected.includes(channel)}
          disabled={disabled}
          onChange={(e) =>
            reset({
              channels: e.target.checked
                ? [...selected, channel]
                : selected.filter((c) => c !== channel),
            })
          }
        />
        <Platform channel={channel} />
        <span>
          {channels[channel]}
          <small>
            {direct.includes(channel) ? (live ? '直发' : '草稿') : '人工包'}{' '}
            {live && <b className="connected">已直连</b>}
          </small>
        </span>
      </label>
    )
  }
  const moreCount = selected.filter((c) => extra.includes(c)).length
  return (
    <section className="stack destinations">
      <div className="bar">
        <h2>
          <Icon name="send" />
          发布渠道
        </h2>
        <small>已选 {selected.length} 个 · 美国 / 英文</small>
      </div>
      <div className="channel-group">{focus.map(option)}</div>
      <details>
        <summary>+ 更多渠道（4）{moreCount ? ' · 已选 ' + moreCount : ''}</summary>
        <div className="channel-group more">{extra.map(option)}</div>
      </details>
      <label className="brief">
        本条推文重点卖点（选填，中英文均可，最多 400 字）
        <textarea
          rows={3}
          disabled={disabled || !access.operator}
          maxLength={400}
          value={workspace.brief}
          onChange={(e) => workspace.setBrief(e.target.value)}
          placeholder="北美冬季现货直发，支持 20 套起小批量混批，欢迎私信索取适配表"
        />
      </label>
      <button
        className={'primary' + (generating ? ' working' : '')}
        disabled={!access.operator || disabled || !ready || !product || !selected.length}
        onClick={generate}
      >
        <Icon name="studio" />
        {generating ? '正在创作英文草稿 · 已耗时 ' + elapsed + ' 秒' : '生成多渠道营销草稿'}
      </button>
      <small>
        {!access.operator
          ? '由负责人或运营生成草稿。'
          : ai?.text.ready
            ? '实时文案按渠道调用，可能计费。'
            : '本地排版仅根据已核实参数整理文案。'}
        生成草稿不会调用生图接口。
      </small>
    </section>
  )
}

export function StepPublish({ workspace, image }: { workspace: Workspace; image: string }) {
  const { product, media, content, busy, dirty, goToStep, generatingSince } = workspace
  const elapsed = useElapsed(generatingSince)
  const disabled = busy || dirty
  return (
    <div className="stack publish-layout">
      <div className="panel publish-context">
        {product && media && (
          <section className="stack chosen-product">
            <div className="record-brief">
              {image && <img src={image} alt="已选主图" />}
              <div>
                <h2>{product.name_zh}</h2>
                <small>
                  {product.sku} · {industries[product.pack_code]}
                </small>
              </div>
            </div>
            <div className="row">
              <span className={'badge ' + (media.rights_status === 'approved' ? 'ok' : 'warn')}>
                {kind(media)} · {rights(media)}
              </span>
              <button className="link" disabled={disabled} onClick={() => goToStep(1)}>
                更换主图
              </button>
              <button className="link" disabled={disabled} onClick={() => goToStep(2)}>
                重新棚拍
              </button>
            </div>
          </section>
        )}
        <Destinations workspace={workspace} ready={!!image} elapsed={elapsed} />
      </div>
      <div className="studio publish-columns">
        <ChannelPreview workspace={workspace} image={image} elapsed={elapsed} />
        <ReleasePanel
          key={[content?.version_id, media?.rights_status, content?.report?.report_id, dirty].join(
            '/',
          )}
          workspace={workspace}
          image={image}
        />
      </div>
      <button className="link" disabled={disabled} onClick={() => goToStep(2)}>
        ← 返回第 2 步调整配图
      </button>
    </div>
  )
}
