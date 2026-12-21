import { useEffect, useState } from 'react'
import { Role, Settings, credentialKeys, type Data } from '@ftw/contracts'
import { channels, stamp } from './labels'
import { errorText } from './api'
import type { Workspace } from './use-workspace'

type Props = { workspace: Workspace; update: (next: Data<'me'>) => void }
const fields: Record<keyof Settings, string> = {
  brand_name: '英文品牌名',
  store_name: '店铺名',
  social_handle: '社媒展示账号',
  landing_url: '官网落地页（选填）',
  cta_text: '询盘引导语',
  default_timezone: '目标市场时区',
}
const credentialLabels: Record<string, string> = {
  X_USER_ID: '用户 ID（选填）',
  X_OAUTH2_ACCESS_TOKEN: 'OAuth 2.0 访问令牌',
  X_OAUTH2_CLIENT_ID: '客户端 ID',
  X_OAUTH2_CLIENT_SECRET: '客户端密钥',
  X_OAUTH2_REFRESH_TOKEN: '刷新令牌',
  X_API_KEY: 'API Key',
  X_API_SECRET: 'API Secret',
  X_ACCESS_TOKEN: 'Access Token',
  X_ACCESS_TOKEN_SECRET: 'Access Token Secret',
  FACEBOOK_PAGE_ID: '专页 ID',
  FACEBOOK_PAGE_ACCESS_TOKEN: '专页访问令牌',
  WORDPRESS_URL: '站点 HTTPS 地址',
  WORDPRESS_USERNAME: '用户名',
  WORDPRESS_APP_PASSWORD: '应用程序密码',
}
function ChannelCard({
  workspace,
  info,
  refresh,
  manage,
}: {
  workspace: Workspace
  info: Data<'connection'>
  refresh: () => Promise<void>
  manage: boolean
}) {
  const { busy, api, run, tell, caution } = workspace
  const { channel, source, last_test } = info
  const [legacy, select] = useState(false)
  const path = 'connectors/' + channel
  function save(form: HTMLFormElement, clear = false) {
    if (clear && !window.confirm('清空页面凭据后，将回退到服务器环境配置。确认继续？')) return
    const config = clear
      ? null
      : Object.fromEntries(Array.from(new FormData(form)).filter(([, v]) => v))
    void run(async () => {
      await api(path + '/credentials', 'ok', { config })
      form.reset()
      await refresh()
      tell('渠道配置已更新，请重新测试连接并核对目标账号。')
    })
  }
  return (
    <form
      autoComplete="off"
      className="panel stack"
      onSubmit={(e) => {
        e.preventDefault()
        save(e.currentTarget)
      }}
    >
      <div className="bar">
        <h3>{channels[channel]}</h3>
        <span className="badge">
          {{ none: '未配置', environment: '已通过环境配置', page: '已通过页面配置' }[source]}
        </span>
      </div>
      <small>
        {last_test
          ? stamp(last_test.at, workspace.settings.default_timezone) + ' · ' + last_test.message
          : '尚未测试连接'}
      </small>
      {info.unavailable && (
        <p className="note bad">凭据无法解密，已暂停连接。请检查服务器加密密钥或重新保存凭据。</p>
      )}
      {channel === 'wordpress' && <small>支持身份校验，文章请在站点后台发布。</small>}
      {manage && (
        <>
          <button
            type="button"
            disabled={busy || info.unavailable || source === 'none'}
            onClick={() =>
              run(async () => {
                const result = await api(path + '/test', 'connection', {})
                await refresh()
                if (result.last_test)
                  (result.last_test.ok ? tell : caution)(result.last_test.message)
              })
            }
          >
            测试连接
          </button>
          <details>
            <summary>{source === 'page' ? '替换或清空凭据' : '配置连接'}</summary>
            <div className="stack">
              {channel === 'x' && (
                <>
                  <label>
                    授权方式
                    <select
                      disabled={busy}
                      value={legacy ? '1' : '2'}
                      onChange={(e) => select(e.target.value === '1')}
                    >
                      <option value="2">OAuth 2.0</option>
                      <option value="1">OAuth 1.0a</option>
                    </select>
                  </label>
                  {!legacy && (
                    <small>
                      填入访问令牌即可测试。自动续期需提供客户端 ID 和刷新令牌，机密客户端还需密钥。
                    </small>
                  )}
                </>
              )}
              {credentialKeys[channel]
                .filter(
                  (k) => channel !== 'x' || k === 'X_USER_ID' || k.includes('OAUTH2') !== legacy,
                )
                .map((key) => (
                  <label key={key}>
                    {credentialLabels[key]}
                    <input
                      name={key}
                      disabled={busy}
                      type={/ID$|USERNAME$|URL$/.test(key) ? 'text' : 'password'}
                      autoComplete="off"
                    />
                  </label>
                ))}
              <small>
                凭据加密保存，已存内容不会回显。保存将替换整组凭据并重置该渠道的定稿确认。
              </small>
              <button className="primary" disabled={busy}>
                保存凭据
              </button>
              {source === 'page' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={(e) => save(e.currentTarget.form!, true)}
                >
                  清空页面配置
                </button>
              )}
            </div>
          </details>
        </>
      )}
    </form>
  )
}

export function SettingsPanel({ workspace, update }: Props) {
  const { me, api, run, busy, role, tell } = workspace
  const manage = role === '管理员' || role === '负责人'
  const [team, setTeam] = useState<Data<'users'>>([])
  const [cards, setCards] = useState<Data<'connections'>>([])
  const [error, warn] = useState('')
  useEffect(() => {
    let active = true
    void Promise.all([
      manage ? api('users', 'users') : [],
      role !== '财务' ? api('connectors/configuration', 'connections') : [],
    ])
      .then(([users, channels]) => {
        if (active) {
          setTeam(users)
          setCards(channels)
        }
      })
      .catch((reason) => {
        if (active) warn(errorText(reason))
      })
    return () => {
      active = false
    }
  }, [api, manage, role])
  async function refresh() {
    setCards(await api('connectors/configuration', 'connections'))
    workspace.setConnectors(await api('connectors/status', 'connectorStatus'))
  }
  return (
    <div className="stack shop">
      {error && (
        <p role="alert" className="note bad">
          {error}
        </p>
      )}
      <form
        className="panel stack"
        id="password"
        onSubmit={(e) => {
          e.preventDefault()
          const form = e.currentTarget
          const input = Object.fromEntries(new FormData(form))
          void run(async () => {
            await api('auth/password', 'ok', input)
            form.reset()
            update({ ...me, must_change_password: false })
          }, '密码已更新，其他会话已退出。')
        }}
      >
        <h2>个人密码</h2>
        <div className="shop-grid">
          <label>
            当前密码
            <input
              required
              type="password"
              name="current_password"
              autoComplete="current-password"
            />
          </label>
          <label>
            新密码（至少 8 位）
            <input
              required
              minLength={8}
              type="password"
              name="new_password"
              autoComplete="new-password"
            />
          </label>
          <button disabled={busy}>修改密码</button>
        </div>
      </form>
      {role !== '财务' && (
        <>
          <form
            className="panel stack"
            onSubmit={(e) => {
              e.preventDefault()
              const values = Object.fromEntries(new FormData(e.currentTarget))
              const data = Settings.safeParse({
                ...values,
                landing_url: values.landing_url || null,
              })
              if (!data.success) {
                warn('请检查' + fields[data.error.issues[0].path[0] as keyof Settings] + '的格式')
                return
              }
              warn('')
              void run(async () => {
                const next = await api('settings', 'settings', data.data)
                update({ ...me, workspace_settings: next })
                tell('店铺设置已保存。修改官网或询盘引导语后请重新生成文案。')
              })
            }}
          >
            <h2>品牌与落地页</h2>
            <div className="shop-grid">
              {(Object.keys(fields) as (keyof Settings)[]).map((k) => (
                <label key={k}>
                  {fields[k]}
                  <input
                    name={k}
                    defaultValue={workspace.settings[k] ?? ''}
                    disabled={!manage || busy}
                    placeholder={
                      k === 'landing_url' ? 'https://' : k === 'social_handle' ? '@' : undefined
                    }
                  />
                </label>
              ))}
            </div>
            <div className="bar">
              <small>仅支持公开 HTTPS 官网。留空时，文案末尾将使用不含链接的询盘引导语。</small>
              {manage && (
                <button className="primary" disabled={busy}>
                  保存店铺设置
                </button>
              )}
            </div>
          </form>
          <div>
            <h2>渠道连接 · {workspace.space}</h2>
            <small>
              测试仅查询账号身份，不发布内容。
              {workspace.connectors?.mode === 'live'
                ? '已启用渠道发布。'
                : '服务器未启用对外发布。'}
            </small>
          </div>
          <div className="shop-grid">
            {cards.map((info) => (
              <ChannelCard key={info.channel} {...{ info, workspace, manage, refresh }} />
            ))}
          </div>
        </>
      )}
      {manage && (
        <section className="panel stack">
          <h2>团队账号</h2>
          {team.map((member) => (
            <div className="bar" key={member.user_id}>
              <span>
                {member.display_name} · {member.role}
                <small>{member.email}</small>
              </span>
              <span>{member.status === 'active' ? '使用中' : '已停用'}</span>
              {member.user_id !== me.user_id && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      setTeam(
                        await api('users', 'users', {
                          user_id: member.user_id,
                          status: member.status === 'active' ? 'disabled' : 'active',
                        }),
                      )
                    }, '成员状态已更新。')
                  }
                >
                  {member.status === 'active' ? '停用' : '启用'}
                </button>
              )}
            </div>
          ))}
          <form
            className="stack divider"
            onSubmit={(e) => {
              e.preventDefault()
              const form = e.currentTarget
              const input = Object.fromEntries(new FormData(form))
              void run(async () => {
                setTeam(await api('users', 'users', input))
                form.reset()
              }, '账号已创建，请提醒成员首次登录后修改密码。')
            }}
          >
            <h3>新增成员</h3>
            <div className="shop-grid">
              <label>
                成员邮箱
                <input type="email" name="email" required />
              </label>
              <label>
                显示名
                <input name="display_name" required />
              </label>
              <label>
                岗位
                <select name="role">
                  {Role.options.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label>
                初始密码
                <input
                  required
                  minLength={8}
                  type="password"
                  name="password"
                  autoComplete="new-password"
                />
              </label>
              <button disabled={busy}>创建账号</button>
            </div>
          </form>
        </section>
      )}
    </div>
  )
}
