import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { VisualRequest } from '@ftw/contracts'
import {
  generateImage,
  type ImageInput,
  visualSources,
  reset,
  type Scope,
  asset,
  Fault,
  requireThat,
  Session,
  uid,
} from '@ftw/persistence'
export type Upload = { buffer: Buffer; mimetype: string }
export interface Storage {
  save(key: string, bytes: Buffer, mime: string): Promise<void>
  remove(key: string): Promise<void>
  read(key: string): Promise<Buffer>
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
    async remove(Key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }))
    },
    async read(Key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key }))
      return Buffer.from(await r.Body!.transformToByteArray())
    },
    async preview(key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key + '.preview' }))
      return 'data:image/webp;base64,' + (await r.Body!.transformToString('base64'))
    },
  }
}
async function discardObjects(store: Storage, key: string) {
  const cleanup = await Promise.allSettled([store.remove(key), store.remove(key + '.preview')])
  if (cleanup.some((r) => r.status === 'rejected'))
    console.error('临时素材清理未完成，请核查私有桶。')
}
async function storeImage(scope: Scope, store: Storage, file?: Upload) {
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
    object_ref = [scope.tenant_id, scope.entity_id, version_id].join('/')
  try {
    await store.save(object_ref, buffer, mime)
    await store.save(object_ref + '.preview', preview, 'image/webp')
  } catch (error) {
    await discardObjects(store, object_ref)
    throw error
  }
  return {
    version_id,
    asset_id: uid(),
    sha256: createHash('sha256').update(buffer).digest('hex'),
    object_ref,
    mime,
    byte_size: buffer.length,
    width_px,
    height_px,
  }
}
export async function upload(s: Session, store: Storage, file?: Upload) {
  const row = await storeImage(s.scope, store, file)
  await s.insert('media_versions', { ...row, kind: 'original', source_ref: '演示上传' }, 'entity')
  await s.audit('media.upload', row.version_id, 'pending_review')
  return asset(s, row.version_id)
}

async function renderMock({ references, size }: ImageInput) {
  const [width, height] = (size === 'auto' ? '1024x1024' : size).split('x').map(Number)
  const canvas = sharp({ create: { width, height, channels: 3, background: '#eff6f5' } })
  if (references.length) {
    const image = sharp(references[0].buffer)
    if (size === 'auto') return image.png().toBuffer()
    const input = await image
      .resize(Math.floor(width * 0.86), Math.floor(height * 0.86), { fit: 'inside' })
      .png()
      .toBuffer()
    canvas.composite([{ input, gravity: 'center' }])
  }
  return canvas.png().toBuffer()
}

export async function prepareVisual(reader: Session, store: Storage, input: VisualRequest) {
  const { scope } = reader
  const source = await visualSources(reader, input)
  return async () => {
    const references = []
    let bytes = 0
    for (const ref of source.references) {
      const original = await store.read(ref.object_ref)
      requireThat(
        createHash('sha256').update(original).digest('hex') === ref.sha256,
        422,
        'invalid_image',
      )
      // Strip metadata and normalize orientation before sending pixels to the provider.
      const buffer = await sharp(original, { limitInputPixels: 32000000 })
        .rotate()
        .resize({
          width: 3840,
          height: 3840,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 94 })
        .toBuffer()
      bytes += buffer.length
      requireThat(bytes <= 20 * 1024 * 1024, 413, 'ai_size')
      references.push({ buffer, mime: 'image/webp' })
    }
    const result = await generateImage({ ...input, facts: source.facts, references }, renderMock)
    let file = { buffer: result.buffer, mimetype: result.mime }
    if (file.buffer.length > 10485760) {
      try {
        const image = sharp(file.buffer, { limitInputPixels: 32000000, failOn: 'warning' })
        const meta = await image.metadata()
        if ((meta.pages ?? 1) !== 1 || 'image/' + meta.format !== file.mimetype) throw Error()
        file = {
          buffer: await image.rotate().webp({ quality: 92 }).toBuffer(),
          mimetype: 'image/webp',
        }
      } catch {
        throw new Fault(415, 'invalid_image')
      }
    }
    const row = await storeImage(scope, store, file)
    return {
      discard: () => discardObjects(store, row.object_ref),
      write: async (s: Session) => {
        await visualSources(s, input)
        await s.insert(
          'media_versions',
          { ...row, kind: 'derived', source_ref: 'AI生图 · ' + result.model },
          'entity',
        )
        for (const parent_version_id of input.reference_asset_ids) {
          await s.insert(
            'media_parents',
            { media_version_id: row.version_id, parent_version_id },
            'entity',
          )
        }
        const previous = await s.rows<{ version_id: string }>(
          'SELECT version_id FROM content_versions WHERE @s AND product_version_id=? AND channel=?',
          input.product_version_id,
          input.channel,
        )
        for (const prior of previous) await reset(s, 'c.version_id=?', prior.version_id)
        await s.audit(result.live ? 'ai.visual' : 'mock.visual', row.version_id, 'pending_review', {
          version_id: input.product_version_id,
          evidence_ref: JSON.stringify({
            channel: input.channel,
            size: input.size,
            quality: input.quality,
            usage: result.usage,
          }),
        })
        return asset(s, row.version_id)
      },
    }
  }
}
