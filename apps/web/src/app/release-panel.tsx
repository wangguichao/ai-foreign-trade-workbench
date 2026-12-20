import { useState } from 'react'
import { Icon } from './icons'
import { channels, fieldName, statuses } from './labels'
import { ManualPackage } from './manual-package'
import type { Workspace } from './use-workspace'

const groups = [
  ['禁用宣传语与承诺', 'banned_term', 'unsupported_claim'],
  ['素材权属与授权范围', 'media_rights'],
  ['商品必填参数与依据', 'missing_fact', 'aftermarket_statement', 'missing_reference'],
  ['渠道字数与图片限制', 'format_limit'],
  ['译文与内容版本', 'translation_unverified', 'stale_product', 'digest_mismatch'],
]
const tips: Record<string, string> = {
  banned_term: '含有禁用宣传语，请核对行业与商品禁用词',
  unsupported_claim: '移除无依据的承诺或认证宣称',
  media_rights: '核实素材权属、市场、渠道和有效期',
  missing_fact: '补齐参数与已核实依据',
  missing_reference: '请检查核验状态及 AI 引用权限',
  aftermarket_statement: '核对替换件声明及有依据的适配关系',
  format_limit: '字数或图片数量超限，请调整后重新生成',
  translation_unverified: '核对英文译文与原始证据',
  stale_product: '商品或草稿已有新版本，请重新生成',
  digest_mismatch: '内容或追踪链接与原版不符，请重新生成',
}
export function ReleasePanel({ workspace, image }: { workspace: Workspace; image: string }) {
  const [verified, setVerified] = useState(false)
  const { content, media, access, attempt, check, run, publish, busy, navigate, space } = workspace
  const report = content?.report
  const passed = !!report && !report.findings.length
  const locked = !!content?.approval_id
  const manual = content?.action === 'export'
  const live = workspace.connectors?.mode === 'live'
  const connected =
    (content?.channel === 'x' || content?.channel === 'facebook_page') &&
    workspace.connectors?.[content.channel].ready
  const canCheck = !!content && !locked && access.dispatch && !busy && !!image
  return (
    <div className="stack release">
      <section className="panel stack">
        <div className="bar">
          <h2>
            <Icon name="audit" />
            发布前预检
          </h2>
          <span className={'badge ' + (!report ? '' : passed ? 'ok' : 'bad')}>
            {!report ? '待预检' : passed ? '已通过' : '已拦截'}
          </span>
        </div>
        {content && (
          <small>
            示例出口店 · {space} · {channels[content.channel]} · {manual ? '人工导出' : '直发'}
          </small>
        )}
        <div className="checks">
          {groups.map(([title, ...codes]) => {
            const blocked = report?.findings.some((item) => codes.includes(item.code))
            const waiting =
              !report &&
              codes.includes('media_rights') &&
              media &&
              media.rights_status !== 'approved'
            return (
              <div className="bar" key={title}>
                <span>{title}</span>
                <span
                  className={'badge ' + (blocked ? 'bad' : report ? 'ok' : waiting ? 'warn' : '')}
                >
                  {blocked ? '需处理' : report ? '通过' : waiting ? '待复核' : '待检查'}
                </span>
              </div>
            )
          })}
        </div>
        {report?.findings.map((finding, index) => (
          <div key={index} className="note bad">
            <b>
              {finding.owner} · {tips[finding.code] || '请核对内容后重新预检'}
            </b>
            {['missing_reference', 'missing_fact'].includes(finding.code) && (
              <div>{fieldName(finding.path)}</div>
            )}
          </div>
        ))}
        {!content && <small>生成后，每个渠道单独预检和确认。</small>}
      </section>
      <section className="panel steps">
        <div className="step stack">
          <h3>
            <span>1</span>核对草稿
          </h3>
          {!passed ? (
            <>
              <label>
                <input
                  type="checkbox"
                  disabled={!canCheck}
                  checked={verified}
                  onChange={(event) => setVerified(event.target.checked)}
                />
                已核对商品事实、译文与素材授权
              </label>
              <button
                className="primary"
                disabled={!canCheck || !verified}
                onClick={() => check(false)}
              >
                运行发布前预检
              </button>
              {content && !access.dispatch && <small>请运营或负责人核对后预检。</small>}
            </>
          ) : (
            <b className="success">
              <Icon name="check" size={16} />
              预检已通过
            </b>
          )}
        </div>
        <div className="step stack">
          <h3>
            <span>2</span>负责人确认
          </h3>
          {locked ? (
            <b className="success">
              <Icon name="check" size={16} />
              当前渠道已定稿
            </b>
          ) : (
            <>
              <button
                className={passed ? 'primary' : ''}
                disabled={!passed || !access.owner || busy || !image}
                onClick={() => check(true)}
              >
                负责人确认定稿
              </button>
              {passed && !access.owner && <small>需负责人确认，可在「演示调试」切换岗位。</small>}
            </>
          )}
        </div>
        <div className="step stack">
          <h3>
            <span>3</span>
            {manual ? '人工交付' : '提交发布'}
          </h3>
          {manual ? (
            <ManualPackage workspace={workspace} image={image} />
          ) : attempt ? (
            <div role="status" className={'note stack ' + statuses[attempt.status][1]}>
              <b>已提交发布 · {statuses[attempt.status][0]}</b>
              <button className="link" onClick={() => navigate('records')}>
                前往发布记录查看
                <Icon name="arrow" size={15} />
              </button>
            </div>
          ) : (
            <>
              <button
                className={locked ? 'primary' : ''}
                disabled={!locked || busy || !access.dispatch || !image}
                onClick={() =>
                  run(async () => {
                    await publish()
                  })
                }
              >
                <Icon name="send" size={16} />
                {live ? (connected ? '确认公开发布' : '转存本地草稿') : '发布到所选渠道'}
              </button>
              {content && (
                <small>
                  {live && !connected
                    ? '当前渠道未启用，无法外发。'
                    : '仅提交当前的 ' + channels[content.channel] + ' 定稿。'}
                  {!access.dispatch && '请运营或负责人提交。'}
                </small>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}
