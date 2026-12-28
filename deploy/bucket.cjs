// Mounted in the existing API container. The archive never uses an object key as a filesystem path.
const fs = require('node:fs/promises')
const { createHash } = require('node:crypto')
const {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} = require('@aws-sdk/client-s3')
const Bucket = process.env.S3_BUCKET
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY,
    secretAccessKey: process.env.S3_SECRET_KEY,
  },
})
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const file = (key) => '/snapshot/' + sha(key) + '.blob'
const index = '/snapshot/objects.json'
async function get(Key) {
  const result = await s3.send(new GetObjectCommand({ Bucket, Key }))
  const bytes = await result.Body.transformToByteArray()
  return { bytes, type: result.ContentType }
}
async function backup() {
  const objects = []
  let ContinuationToken
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken }))
    for (const { Key, Size } of page.Contents ?? []) {
      const { bytes, type } = await get(Key)
      if (bytes.length !== Size) throw Error()
      await fs.writeFile(file(Key), bytes, { flag: 'wx' })
      objects.push({ key: Key, type, sha256: sha(bytes) })
    }
    ContinuationToken = page.NextContinuationToken
    if (page.IsTruncated && !ContinuationToken) throw Error()
  } while (ContinuationToken)
  await fs.writeFile(index, JSON.stringify({ version: 1, objects }), { flag: 'wx' })
}
async function restore() {
  const data = JSON.parse(await fs.readFile(index, 'utf8'))
  if (data.version !== 1 || !Array.isArray(data.objects)) throw Error()
  try {
    await s3.send(new HeadBucketCommand({ Bucket }))
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error
    await s3.send(new CreateBucketCommand({ Bucket }))
  }
  for (const { key: Key, type, sha256 } of data.objects) {
    const bytes = await fs.readFile(file(Key))
    if (sha(bytes) !== sha256) throw Error()
    // Immutable keys: only fill gaps. A conflicting target must stop before SQL restore.
    try {
      const existing = await get(Key)
      if (sha(existing.bytes) !== sha256) throw Error()
      continue
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 404) throw error
    }
    await s3.send(
      new PutObjectCommand({ Bucket, Key, Body: bytes, ContentType: type, IfNoneMatch: '*' }),
    )
    if (sha((await get(Key)).bytes) !== sha256) throw Error()
  }
}
async function main() {
  if (!Bucket || !process.env.S3_ENDPOINT) throw Error()
  if (process.argv[2] === 'backup') await backup()
  else if (process.argv[2] === 'restore') await restore()
  else throw Error()
}
main()
  .catch(() => {
    console.error('Private object snapshot failed.')
    process.exitCode = 1
  })
  .finally(() => s3.destroy())
