import { useEffect, useRef, useState } from 'react'
import { Scenario, type Role } from '@ftw/contracts'
import { RequestError, errorText } from './api'
import { Icon } from './icons'
import { roles, scenarios } from './labels'
import type { Workspace } from './use-workspace'

export function DemoDrawer({
  workspace,
  switchRole,
  close,
}: {
  workspace: Workspace
  switchRole: (role: Role) => void
  close: () => void
}) {
  const { role, api, scenario, setScenario, content, attempt, publish, access } = workspace
  const { connectors } = workspace
  const mock = connectors?.mode === 'mock'
  const dialog = useRef<HTMLDialogElement>(null)
  const [result, setResult] = useState('')
  const [running, setRunning] = useState(false)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  async function test(duplicate: boolean) {
    setResult('')
    setRunning(true)
    try {
      if (duplicate) {
        const first = attempt ?? (await publish())
        const second = await publish()
        setResult(
          first.attempt_id === second.attempt_id
            ? '服务端返回原发布尝试，未重复发帖。'
            : '返回记录不一致，请暂停操作并核查审计。',
        )
      } else {
        await api('contents/' + (content?.version_id || 'demo') + '/approvals', 'approval', {})
        setResult('未收到预期的权限拦截，请核查岗位授权。')
      }
    } catch (reason) {
      setResult(
        reason instanceof RequestError
          ? '服务端返回 ' +
              reason.status +
              ' · ' +
              reason.message +
              '。审计请求号 ' +
              reason.requestId
          : errorText(reason),
      )
    } finally {
      setRunning(false)
      workspace.refreshAudit()
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label="演示调试"
      onCancel={(event) => {
        event.preventDefault()
        if (!running) close()
      }}
      onClick={(event) => {
        if (event.target === dialog.current && !running) close()
      }}
    >
      <div className="drawer stack">
        <div className="bar">
          <h2>演示调试</h2>
          <button onClick={close} disabled={running} aria-label="关闭演示调试">
            <Icon name="close" />
          </button>
        </div>
        <p className="note warn">切换岗位会丢弃未保存的表单。实时发布模式下禁用提交演练。</p>
        {workspace.ai && (
          <div className="note stack">
            <b>AI 引擎</b>
            <small>
              文案 · {workspace.ai.text.ready ? '实时 ' + workspace.ai.text.model : '离线模拟'}
            </small>
            <small>
              生图 · {workspace.ai.image.ready ? '实时 ' + workspace.ai.image.model : '离线模拟'}
            </small>
          </div>
        )}
        {connectors && (
          <div className="note stack">
            <b>渠道连接状态</b>
            <small>
              Facebook 专页 · {mock ? '模拟' : connectors.facebook_page.ready ? '已连接' : '未配置'}
            </small>
            <small>X · {mock ? '模拟' : connectors.x.ready ? '已连接' : '未配置'}</small>
            <small>WordPress · {mock ? '模拟' : '暂缓实测'}</small>
            {!mock && <small>已连接仅表示配置齐全，实际权限需通过渠道核实。</small>}
          </div>
        )}
        <h3>演示身份切换</h3>
        <small>默认负责人可独立完成从建档到发布的全部步骤。其他岗位用于团队协作演练。</small>
        {(Object.keys(roles) as Role[]).map((value) => (
          <button
            className="choice"
            key={value}
            aria-pressed={role === value}
            disabled={running}
            onClick={() => (value === role ? close() : switchRole(value))}
          >
            <b>{value}</b>
            <small>{roles[value]}</small>
          </button>
        ))}
        <label>
          模拟渠道返回场景
          <select
            value={scenario}
            disabled={running || !mock}
            onChange={(event) => setScenario(Scenario.parse(event.target.value))}
          >
            {Scenario.options.map((value) => (
              <option value={value} key={value}>
                {scenarios[value]}
              </option>
            ))}
          </select>
        </label>
        <small>仅对当前工作区的新提交生效。已提交版本沿用原场景。</small>
        <h3>验收演练</h3>
        <button
          disabled={
            !mock ||
            running ||
            !content?.approval_id ||
            content.action !== 'publish' ||
            !access.dispatch
          }
          onClick={() => void test(true)}
        >
          测试重复提交防重（同版幂等验证）
        </button>
        <small>运营或负责人可对已锁版直发稿演练。首次演练会提交当前稿件，并以相同请求复查。</small>
        <button disabled={running || access.owner} onClick={() => void test(false)}>
          测试当前岗位越权锁版（403 拦截与审计留痕）
        </button>
        {access.owner && <small>仅其他岗位可演练越权锁版。</small>}
        {result && (
          <p role="status" className="note">
            {result}
          </p>
        )}
      </div>
    </dialog>
  )
}
