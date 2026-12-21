import type { Connector, Target } from './types'
import type { facebookConfig } from './config'
import { type Account, matches, multipart, receipt, request, validId } from './http'

type Config = ReturnType<typeof facebookConfig>
type Post = { id: string; message?: string; permalink_url?: string }

function confirmed(t: Target, id: string, link?: string) {
  const safe =
    link &&
    /^https:\/\/www\.facebook\.com\//.test(link) &&
    link.length <= 240 &&
    !/[?&](access_token|token)=/i.test(link)
  return receipt(t, id, safe ? link : 'https://www.facebook.com/' + id)
}
export function facebookPage(c: Config): Connector & { identity(): Promise<Account | null> } {
  const call = <T extends object>(path: string, body?: object) =>
    request<T>(c!.page + path, 'Bearer ' + c!.token, c!.timeout, body, true)
  return {
    capabilities(channel) {
      const ready = !!c && channel === 'facebook_page'
      return { publish: ready, lookup: ready }
    },
    async identity() {
      if (!c) return null
      const r = await call<Account>('?fields=id,name')
      return typeof r === 'object' && r.id === c.id ? r : null
    },
    async submit(t) {
      const p = t.payload
      if (
        !c ||
        t.action !== 'publish' ||
        t.channel !== 'facebook_page' ||
        p?.channel !== t.channel ||
        !p.message?.trim() ||
        p.tracking_url !== t.tracking_url ||
        (t.media?.length ?? 0) > 1
      )
        return 'unauthorized'
      const photo = t.media?.[0]
      let body: object
      if (photo) {
        const form = multipart('source', photo)
        form.set('caption', p.message)
        form.set('published', 'true')
        body = form
      } else body = { message: p.message, ...(p.link ? { link: p.link } : {}) }
      const result = await call<{ post_id?: string; id?: string }>(
        photo ? '/photos' : '/feed',
        body,
      )
      if (typeof result === 'string') return result
      const id = result.post_id || result.id
      return validId(id) ? confirmed(t, id) : 'timeout'
    },
    async lookup(t) {
      if (!c || t.channel !== 'facebook_page' || t.action !== 'publish') return null
      const result = await call<{ data: Post[] }>(
        '/published_posts?fields=id,message,permalink_url,created_time&limit=25',
      )
      if (typeof result === 'string' || !Array.isArray(result.data)) return null
      const hits = result.data.filter((p) => validId(p?.id) && matches(t, p.message))
      return hits.length === 1 ? confirmed(t, hits[0].id, hits[0].permalink_url) : null
    },
  }
}
