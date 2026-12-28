'use client'
import { useEffect, useState } from 'react'
import type { Role, Data } from '@ftw/contracts'
import { createApi, errorText, type Space } from './api'
import { Icon, Sail } from './icons'
import {
  initialSelection,
  useWorkspace,
  type Page,
  type Selection,
  type Workspace,
} from './use-workspace'
import { Lightbox } from './photo-viewer'
import { MarketingStudio } from './marketing-studio'
import { ProductCenter } from './product-center'
import { PublishRecords } from './publish-records'
import { InquiryCenter } from './inquiry-center'
import { FulfillmentCenter } from './fulfillment-center'
import { AuditCenter } from './audit-center'
import { PasswordForm, SettingsPanel } from './settings-panel'
import { TodayDesk } from './today-desk'
import { FinanceCenter } from './finance-center'
import './finance.css'

const modules = {
  grid: ['今日决策', '按岗位查看待办、截止时间和原始依据。'],
  studio: ['AI 营销工作室', '选择商品和主图，逐渠道核对英文草稿并确认发布。'],
  products: ['商品中心', '维护商品规格与证据来源，供批发和零售团队共同使用。'],
  records: ['发布记录', '跟进各渠道的发布结果，遇到超时先查证平台回执。'],
  quote: ['询盘与报价', '从买家原话追溯沟通依据，核对成本变化与交接条件。'],
  truck: ['订单与仓配', '核对生产交接与发货放行，追踪海外仓库存和赔付到账。'],
  wallet: ['资金与合规', '对照到账、费用与经营利润，跟进合规复核和举证。'],
  settings: ['店铺与渠道', '管理店铺信息、渠道授权、团队账号与个人密码。'],
  audit: ['团队与审计', '查看岗位分工，追溯每次确认、发布与拦截。'],
}
type Session = { role: Role; space: Space; initial: Selection; start: Page; me: Data<'me'> }
export default function Workbench({ port }: { port: string }) {
  const [session, change] = useState<Session>()
  const [busy, pending] = useState(true)
  const [checking, setChecking] = useState(true)
  const [error, warn] = useState('')
  async function enter(body?: object) {
    pending(true)
    warn('')
    try {
      const api = createApi(port, 'B2B')
      if (body) await api('auth/login', 'ok', body)
      else if (!(await api('auth/status', 'authStatus')).authenticated) return
      const me = await api('auth/me', 'me')
      change({
        me,
        role: me.role,
        space: 'B2B',
        initial: initialSelection,
        start: me.role === '财务' ? 'audit' : 'studio',
      })
    } catch (err) {
      warn(errorText(err))
    } finally {
      pending(false)
    }
  }
  useEffect(() => {
    const leave = () => change(undefined)
    window.addEventListener('signed-out', leave)
    void enter().finally(() => setChecking(false))
    return () => window.removeEventListener('signed-out', leave)
  }, [])
  if (checking)
    return (
      <main className="login">
        <div className="row" role="status">
          <Sail />
          正在检查登录状态…
        </div>
      </main>
    )
  if (!session)
    return (
      <main className="login">
        <form
          className="panel stack"
          onSubmit={(e) => {
            e.preventDefault()
            void enter(Object.fromEntries(new FormData(e.currentTarget)))
          }}
        >
          <div className="row">
            <Sail />
            <h1>远帆工作台</h1>
          </div>
          <div>
            <h2>登录工作台</h2>
            <p>使用团队分配的账号，继续管理商品与海外营销。</p>
          </div>
          <label>
            邮箱
            <input
              required
              type="email"
              name="email"
              autoComplete="username"
              placeholder="工作邮箱"
            />
          </label>
          <label>
            密码
            <input
              required
              type="password"
              name="password"
              autoComplete="current-password"
              placeholder="输入密码"
            />
          </label>
          {error && (
            <p role="alert" className="note bad">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? '正在连接…' : '登录'}
          </button>
          <small>如需开通账号，请联系店铺负责人或管理员。</small>
        </form>
      </main>
    )
  if (session.me.must_change_password) {
    const api = createApi(port, session.space)
    const submit = async (input?: object) => {
      pending(true)
      warn('')
      try {
        if (input) {
          await api('auth/password', 'ok', input)
          change({ ...session, me: { ...session.me, must_change_password: false } })
        } else {
          await api('auth/logout', 'ok', {})
          change(undefined)
        }
      } catch (err) {
        warn(errorText(err))
      } finally {
        pending(false)
      }
    }
    return (
      <main className="login">
        <div className="stack">
          <PasswordForm busy={busy} requiredChange onSave={submit} />
          {error && (
            <p role="alert" className="note bad">
              {error}
            </p>
          )}
          <button disabled={busy} onClick={() => submit()}>
            退出登录
          </button>
        </div>
      </main>
    )
  }
  return (
    <Shell key={session.me.user_id + session.space} port={port} session={session} change={change} />
  )
}
function FloatingToast({ workspace }: { workspace: Workspace }) {
  const { toast, loaded, retry, dismiss } = workspace
  const [hidden, hide] = useState<typeof toast>()
  useEffect(() => {
    if (toast?.tone !== 'ok') return
    const timer = window.setTimeout(dismiss, 8000)
    return () => window.clearTimeout(timer)
  }, [toast, dismiss])
  if (!toast || hidden === toast) return null
  const success = toast.tone === 'ok'
  return (
    <div className={'message floating-toast ' + toast.tone} role={success ? 'status' : 'alert'}>
      <Icon name={success ? 'check' : 'alert'} size={20} />
      <span>{toast.text}</span>
      {!loaded && <button onClick={retry}>重试</button>}
      <button
        className="quiet"
        aria-label="关闭提示"
        onClick={() => (loaded ? dismiss() : hide(toast))}
      >
        <Icon name="close" />
      </button>
    </div>
  )
}

function Shell({
  port,
  session,
  change,
}: {
  port: string
  session: Session
  change: (value?: Session) => void
}) {
  const workspace = useWorkspace({ port, ...session })
  const { page, role, space, selection, navigate, lightbox, error, loaded, busy } = workspace
  const { me } = session
  const toast = <FloatingToast workspace={workspace} />
  const switchingDisabled = busy || workspace.dirty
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
              disabled={switchingDisabled}
              onClick={() => {
                if (space !== value)
                  change({ ...session, space: value, start: page, initial: initialSelection })
              }}
            >
              {value} {value === 'B2B' ? '批发' : '零售'}
            </button>
          ))}
        </div>
        <nav aria-label="业务工作区">
          {(Object.keys(modules) as Page[])
            .filter(
              (key) => role !== '财务' || ['grid', 'wallet', 'audit', 'settings'].includes(key),
            )
            .filter((key) => key !== 'quote' || workspace.access.operator)
            .filter((key) => key !== 'truck' || workspace.access.documents)
            .map((key) => (
              <button
                key={key}
                aria-current={page === key ? 'page' : undefined}
                onClick={() => navigate(key)}
                disabled={switchingDisabled}
              >
                <Icon name={key} />
                {modules[key][0]}
              </button>
            ))}
        </nav>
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
              {me.workspace_settings.store_name} · {me.display_name}（{role}）
            </span>
            <button
              className="quiet"
              disabled={busy}
              onClick={() =>
                workspace.run(async () => {
                  await workspace.api('auth/logout', 'ok', {})
                  change()
                })
              }
            >
              退出登录
            </button>
          </div>
        </header>
        <main aria-busy={busy}>
          {!loaded ? (
            error ? (
              <button onClick={workspace.retry}>重新加载工作区</button>
            ) : (
              <p>正在读取工作区…</p>
            )
          ) : (
            <>
              {page === 'grid' && <TodayDesk w={workspace} />}
              {page === 'wallet' && <FinanceCenter w={workspace} />}
              {page === 'settings' && (
                <SettingsPanel
                  workspace={workspace}
                  update={(next) => change({ ...session, me: next })}
                />
              )}
              {page === 'studio' && (
                <MarketingStudio key={selection.productId} workspace={workspace} />
              )}
              {page === 'products' && <ProductCenter workspace={workspace} />}
              {page === 'truck' && workspace.access.documents && (
                <FulfillmentCenter workspace={workspace} />
              )}
              {page === 'records' && <PublishRecords workspace={workspace} />}
              {page === 'quote' && workspace.access.operator && (
                <InquiryCenter workspace={workspace} />
              )}
              {page === 'audit' && <AuditCenter key={workspace.auditKey} workspace={workspace} />}
            </>
          )}
        </main>
      </div>
      {/* A native modal is above every document z-index. Keep the toast in its top layer. */}
      {lightbox ? (
        <Lightbox workspace={workspace} photo={lightbox}>
          {toast}
        </Lightbox>
      ) : (
        toast
      )}
    </>
  )
}
