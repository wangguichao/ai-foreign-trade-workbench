import { useEffect, useState } from 'react'
import type { Api } from './api'

// Each API client belongs to one workspace and role. Share in-flight reads only within it.
const caches = new WeakMap<Api, Map<string, string | Promise<string>>>()
function load(api: Api, path: string) {
  let cache = caches.get(api)
  if (!cache) {
    cache = new Map()
    caches.set(api, cache)
  }
  const existing = cache.get(path)
  if (existing) return Promise.resolve(existing)
  const read = api(path, 'preview')
    .then((image) => {
      if (cache.get(path) === read) cache.set(path, image)
      return image
    })
    .catch((reason: unknown) => {
      if (cache.get(path) === read) cache.delete(path)
      throw reason
    })
  if (cache.size >= 28) cache.delete(cache.keys().next().value!)
  cache.set(path, read)
  return read
}

export function usePreview(api: Api, id?: string, hd = false) {
  const path = id ? 'media/' + id + '/preview' + (hd ? '?size=hd' : '') : ''
  const [result, setResult] = useState<{ path: string; image: string }>()
  useEffect(() => {
    if (!path) return
    let active = true
    void load(api, path).then(
      (image) => {
        if (active) setResult({ path, image })
      },
      () => {
        if (active) setResult({ path, image: '' })
      },
    )
    return () => {
      active = false
    }
  }, [api, path])
  const cached = caches.get(api)?.get(path)
  const image = typeof cached === 'string' ? cached : result?.path === path ? result.image : ''
  return {
    image,
    failed: result?.path === path && !image,
  }
}

export function useStudioPhoto(api: Api, id?: string) {
  const preview = usePreview(api, id)
  const hd = usePreview(api, id, true)
  return {
    image: hd.image || preview.image,
    failed: preview.failed && hd.failed,
    limited: hd.failed && !!preview.image,
    upgrading: !hd.failed && !hd.image,
  }
}
