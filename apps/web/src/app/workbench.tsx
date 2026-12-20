'use client'
import { useState } from 'react'
import type { Role } from '@ftw/contracts'
import type { Space } from './api'
import { Icon, Sail } from './icons'
import { initialSelection, useWorkspace, type Page, type Selection } from './use-workspace'
import { MarketingStudio } from './marketing-studio'
import { ProductCenter } from './product-center'
import { PublishRecords } from './publish-records'
import { AuditCenter } from './audit-center'
import { DemoDrawer } from './demo-drawer'

const modules = {
  studio: ['AI 营销工作室', '选择商品和主图，逐渠道核对英文草稿并确认发布。'],
  products: ['商品中心', '维护商品规格与证据来源，供批发和零售团队共同使用。'],
  records: ['发布记录', '跟进各渠道的发布结果，遇到超时先查证平台回执。'],
  audit: ['团队与审计', '查看岗位分工，追溯每次确认、发布与拦截。'],
}
const plans = [
  ['quote', '询盘与报价', 'P2'],
  ['truck', '仓配与售后', 'P3'],
  ['wallet', '资金与合规', 'P4'],
] as const
type Session = { role: Role; space: Space; initial: Selection; start: Page }
export default function Workbench({ port }: { port: string }) {
  const [session, change] = useState<Session>({
    role: '运营',
    space: 'B2B',
    initial: initialSelection,
    start: 'studio',
  })
  return <Shell key={session.role + session.space} port={port} session={session} change={change} />
}
function Shell({
  port,
  session,
  change,
}: {
  port: string
  session: Session
  change: (value: Session) => void
}) {
  const workspace = useWorkspace({ port, ...session })
  const { page, role, space, selection, navigate, notice, error, dismiss, loaded, busy } = workspace
  const [demo, setDemo] = useState(false)
  function switchRole(next: Role) {
    change({
      ...session,
      role: next,
      initial: selection,
      start: next === '财务' ? 'audit' : role === '财务' ? 'studio' : page,
    })
  }
  return (
    <>
      <aside className="sidebar">
        <div className="brand">
          <Sail />
          <div>
            远帆工作台<small>中国出海业务中心</small>
          </div>
        </div>
        <div className="spaces" role="group" aria-label="工作区">
          {(['B2B', 'B2C'] as const).map((value) => (
            <button
              key={value}
              aria-pressed={space === value}
              disabled={busy}
              onClick={() => {
                if (space !== value)
                  change({ role, space: value, start: page, initial: initialSelection })
              }}
            >
              {value} {value === 'B2B' ? '批发' : '零售'}
            </button>
          ))}
        </div>
        <nav aria-label="业务工作区">
          {(Object.keys(modules) as Page[]).map((key) => (
            <button
              key={key}
              aria-current={page === key ? 'page' : undefined}
              onClick={() => navigate(key)}
              disabled={busy}
            >
              <Icon name={key} />
              {modules[key][0]}
            </button>
          ))}
        </nav>
        <div className="plans">
          <small>规划中</small>
          {plans.map(([icon, name, phase]) => (
            <div key={phase}>
              <Icon name={icon} />
              {name}
              <small>{phase}</small>
            </div>
          ))}
        </div>
        <svg className="waves" viewBox="0 0 210 126" fill="none" aria-hidden="true">
          {Array.from({ length: 12 }, (_, index) => (
            <path
              key={index}
              d="M-20 77Q33 20 91 47T235 11"
              transform={'translate(0 ' + index * 5 + ')'}
              stroke="currentColor"
            />
          ))}
        </svg>
      </aside>
      <div className="shell">
        <header className="topbar bar">
          <div>
            <h1>{modules[page][0]}</h1>
            <p>{modules[page][1]}</p>
          </div>
          <div className="row">
            <span className="identity">
              <Icon name="user" size={16} />
              示例出口店 · {role}
            </span>
            {workspace.connectors && (
              <small>
                {workspace.ai?.mode === 'live' ? '实时 AI' : '模拟 AI'} ·{' '}
                {workspace.connectors.mode === 'live' ? '实时发布' : '模拟发布'}
              </small>
            )}
            <button
              className="quiet"
              aria-expanded={demo}
              onClick={() => setDemo(true)}
              disabled={busy}
            >
              <Icon name="settings" size={16} />
              演示调试
            </button>
          </div>
        </header>
        <main aria-busy={busy}>
          {(error || notice) && (
            <div
              role={error ? 'alert' : 'status'}
              className={'message bar ' + (error ? 'bad' : 'ok')}
            >
              {error || notice}
              {loaded ? (
                <button className="link" aria-label="关闭提示" onClick={dismiss}>
                  <Icon name="close" />
                </button>
              ) : (
                <button onClick={workspace.retry}>重试</button>
              )}
            </div>
          )}
          {!loaded ? (
            !error && <p>正在读取工作区…</p>
          ) : (
            <>
              {page === 'studio' && <MarketingStudio workspace={workspace} />}
              {page === 'products' && <ProductCenter workspace={workspace} />}
              {page === 'records' && <PublishRecords workspace={workspace} />}
              {page === 'audit' && <AuditCenter key={workspace.auditKey} workspace={workspace} />}
            </>
          )}
        </main>
      </div>
      {demo && (
        <DemoDrawer workspace={workspace} switchRole={switchRole} close={() => setDemo(false)} />
      )}
    </>
  )
}
