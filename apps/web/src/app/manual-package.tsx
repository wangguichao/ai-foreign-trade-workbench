import { useState } from 'react'
import type { Content } from '@ftw/contracts'
import { approvalBody } from './api'
import { channels } from './labels'
import { Icon } from './icons'
import type { Workspace } from './use-workspace'

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const input = document.createElement('textarea')
    input.value = text
    document.body.append(input)
    try {
      input.select()
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      input.remove()
    }
  }
}
function manualText({ payload }: Content) {
  switch (payload.channel) {
    case 'facebook_group':
    case 'facebook_profile':
      return payload.body.startsWith(payload.intro + '\n')
        ? payload.body
        : payload.intro + '\n' + payload.body
    case 'email':
      return ['Subject: ' + payload.subject, payload.salutation, payload.body, payload.signature]
        .filter(Boolean)
        .join('\n\n')
    case 'catalogue':
      return [payload.cover, ...payload.sections, payload.contact_cta].join('\n')
    default:
      return ''
  }
}
function download(content: Content, image: string, text: string) {
  const doc = document.implementation.createHTMLDocument(channels[content.channel])
  const charset = doc.createElement('meta')
  charset.setAttribute('charset', 'utf-8')
  doc.head.append(charset)
  const heading = doc.createElement('h1')
  heading.textContent = channels[content.channel] + ' · 营销发布资料'
  const photo = doc.createElement('img')
  photo.src = image
  photo.alt = content.payload.alt_text[0]
  photo.style.maxWidth = '100%'
  const copy = doc.createElement('p')
  copy.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere'
  copy.textContent = text
  const note = doc.createElement('small')
  note.textContent =
    '仅供人工核对，未自动发送。' +
    ('rules_note' in content.payload ? content.payload.rules_note : '')
  doc.body.append(heading, photo, copy, note)
  const url = URL.createObjectURL(
    new Blob(['<!doctype html>', doc.documentElement.outerHTML], {
      type: 'text/html;charset=utf-8',
    }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = channels[content.channel] + '.html'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function ManualPackage({
  workspace,
  image,
  copyOnly = false,
}: {
  workspace: Workspace
  image: string
  copyOnly?: boolean
}) {
  const { content, api, access, busy, run } = workspace
  const [result, tell] = useState('')
  const enabled = access.owner && !!content.approval_id && !busy && !!image
  function deliver(copy: boolean) {
    if (!enabled) return
    tell('')
    void run(async () => {
      const path = 'contents/' + content.version_id
      const latest = await api(path, 'content')
      if (
        latest.action !== 'export' ||
        latest.approval_id !== content.approval_id ||
        latest.payload_hash !== content.payload_hash ||
        latest.report?.report_id !== content.report?.report_id ||
        latest.report?.findings.length
      ) {
        tell('确认已变更，请重新生成并预检。')
        return
      }
      // Revalidate the exact signed version as its approver.
      const confirmation = await api(path + '/approvals', 'approval', approvalBody(content))
      if (confirmation.approval_id !== content.approval_id) {
        tell('确认已变化，操作已停止。')
        return
      }
      const text = manualText(latest)
      if (!text) return
      if (copy) tell((await copyText(text)) ? '已复制文案' : '复制失败，请检查剪贴板权限。')
      else {
        download(latest, image, text)
        tell('已请求下载本地图文包。')
      }
    })
  }
  return (
    <div className="stack">
      {!copyOnly && (
        <button className="primary" disabled={!enabled} onClick={() => deliver(false)}>
          导出人工发布包
        </button>
      )}
      <button disabled={!enabled} onClick={() => deliver(true)}>
        <Icon name="copy" size={15} />
        复制文案
      </button>
      <button disabled={!enabled} onClick={() => workspace.download(content.payload.images[0])}>
        下载配图
      </button>
      {!copyOnly && (
        <small>定稿后由负责人复验并下载本地 HTML 图文包或复制文案。当前阶段不自动发送。</small>
      )}
      {result && <small role="status">{result}</small>}
    </div>
  )
}
