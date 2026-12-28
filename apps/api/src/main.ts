import Redis from 'ioredis'
import { database } from '@ftw/persistence'
import { app } from './app'
import { storage } from './storage'
async function main() {
  const cache = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379),
    maxRetriesPerRequest: 1,
    commandTimeout: 2500,
  })
  cache.on('error', () => console.error('Redis 暂不可用'))
  const server = await app({
    db: database(),
    loginCache: cache,
    storage: await storage(),
    redis: async () => (await cache.ping()) === 'PONG',
  })
  await server.listen(Number(process.env.PORT || 18901), process.env.BIND_HOST || '127.0.0.1')
}
void main()
