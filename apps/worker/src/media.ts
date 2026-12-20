import { createRequire } from 'node:module'
import { resolve } from 'node:path'

// The worker image installs all workspace dependencies, including the API's S3 and sharp packages.
// Resolve from their owner so the worker uses exactly the same locked versions.
export function privateMedia() {
  const api = createRequire(resolve(__dirname, '../../api/package.json'))
  const { S3Client, GetObjectCommand } = api('@aws-sdk/client-s3')
  const sharp = api('sharp')
  const client = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY,
      secretAccessKey: process.env.S3_SECRET_KEY,
    },
  })
  return {
    async readMedia(Key: string): Promise<Buffer> {
      if (!process.env.S3_ENDPOINT || !process.env.S3_ACCESS_KEY || !process.env.S3_SECRET_KEY)
        throw Error('missing_storage')
      const command = new GetObjectCommand({ Key, Bucket: process.env.S3_BUCKET || 'ftw-private' })
      const { Body, ContentLength } = await client.send(command, {
        abortSignal: AbortSignal.timeout(15000),
      })
      if (!Body || !ContentLength || ContentLength > 10485760) {
        Body?.destroy()
        throw Error('invalid_image')
      }
      return Buffer.from(await Body.transformToByteArray())
    },
    async prepareImage(bytes: Buffer): Promise<Buffer> {
      // Normalize orientation and strip metadata while retaining the approved image format.
      return sharp(bytes, { limitInputPixels: 32000000, failOn: 'warning' }).rotate().toBuffer()
    },
  }
}
