import { useEffect, useRef, useState } from 'react'
import { plainBody, type Content, type Payload } from '@ftw/contracts'
import { CopyEditor } from './copy-editor'
import { Icon, Sail } from './icons'
import { channels, fieldName } from './labels'
import type { Workspace } from './use-workspace'
import { ManualPackage, copyText } from './manual-package'

const shortNames = {
  wordpress: 'WordPress',
  facebook_page: 'Facebook',
  x: 'X',
  facebook_group: '群组',
  facebook_profile: '个人号',
  catalogue: '目录册',
  email: '开发信',
}
const english: Record<string, string> = {
  oe_no: 'OE number',
  fitments: 'Fitment',
  aftermarket_statement: 'Aftermarket application',
  material: 'Material',
  units_per_pack: 'Units per carton',
  finish: 'Surface finish',
  tolerance_mm: 'Tolerance',
  installation: 'Installation',
}
export function ChannelPreview({
  workspace,
  image,
  elapsed,
}: {
  workspace: Workspace
  image: string
  elapsed: number
}) {
  const { content, contents, busy, selectChannel, product, selection, generating } = workspace
  const preview = useRef<HTMLElement>(null)
  const previousDrafts = useRef<typeof contents | null>(null)
  useEffect(() => {
    if (generating) previousDrafts.current = contents
    else if (previousDrafts.current) {
      if (contents !== previousDrafts.current) {
        preview.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      }
      previousDrafts.current = null
    }
  }, [generating, contents])
  return (
    <section ref={preview} id="preview" className="panel stack">
      <div className="bar">
        <h2>
          <Icon name="eye" />
          渠道预览
        </h2>
        <span className="badge">
          <Icon name="globe" size={13} />
          美国 · 英文
        </span>
      </div>
      <div className="tabs">
        {contents.length
          ? contents.map((draft, index) => (
              <button
                key={draft.version_id}
                disabled={busy || workspace.dirty}
                aria-pressed={draft === content}
                onClick={() => selectChannel(index)}
              >
                <i
                  className={!draft.report ? '' : draft.report.findings.length ? 'fail' : 'pass'}
                  aria-label={
                    !draft.report
                      ? '待预检'
                      : draft.report.findings.length
                        ? '预检拦截'
                        : '预检通过'
                  }
                />
                {shortNames[draft.channel]}
              </button>
            ))
          : selection.channels.map((channel) => <small key={channel}>{shortNames[channel]}</small>)}
      </div>
      {workspace.generating ? (
        <div className="shimmer loading-photo writing" role="timer">
          正在创作英文草稿 · 已耗时 {elapsed} 秒
        </div>
      ) : content ? (
        <div key={content.version_id} className="stack">
          <CopyEditor workspace={workspace} />
          <Preview workspace={workspace} image={image} />
          <Evidence content={content} dirty={workspace.dirty} />
        </div>
      ) : (
        <div className="canvas">
          <div className="sample">
            <div className="bar">
              <span className="avatar">
                <Sail />
              </span>
              <b>{workspace.settings.brand_name || workspace.settings.store_name}</b>
              <Icon name="globe" />
            </div>
            {image ? (
              <img className="hero" src={image} alt="已选商品主图" />
            ) : (
              <svg viewBox="0 0 320 160" className="ocean" aria-hidden="true">
                <circle cx="225" cy="52" r="31" fill="#f6c573" />
                <path
                  d="M0 92L42 69 66 88 94 76 162 110 250 86 278 65 320 83V120H0Z"
                  fill="#a2c8c4"
                />
                <path d="M0 104l94-6 72 13 96-21 58 5v40H0" fill="#6da79e" />
                <g stroke="#47878a" strokeWidth="3" fill="none">
                  <path d="M35 104V35l20 69M14 53h74L35 35l-14 18M72 53v18M287 99V49l-16 48m-20-36h55l-19-12-36 12" />
                </g>
                <path d="M0 108h320v52H0" fill="#398d89" />
                <path fill="#fff" d="M89 65h30v39H89zM84 60h39v9H84z" />
                <path
                  stroke="#214955"
                  strokeWidth="3"
                  d="M90 64h25m-9-4V40m-5 8h11M93 75h15m-15 6h15"
                />
                {['#286663', '#d88454', '#f6bf6a', '#367e77'].map((fill, i) => (
                  <g key={fill}>
                    <rect x={123 + i * 29} y="84" width="28" height="16" fill={fill} />
                    <rect
                      x={123 + i * 29}
                      y="67"
                      width="28"
                      height="16"
                      fill={['#eeac5f', '#50988e', '#255762', '#e49164'][i]}
                    />
                  </g>
                ))}
                <path d="M68 95h57l8 5h95l15-10h26l-23 34H88Z" fill="#173b47" />
                <path d="M83 116h168l-5 8H88Z" fill="#e98755" />
                <path d="M0 119q34-4 113 4t154-5l53-5v47H0Z" fill="#236d6c" />
                <path
                  stroke="#bde9d8"
                  strokeWidth="2"
                  d="M9 116h59m183 7h49M40 135h50m12 7h36m9-7h77m-22 13h66"
                />
                <path
                  fill="none"
                  stroke="#275257"
                  strokeWidth="1.5"
                  d="M174 32q4-2 8 2 2-5 7-6m-34 15q3-2 6 2 1-4 6-5"
                />
              </svg>
            )}
            <strong>{product?.name_en || '待选择商品'}</strong>
            <span className="sample-line" />
            <span className="sample-line short" />
          </div>
          <h3>{image ? '主图已就绪，等待生成草稿' : '从一张商品图开始'}</h3>
          <p>生成后可在这里切换渠道，核对版式、译文和询盘入口。</p>
        </div>
      )}
    </section>
  )
}
function Specs({ values }: { values: Record<string, string> }) {
  return (
    <dl className="specs">
      {Object.entries(values).map(([key, value]) => (
        <div key={key}>
          <dt>{english[key] || 'Specification'}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function Body({ text, url }: { text: string; url: string | null }) {
  return <p className="copy">{url ? text.replaceAll(url, url.split('?')[0]) : text}</p>
}
function SocialHeader({ settings }: { settings: Workspace['settings'] }) {
  return (
    <div className="row">
      <span className="avatar">
        <Sail />
      </span>
      <div>
        <b>{settings.brand_name || settings.store_name}</b>
        <small>{settings.social_handle}</small>
      </div>
    </div>
  )
}
function Interactions({ twitter }: { twitter: boolean }) {
  return (
    <div className="interactions bar" aria-hidden="true">
      <span>
        <Icon name="quote" />
        {!twitter && '评论'}
      </span>
      <span>
        <Icon name="repeat" />
        {!twitter && '分享'}
      </span>
      <span>
        <Icon name="heart" />
        {!twitter && '赞'}
      </span>
    </div>
  )
}
function Preview({ workspace, image }: { workspace: Workspace; image: string }) {
  const payload: Payload = workspace.preview
  const photo = image ? (
    <img className="hero" src={image} alt={payload.alt_text[0]} />
  ) : (
    <p>正在读取商品主图…</p>
  )
  const body = (text: string) => <Body text={text} url={payload.tracking_url} />
  const cta = (
    <span className="cta">
      {workspace.settings.cta_text} <Icon name="arrow" size={15} />
    </span>
  )
  switch (payload.channel) {
    case 'wordpress':
      return (
        <>
          <article className="post site">
            <div className="site-header">
              <Sail />
              <b>{workspace.settings.brand_name || workspace.settings.store_name}</b>
              <Icon name="globe" />
            </div>
            <div className="inset stack">
              <small>
                {payload.tracking_url ? new URL(payload.tracking_url).hostname : '站点文章'} /{' '}
                {payload.slug.replace(/[0-9a-f-]{32,}/gi, '…')}
              </small>
              {photo}
              <h3>{payload.title}</h3>
              <b>Specification Sheet</b>
              <Specs values={payload.spec_table} />
              {body(plainBody(payload.body_html))}
              <div className="row">
                {cta}
                <span className="outline">Specification Sheet</span>
              </div>
            </div>
          </article>
          <div className="note stack">
            <small>搜索结果预览 · SEO</small>
            <b>{payload.seo_title}</b>
            <p>{payload.meta_description}</p>
          </div>
        </>
      )
    case 'x':
      return (
        <article className="post inset stack">
          <SocialHeader settings={workspace.settings} />
          {body(payload.text)}
          {payload.hashtags.join(' ')}
          {photo}
          {!workspace.edit && (
            <div className="bar">
              <progress max={280} value={payload.weighted_length} aria-label="推文字数" />
              <b className={payload.weighted_length > 280 ? 'badge bad' : ''}>
                {payload.weighted_length} / 280
              </b>
            </div>
          )}
          <Interactions twitter />
        </article>
      )
    case 'facebook_page':
      return (
        <article className="post stack">
          <div className="inset stack">
            <SocialHeader settings={workspace.settings} />
            {body(payload.message)}
          </div>
          <div>
            {photo}
            <div className="external">
              <small>
                {payload.tracking_url
                  ? new URL(payload.tracking_url).hostname
                  : workspace.settings.social_handle}
              </small>
              <b>{payload.caption}</b>
            </div>
          </div>
          <div className="inset">
            <Interactions twitter={false} />
          </div>
        </article>
      )
    case 'facebook_group':
    case 'facebook_profile':
      return (
        <article className="post stack inset">
          <div className="note warn">人工发布图文包 · 不自动群发</div>
          <small>开场白</small>
          <h3>{payload.intro}</h3>
          <small>正文</small>
          {body(payload.body)}
          {photo}
          <p>{payload.rules_note}</p>
          {!workspace.dirty && <ManualPackage workspace={workspace} image={image} copyOnly />}
        </article>
      )
    case 'catalogue':
      return (
        <article className="post sheet inset stack">
          <b>PRODUCT SHEET</b>
          <h3>{payload.cover}</h3>
          {photo}
          {payload.sections.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
          <Specs values={payload.spec_table} />
          {cta}
        </article>
      )
    case 'email':
      return (
        <article className="post stack inset">
          <h3>
            <Icon name="mail" /> Subject · {payload.subject}
          </h3>
          {payload.salutation && <p>{payload.salutation}</p>}
          {body(payload.body)}
          {cta}
          {payload.signature && <p>{payload.signature}</p>}
          <div className="note warn">仅生成开发信草稿，不自动群发</div>
        </article>
      )
  }
}
function Evidence({ content, dirty }: { content: Content; dirty: boolean }) {
  const [status, setStatus] = useState('复制链接')
  return (
    <>
      <h3 className="divider">中英双语事实依据</h3>
      {!content.evidence_map.length && <p>暂无可引用的已核实参数。</p>}
      {content.evidence_map.map((item) => (
        <div key={item.key} className="evidence">
          <small>
            {fieldName(item.key)} · {item.source_ref}
          </small>
          <div className="pair">
            <span>{item.original}</span>
            <b>{item.translation}</b>
          </div>
        </div>
      ))}
      {!content.tracking_url ? (
        <small>无外链 · {content.payload.cta_text}</small>
      ) : dirty ? (
        <small>保存后将生成新版追踪链接及技术报文。</small>
      ) : (
        <>
          <div className="bar divider">
            <h3>渠道追踪链接 (UTM)</h3>
            <button
              className="link"
              onClick={async () =>
                setStatus((await copyText(content.tracking_url!)) ? '已复制' : '复制失败')
              }
            >
              <Icon name="copy" size={14} />
              {status}
            </button>
          </div>
          <small>
            {content.tracking_url.split('?')[0]} · {channels[content.channel]} · 已隐藏追踪参数
          </small>
          <details>
            <summary>查看技术报文（研发参考）</summary>
            <pre>{JSON.stringify(content.payload, null, 2)}</pre>
          </details>
        </>
      )}
    </>
  )
}
