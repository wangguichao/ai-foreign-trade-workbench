import { useEffect, useState, useRef } from 'react'
import type { Api } from './api'
import type { Attempt } from './labels'
import type { Channel } from '@ftw/contracts'

export function useAttempts(api: Api, open: boolean, enabled: boolean) {
  const [items, setItems] = useState<Attempt[]>([])
  const [channels, setChannels] = useState<Record<string, Channel>>({})
  const [failure, setFailure] = useState(false)
  const [ready, setReady] = useState(false)
  const [revision, refresh] = useState(0)
  const generation = useRef(0)
  const pending = items.some((item) => item.status === 'pending_receipt')
  useEffect(() => {
    if (!enabled) return
    let active = true
    let timer: number | undefined
    async function sync() {
      const current = generation.current
      try {
        const page = await api('publish-attempts', 'attempts')
        while (active && page.next_cursor) {
          const more = await api('publish-attempts?cursor=' + page.next_cursor, 'attempts')
          page.items.push(...more.items)
          page.next_cursor = more.next_cursor
        }
        if (active && current === generation.current) {
          setItems(page.items)
          setFailure(false)
          setReady(true)
        }
      } catch {
        if (active) setFailure(true)
      }
      if (active && (open || pending)) timer = window.setTimeout(sync, 3000)
    }
    void sync()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [api, open, enabled, pending, revision])
  useEffect(() => {
    if (!open) return
    let active = true
    const missing = items.filter((row) => !channels[row.content_version_id])
    if (!missing.length) return
    void Promise.all(
      missing.map(async (row) => {
        const content = await api('contents/' + row.content_version_id, 'content')
        return [content.version_id, content.channel] as const
      }),
    )
      .then((entries) => {
        if (active) setChannels((previous) => ({ ...previous, ...Object.fromEntries(entries) }))
      })
      .catch(() => {
        if (active) setFailure(true)
      })
    return () => {
      active = false
    }
  }, [api, open, items, channels])
  function update(result: Attempt) {
    generation.current++
    setItems((previous) => [
      result,
      ...previous.filter((row) => row.attempt_id !== result.attempt_id),
    ])
  }
  return { items, channels, ready, failure, update, retry: () => refresh((value) => value + 1) }
}
