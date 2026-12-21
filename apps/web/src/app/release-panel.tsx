import { useState } from 'react'
import { Icon } from './icons'
import {
  beijing,
  channels,
  eastern,
  fieldName,
  statuses,
  findingTips,
  zones,
  stamp,
} from './labels'
import { ManualPackage } from './manual-package'
import { inspectCopy } from './compliance-radar'
import type { Workspace } from './use-workspace'

function Radar({ workspace }: { workspace: Workspace }) {
  const { content, dirty, edit, setEdit, busy } = workspace
  const risks = inspectCopy(workspace)
  const report = !dirty && content?.report
  const blocked = report && report.findings.length > 0
  return (
    <section className="panel stack radar" id="radar">
      <div className="bar">
        <h2>
          <Icon name="radar" />
          出海防雷雷达
        </h2>
        {edit && (
          <a className="radar-link" href="#copy-editor">
            返回编辑
          </a>
        )}
        <small>实时检测</small>
      </div>
      <div
        className={'radar-status ' + (!content ? '' : risks.length ? 'warn' : 'ok')}
        role="status"
      >
        <span className="radar-dial">
          <Icon name={content && !risks.length ? 'check' : 'radar'} size={24} />
        </span>
        <div>
          <b>
            {!content
              ? '等待生成草稿'
              : risks.length
                ? '发现 ' + risks.length + ' 项出海雷区'
                : '实时检测未发现风险'}
          </b>
          <small>{dirty ? '本地编辑 · 尚未保存' : '以服务端正式预检为准'}</small>
        </div>
      </div>
      {!content && (
        <div className="radar-list">
          {['禁用词与无依据承诺', '行业声明与必填依据', '渠道字数与素材授权'].map((label) => (
            <div key={label}>
              <i />
              {label}
            </div>
          ))}
        </div>
      )}
      {risks.map(({ message, fix, action }, index) => (
        <div className="bar risk" key={index}>
          <span>{message}</span>
          {edit && fix && (
            <button className="link" disabled={busy} onClick={() => setEdit(fix)}>
              {action}
            </button>
          )}
        </div>
      ))}
      {risks.some((risk) => risk.fix) && !edit && workspace.access.operator && (
        <small>进入微调编辑，可逐项处理文案。</small>
      )}
      <div className="bar divider">
        <b>服务端正式预检</b>
        <span className={'badge ' + (!report ? '' : blocked ? 'bad' : 'ok')}>
          {!report ? (dirty ? '保存后重检' : '待预检') : blocked ? '已拦截' : '已通过'}
        </span>
      </div>
      {report &&
        report.findings.map((finding, index) => (
          <div key={index} className="note bad">
            {finding.owner} · {findingTips[finding.code] || finding.resolution}
            {['missing_reference', 'missing_fact'].includes(finding.code) &&
              ' · ' + fieldName(finding.path)}
          </div>
        ))}
    </section>
  )
}

function localMinute(instant: number, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(instant)
    .replace(' ', 'T')
}

// Try both sides of an offset transition. A missing or repeated wall minute needs a new choice.
function resolveMinute(local: string, zone: string) {
  const wall = Date.parse(local + ':00Z')
  if (!Number.isFinite(wall)) return
  const matches = new Set<number>()
  for (const probe of [wall - 86400000, wall, wall + 86400000]) {
    const offset = Date.parse(localMinute(probe, zone) + ':00Z') - probe
    const instant = wall - offset
    if (localMinute(instant, zone) === local) matches.add(instant)
  }
  if (matches.size === 1) return new Date([...matches][0]).toISOString()
}

export function ReleasePanel({ workspace, image }: { workspace: Workspace; image: string }) {
  const [verified, setVerified] = useState(false)
  const [scheduled, setScheduled] = useState(false)
  const [zone, setZone] = useState(workspace.settings.default_timezone)
  const [local, setLocal] = useState('')
  const instant = scheduled && local ? resolveMinute(local, zone) : undefined
  function tomorrow(hour: string) {
    const today = localMinute(Date.now(), eastern).slice(0, 10)
    const next = new Date(Date.parse(today + 'T00:00Z') + 86400000)
    setZone(eastern)
    setLocal(next.toISOString().slice(0, 10) + 'T' + hour)
  }
  const {
    content,
    access,
    attempt,
    check,
    run,
    publish,
    busy,
    dirty,
    navigate,
    space,
    connectors,
  } = workspace
  const passed = !dirty && content?.report?.findings.length === 0
  const locked = passed && !!content.approval_id
  const manual = content?.action === 'export'
  const live = connectors?.mode === 'live'
  const connected =
    (content?.channel === 'x' || content?.channel === 'facebook_page') &&
    connectors?.[content.channel].ready
  const canCheck = !!content && !dirty && access.dispatch && !busy && !!image
  return (
    <div className="stack release">
      <Radar workspace={workspace} />
      <section className="panel stack steps">
        <h2>
          <Icon name="audit" />
          核对与发布
        </h2>
        {content && (
          <small>
            {workspace.settings.store_name} · {space} · {channels[content.channel]} ·{' '}
            {manual ? '人工包' : live && connected ? '直发' : '草稿'}
            <br />
            目标账号 · {content.account_id}
          </small>
        )}
        {!locked && (!passed || access.owner) && (
          <>
            <label>
              <input
                type="checkbox"
                disabled={!canCheck}
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              已核对商品事实、译文、图片细节与目标账号
            </label>
            <button className="primary" disabled={!verified || !canCheck} onClick={check}>
              {access.owner ? '预检并确认定稿' : '运行发布前预检'}
            </button>
            {content && !access.dispatch && <small>请运营或负责人核对后预检。</small>}
          </>
        )}
        {locked && (
          <b className="success">
            <Icon name="check" />
            当前渠道已定稿
          </b>
        )}
        {passed && !locked && !access.owner && <small>预检已通过，请负责人确认定稿。</small>}
        {dirty ? (
          <small>请先保存或放弃微调。</small>
        ) : manual ? (
          <ManualPackage workspace={workspace} image={image} />
        ) : attempt ? (
          <div role="status" className={'note stack ' + statuses[attempt.status][1]}>
            <b>{statuses[attempt.status][0]}</b>
            {attempt.status === 'scheduled' && attempt.scheduled_for && (
              <small>北京时间 · {stamp(attempt.scheduled_for, beijing)}</small>
            )}
            <button className="link" onClick={() => navigate('records')}>
              前往发布记录查看
              <Icon name="arrow" size={15} />
            </button>
          </div>
        ) : (
          <>
            {locked && access.dispatch && (
              <>
                <div className="segments" role="group" aria-label="发布时间">
                  <button
                    disabled={busy}
                    aria-pressed={!scheduled}
                    onClick={() => setScheduled(false)}
                  >
                    立即发布
                  </button>
                  <button
                    disabled={busy}
                    aria-pressed={scheduled}
                    onClick={() => setScheduled(true)}
                  >
                    定时发布
                  </button>
                </div>
                {scheduled && (
                  <div className="schedule stack">
                    <label>
                      目标市场时区
                      <select
                        disabled={busy}
                        value={zone}
                        onChange={(e) => setZone(e.target.value)}
                      >
                        {zones(workspace.settings.default_timezone).map(({ zone, label }) => (
                          <option key={zone} value={zone}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      市场当地日期和时间
                      <input
                        type="datetime-local"
                        disabled={busy}
                        value={local}
                        onChange={(e) => setLocal(e.target.value)}
                      />
                    </label>
                    <div className="market-times">
                      {['09:00', '14:00'].map((hour) => (
                        <button key={hour} disabled={busy} onClick={() => tomorrow(hour)}>
                          明天美东 {hour}
                        </button>
                      ))}
                    </div>
                    <div className="market-times projection" aria-live="polite">
                      <div>
                        <small>目标时区时间</small>
                        <b>{instant ? local.replace('T', ' ') : '待选择'}</b>
                      </div>
                      <div>
                        <small>北京时间</small>
                        <b>
                          {instant
                            ? localMinute(Date.parse(instant), beijing).replace('T', ' ')
                            : '待选择'}
                        </b>
                      </div>
                    </div>
                    {local && !instant ? (
                      <small role="alert">该当地时间不存在或重复，请避开夏令时切换时段。</small>
                    ) : (
                      <small>请选择 1 分钟至 90 天后的时间，发布前将复核权限及素材授权。</small>
                    )}
                  </div>
                )}
              </>
            )}
            <button
              className={locked ? 'primary' : ''}
              disabled={
                !locked ||
                busy ||
                !access.dispatch ||
                !image ||
                (scheduled && !instant) ||
                !workspace.records.ready
              }
              onClick={() =>
                run(async () => {
                  const result = await publish(instant)
                  if (result.status === 'cancelled')
                    return workspace.caution('该排期已取消，请查看最新记录后再提交。')
                  workspace.tell(
                    result.status === 'scheduled'
                      ? live && connected
                        ? '定时排期已确认，可在发布记录中查看或取消。'
                        : '已安排本地任务，当前渠道未开启对外发布。'
                      : !live
                        ? '已提交本地任务，内容不会对外发送。'
                        : !connected
                          ? '已申请转存本地草稿，当前渠道未启用。'
                          : '发布任务已提交，请在发布记录中查看渠道回执。',
                  )
                })
              }
            >
              <Icon name="send" size={16} />
              {scheduled
                ? '确认定时排期'
                : !live
                  ? '保存至本地'
                  : !connected
                    ? '转存本地草稿'
                    : '确认公开发布'}
            </button>
            {!workspace.records.ready && workspace.records.failure && (
              <button onClick={workspace.records.retry}>发布记录未同步，点击重试</button>
            )}
            {content && (
              <small>
                {!live
                  ? '对外发布未开启，仅在本地处理。'
                  : !connected
                    ? '当前渠道未启用，无法外发。'
                    : '仅提交当前的 ' + channels[content.channel] + ' 定稿。'}
              </small>
            )}
          </>
        )}
      </section>
    </div>
  )
}
