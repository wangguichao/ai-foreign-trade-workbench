import { createHash } from 'node:crypto'
import type Redis from 'ioredis'
import { requireThat } from '@ftw/persistence'

// Increment both fixed windows atomically. Keep addresses and account identifiers out of Redis.
const increment = `
  local allowed = 1
  for i, key in ipairs(KEYS) do
    local n = redis.call('INCR', key)
    if n == 1 then redis.call('EXPIRE', key, 60) end
    if n > tonumber(ARGV[i]) then allowed = 0 end
  end
  return allowed`
export class LoginLimit {
  private readonly windows = new Map<string, { until: number; count: number }>()

  private local(key: string, limit: number, now: number) {
    let row = this.windows.get(key)
    if (!row || row.until <= now) {
      if (this.windows.size >= 4096) {
        for (const [name, value] of this.windows) if (value.until <= now) this.windows.delete(name)
        if (this.windows.size >= 4096) return false
      }
      row = { until: now + 60000, count: 0 }
      this.windows.set(key, row)
    }
    return ++row.count <= limit
  }

  async check(cache: Redis | undefined, ip: string, email: string) {
    const keys = [ip, email.trim().toLowerCase()].map(
      (value, i) => 'ftw:{login}:' + i + ':' + createHash('sha256').update(value).digest('hex'),
    )
    const limits = [30, 10]
    const now = Date.now()
    // Mirror the local requests so a transient Redis failure does not open an empty window.
    const local = keys.map((key, i) => this.local(key, limits[i], now)).every(Boolean)
    let allowed = local
    if (cache?.status === 'ready') {
      try {
        allowed = (await cache.eval(increment, keys.length, ...keys, ...limits)) === 1
      } catch {
        console.warn('登录限流暂时切换到本机计数')
      }
    }
    requireThat(allowed, 429, 'login_rate')
  }
}
