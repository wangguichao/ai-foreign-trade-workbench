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
import { Channel, type VisualRequest } from '@ftw/contracts'
import {
  generateImage,
  type ImageInput,
  type Meter,
  visualSources,
  reset,
  type Scope,
  asset,
  assets,
  bindProductMedia,
  Fault,
  requireThat,
  Session,
  uid,
} from '@ftw/persistence'
export type Upload = { buffer: Buffer; mimetype: string }
export interface Storage {
  save(key: string, bytes: Buffer, mime: string, exclusive?: boolean): Promise<void>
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
    async save(Key, Body, ContentType, exclusive) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key,
          Body,
          ContentType,
          IfNoneMatch: exclusive ? '*' : undefined,
        }),
      )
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
export async function imagePreview(buffer: Buffer, mime: string, size = 720) {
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
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer()
  } catch {
    throw new Fault(415, 'invalid_image')
  }
  return { preview, width_px, height_px }
}
async function storeImage(scope: Scope, store: Storage, file?: Upload) {
  requireThat(file?.buffer.length, 415, 'invalid_file')
  const { buffer, mimetype: mime } = file
  requireThat(buffer.length <= 10485760, 413, 'size_limit')
  const { preview, width_px, height_px } = await imagePreview(buffer, mime)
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
// Only for a new immutable version. Later decisions go through review() to reset approvals.
async function approveNewMedia(
  s: Session,
  version: string,
  license_ref: string,
  channels: string[],
  regions: string[],
  expires?: Date,
) {
  const now = Date.now()
  const limit = now + 3650 * 86400000
  await s.insert(
    'rights_reviews',
    {
      review_id: uid(),
      media_version_id: version,
      license_ref,
      channels,
      regions,
      valid_from: new Date(now - 60000),
      valid_to: new Date(Math.min(limit, expires?.getTime() ?? limit)),
      decision: 'approved',
    },
    'entity',
  )
}

async function inheritRights(s: Session, version: string, ids: string[]) {
  if (!ids.length) return 'pending_review'
  // assets() applies revocations, expiry and scope restrictions across the entire lineage.
  const parents = (await assets(s)).filter((a) => ids.includes(a.version_id))
  if (parents.length !== ids.length || parents.some((a) => a.rights_status !== 'approved'))
    return 'pending_review'
  const intersection = (key: 'channels' | 'regions') =>
    parents[0][key].filter((value) => parents.every((a) => a[key].includes(value)))
  const channels = intersection('channels')
  const regions = intersection('regions')
  if (!channels.length || !regions.length) return 'pending_review'

  const { expires } = await s.one<{ expires: Date | null }>(
    `SELECT min(valid_to) AS expires FROM (
       SELECT DISTINCT ON (media_version_id) valid_to FROM rights_reviews
       WHERE @e AND media_version_id = ANY(?::text[])
       ORDER BY media_version_id, created_at DESC
     ) latest`,
    ids,
  )
  if (!expires || expires.getTime() <= Date.now()) return 'pending_review'
  await approveNewMedia(s, version, 'AI棚拍派生 · 沿用来源图确认', channels, regions, expires)
  return 'approved'
}

export async function upload(s: Session, store: Storage, file?: Upload, productId?: string) {
  const row = await storeImage(s.scope, store, file)
  await s.insert('media_versions', { ...row, kind: 'original', source_ref: '商品图上传' }, 'entity')
  await approveNewMedia(s, row.version_id, '上传人自确 · 自有商品素材', Channel.options, ['us'])
  if (productId) await bindProductMedia(s, productId, [row.version_id])
  await s.audit('media.upload', row.version_id, 'approved', {
    evidence_ref: productId ?? null,
  })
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
  return async (meter: Meter) => {
    const references: ImageInput['references'] = []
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
    const [result] = await meter('visual', [
      {
        object_id: input.product_version_id,
        call: () => generateImage({ ...input, facts: source.facts, references }, renderMock),
      },
    ])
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
        const { productId, unbound } = await visualSources(s, input)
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
        await bindProductMedia(s, productId, [...unbound, row.version_id])
        const status = await inheritRights(s, row.version_id, input.reference_asset_ids)
        const previous = await s.rows<{ version_id: string }>(
          'SELECT version_id FROM content_versions WHERE @s AND product_version_id=? AND channel=?',
          input.product_version_id,
          input.channel,
        )
        for (const prior of previous) await reset(s, 'c.version_id=?', prior.version_id)
        await s.audit(result.live ? 'ai.visual' : 'mock.visual', row.version_id, status, {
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
