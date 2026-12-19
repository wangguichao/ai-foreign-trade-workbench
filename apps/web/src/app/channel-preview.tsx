import { useState } from 'react'
import type { Content, Payload } from '@ftw/contracts'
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
export function ChannelPreview({ workspace, image }: { workspace: Workspace; image: string }) {
  const { content, contents, busy, selectChannel, product, selection } = workspace
  return (
    <section id="preview" className="panel stack">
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
                disabled={busy}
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
      {content ? (
        <div key={content.version_id} className="stack">
          <Preview workspace={workspace} image={image} />
          <Evidence content={content} />
        </div>
      ) : (
        <div className="canvas">
          <div className="sample">
            <div className="bar">
              <span className="avatar">
                <Sail />
              </span>
              <span className="sample-line" />
              <Icon name="globe" />
            </div>
            {image ? (
              <img className="hero" src={image} alt="已选商品主图" />
            ) : (
              <svg viewBox="0 0 320 160" className="ocean" aria-hidden="true">
                <circle cx="220" cy="62" r="31" fill="#f6d48a" />
                <path d="M0 118Q50 90 145 111T320 99V160H0Z" fill="#93d5c3" />
                <path d="M155 16L94 107H155Z" fill="#13544b" />
                <path d="M162 40L205 107H162Z" fill="#fff" />
                <path d="M89 114H211L191 130H108Z" fill="#173a40" />
                <path d="M0 123Q62 112 138 128T320 112V160H0Z" fill="#409584" />
                <path d="M0 145Q54 133 126 144T320 132V160H0Z" fill="#227667" />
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
function Body({ text, url }: { text: string; url: string }) {
  return <p className="copy">{text.replaceAll(url, 'example.invalid/p/…')}</p>
}
function SocialHeader({ twitter }: { twitter: boolean }) {
  return (
    <div className="row">
      <span className="avatar">
        <Sail />
      </span>
      <div>
        <b>Yuanfan Export</b>
        <small>{twitter ? '@yuanfan_demo' : 'Facebook · 专页'}</small>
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
  const payload: Payload = workspace.content.payload
  const photo = image ? (
    <img className="hero" src={image} alt={payload.alt_text[0]} />
  ) : (
    <p>正在读取商品主图…</p>
  )
  const body = (text: string) => <Body text={text} url={payload.tracking_url} />
  const cta = (
    <span className="cta">
      Request Quote <Icon name="arrow" size={15} />
    </span>
  )
  switch (payload.channel) {
    case 'wordpress':
      return (
        <>
          <article className="post site">
            <div className="site-header">
              <Sail />
              <b>Yuanfan Export</b>
              <Icon name="globe" />
            </div>
            <div className="inset stack">
              <small>example.invalid / {payload.slug.replace(/[0-9a-f-]{32,}/gi, '…')}</small>
              {photo}
              <h3>{payload.title}</h3>
              <b>Specification Sheet</b>
              <Specs values={payload.spec_table} />
              {body(payload.body_html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?p>/gi, ''))}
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
          <SocialHeader twitter />
          {body(payload.text)}
          {payload.hashtags.join(' ')}
          {photo}
          <div className="bar">
            <progress max={280} value={payload.weighted_length} aria-label="推文字数" />
            <b className={payload.weighted_length > 280 ? 'badge bad' : ''}>
              {payload.weighted_length} / 280
            </b>
          </div>
          <Interactions twitter />
        </article>
      )
    case 'facebook_page':
      return (
        <article className="post stack">
          <div className="inset stack">
            <SocialHeader twitter={false} />
            {body(payload.message)}
          </div>
          <div>
            {photo}
            <div className="external">
              <small>{new URL(payload.tracking_url).hostname}</small>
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
          <ManualPackage workspace={workspace} image={image} copyOnly />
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
function Evidence({ content }: { content: Content }) {
  const [status, setStatus] = useState('复制链接')
  return (
    <>
      <h3 className="divider">商品事实中英对照</h3>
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
      <div className="bar divider">
        <h3>渠道追踪链接 (UTM)</h3>
        <button
          className="link"
          onClick={async () =>
            setStatus((await copyText(content.tracking_url)) ? '已复制' : '复制失败')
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
  )
}
