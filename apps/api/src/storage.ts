import {
  S3Client,
  PutObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { asset, Fault, requireThat, Session, uid } from '@ftw/persistence'
export type Upload = { buffer: Buffer; mimetype: string }
export interface Storage {
  save(key: string, bytes: Buffer, mime: string): Promise<void>
  preview(key: string): Promise<string>
}
export async function storage(): Promise<Storage> {
  const Bucket = process.env.S3_BUCKET || 'ftw-private'
  const client = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY!,
      secretAccessKey: process.env.S3_SECRET_KEY!,
    },
  })
  try {
    await client.send(new HeadBucketCommand({ Bucket }))
  } catch {
    await client.send(new CreateBucketCommand({ Bucket }))
  }
  return {
    async save(Key, Body, ContentType) {
      await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }))
    },
    async preview(key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key + '.preview' }))
      return 'data:image/webp;base64,' + (await r.Body!.transformToString('base64'))
    },
  }
}
export async function upload(s: Session, store: Storage, file?: Upload) {
  requireThat(file?.buffer.length, 415, 'invalid_file')
  const { buffer, mimetype: mime } = file
  requireThat(buffer.length <= 10485760, 413, 'size_limit')
  const signature = buffer.subarray(0, 12).toString('hex')
  const allowed =
    (mime === 'image/png' && signature.startsWith('89504e470d0a1a0a')) ||
    (mime === 'image/jpeg' && signature.startsWith('ffd8ff')) ||
    (mime === 'image/webp' && signature.startsWith('52494646') && signature.endsWith('57454250'))
  requireThat(allowed, 415, 'invalid_mime')
  let preview: Buffer, width_px: number, height_px: number
  try {
    const image = sharp(buffer, { limitInputPixels: 32000000, failOn: 'warning' })
    const meta = await image.metadata()
    if (
      (meta.pages ?? 1) !== 1 ||
      'image/' + meta.format !== mime ||
      (mime === 'image/png' && buffer.includes(Buffer.from('acTL')))
    )
      throw Error()
    width_px = meta.width
    height_px = meta.height
    preview = await image
      .rotate()
      .resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer()
  } catch {
    throw new Fault(415, 'invalid_image')
  }
  const version_id = uid(),
    object_ref = [s.scope.tenant_id, s.scope.entity_id, version_id].join('/')
  await store.save(object_ref, buffer, mime)
  await store.save(object_ref + '.preview', preview, 'image/webp')
  await s.insert(
    'media_versions',
    {
      version_id,
      asset_id: uid(),
      kind: 'original',
      sha256: createHash('sha256').update(buffer).digest('hex'),
      object_ref,
      mime,
      byte_size: buffer.length,
      width_px,
      height_px,
      source_ref: '演示上传',
    },
    'entity',
  )
  await s.audit('media.upload', version_id, 'pending_review')
  return asset(s, version_id)
}
