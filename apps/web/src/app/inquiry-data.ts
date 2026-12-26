import { useState, useEffect } from 'react'
import type { Data, Lead } from '@ftw/contracts'
import { errorText, type Api } from './api'
import type { Workspace } from './use-workspace'

type PageKind =
  | 'leads'
  | 'sourceEvents'
  | 'messages'
  | 'supplierQuotes'
  | 'quotes'
  | 'orders'
  | 'documents'
  | 'batches'
  | 'custodyEvents'
  | 'claims'
export type Desk = { workspace: Workspace; lead: Lead; refresh: () => void }
export const channelLabels = {
  email: '邮件',
  whatsapp: 'WhatsApp',
  website_form: '官网表单',
  x_dm: 'X 私信',
  exhibition: '展会',
}
export const statuses = {
  new: '新询盘',
  qualified: '已跟进',
  quoting: '报价中',
  won: '已成交',
  archived: '已归档',
}
export const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim()
export const split = (s: string) =>
  s
    .split(/[，,、\n]/)
    .map((v) => v.trim())
    .filter(Boolean)
export const today = (zone: string) => new Date().toLocaleDateString('sv-SE', { timeZone: zone })

// Tag every result with its path so a buyer switch cannot briefly display the previous buyer's evidence.
export function useList<K extends PageKind>(api: Api, path: string, kind: K) {
  type Item = Data<K>['items'][number]
  const [state, set] = useState<{ path: string; rows: Item[]; error?: string }>()
  const [revision, reload] = useState(0)
  useEffect(() => {
    if (!path) return
    let active = true
    async function read() {
      let next: string | null = null
      const rows: Item[] = []
      do {
        const suffix: string = next ? (path.includes('?') ? '&' : '?') + 'cursor=' + next : ''
        const result: Data<K> = await api(path + suffix, kind)
        if (!active) return
        rows.push(...result.items)
        next = result.next_cursor
      } while (next)
      set({ path, rows })
    }
    void read().catch((e) => {
      if (active) set({ path, rows: [], error: errorText(e) })
    })
    return () => {
      active = false
    }
  }, [api, path, kind, revision])
  return {
    rows: state?.path === path ? state.rows : [],
    loading: !!path && state?.path !== path,
    error: state?.path === path ? state.error : undefined,
    refresh: () => reload((v) => v + 1),
  }
}
