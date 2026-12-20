import { Queue, Worker } from 'bullmq'
import {
  database,
  delivered,
  due,
  oauthTokenStore,
  processJob,
  type JobRef,
} from '@ftw/persistence'
import { privateMedia } from './media'
const db = database()
const options =
  process.env.CHANNEL_PUBLISH_MODE === 'live'
    ? { ...privateMedia(), tokenStore: oauthTokenStore(db) }
    : {}
const connection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: Number(process.env.REDIS_PORT || 6379),
}
const name = 'ftw-publish'
const queue = new Queue<JobRef>(name, { connection })
const worker = new Worker<JobRef>(name, (job) => processJob(db, job.data, options), {
  connection,
  concurrency: 2,
  limiter: { max: 4, duration: 1000 },
})
worker.on('failed', () => console.error('作业未完成，按数据库阶段恢复'))
worker.on('error', () => console.error('队列连接异常'))
let stopping = false
async function relay() {
  try {
    for (const ref of await due(db)) {
      await queue.add(ref.event_type, ref, {
        jobId: ref.event_id,
        removeOnComplete: 500,
        removeOnFail: 500,
      })
      await delivered(db, ref.event_id)
    }
  } catch {
    console.error('发件箱中继暂不可用')
  }
  if (!stopping) setTimeout(relay, 1500)
}
void relay()
process.once('SIGTERM', async () => {
  stopping = true
  await worker.close()
  await queue.close()
  await db.close()
})
