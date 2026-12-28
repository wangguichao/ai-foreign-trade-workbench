import {
  Controller,
  Get,
  Post,
  Inject,
  Req,
  Res,
  UseInterceptors,
  UploadedFile,
  HttpCode,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Request, Response } from 'express'
import { AttachmentInput, CatalogueInput, Responses, id } from '@ftw/contracts'
import {
  archiveAttachment,
  authorizedAttachment,
  checkTarget,
  evidencePermission,
  listAttachments,
  requireThat,
  saveAttachment,
  uid,
  type Session,
} from '@ftw/persistence'
import type { Dependencies, RequestRunner } from './app'
import { imagePreview, type Upload } from './storage'
import { prepareCatalogue, documentPdf, quotationPdf } from './trade-documents'
type Renderer = (s: Session) => Promise<Buffer>

const maxBytes = 15 * 1024 * 1024
const interceptor = FileInterceptor('file', {
  limits: { files: 1, fields: 3, fieldSize: 2048, fileSize: maxBytes + 1 },
})
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const extensions = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const
function safeName(raw: string, ext: string) {
  // Multipart filenames sent by browsers may have been decoded as Latin-1.
  const utf8 = Buffer.from(raw, 'latin1').toString('utf8')
  if (!/[\u0100-\uffff]/.test(raw) && !utf8.includes('\ufffd')) raw = utf8
  const base = raw
    .normalize('NFKC')
    .split(/[/\\]/)
    .at(-1)!
    .replace(/\.[^.]*$/, '')
    .replace(/[\p{C}<>:"|?*]/gu, '')
    .replace(/^[. ]+|[. ]+$/g, '')
  const stem = Array.from(base).slice(0, 85).join('')
  return (
    (stem && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem) ? stem : 'evidence') + '.' + ext
  )
}
@Controller('v1')
export class DocumentsApi {
  constructor(
    @Inject('run') private run: RequestRunner,
    @Inject('deps') private deps: Dependencies,
  ) {}
  @Get('attachments') list(@Req() r: Request) {
    const target = AttachmentInput.omit({ note: true }).parse(r.query)
    return this.run(
      r,
      evidencePermission(target.target_type),
      Responses.attachments,
      (s) => listAttachments(s, target),
      'evidence.read',
    )
  }
  @Post('attachments')
  @UseInterceptors(interceptor)
  upload(@Req() r: Request, @UploadedFile() file?: Upload & { originalname: string }) {
    const input = AttachmentInput.parse(r.body)
    const store = this.deps.storage
    return this.run(
      r,
      evidencePermission(input.target_type),
      Responses.attachment,
      {
        prepare: async (reader) => {
          await checkTarget(reader, input)
          const { tenant_id, entity_id, store_id, workspace } = reader.scope
          return async () => {
            requireThat(file?.buffer.length, 415, 'invalid_file')
            const { buffer, mimetype, originalname } = file
            requireThat(buffer.length <= maxBytes, 413, 'size_limit')
            const mime = Responses.attachment.shape.mime.safeParse(mimetype)
            requireThat(mime.success, 415, 'attachment_mime')
            if (mime.data === 'application/pdf')
              requireThat(
                buffer.subarray(0, 5).equals(Buffer.from('%PDF-')),
                415,
                'attachment_mime',
              )
            else await imagePreview(buffer, mime.data)
            const attachment_id = uid()
            const object_ref = [
              tenant_id,
              entity_id,
              store_id,
              workspace,
              'evidence',
              attachment_id,
            ].join('/')
            const row = {
              ...input,
              note: input.note || null,
              attachment_id,
              object_ref,
              sha256: sha256(buffer),
              mime: mime.data,
              byte_size: buffer.length,
              file_name: safeName(originalname, extensions[mime.data]),
            }
            await store.save(object_ref, buffer, mime.data, true)
            return {
              write: (s) => saveAttachment(s, row),
              discard: async () => {
                await store
                  .remove(object_ref)
                  .catch(() => console.error('未入库附件清理失败，请核查私有桶。'))
              },
            }
          }
        },
      },
      'evidence.upload',
    )
  }
  // With only an attachment id the grant must be derived from the scoped, immutable row.
  private async read(s: Session, r: Request) {
    const row = await authorizedAttachment(s, id.parse(r.params.id))
    const bytes = await this.deps.storage.read(row.object_ref)
    requireThat(
      bytes?.length === row.byte_size && sha256(bytes) === row.sha256,
      422,
      'attachment_integrity',
    )
    return { row, bytes }
  }
  @Get('attachments/:id/preview') preview(@Req() r: Request) {
    return this.run(
      r,
      'account',
      Responses.attachmentPreview,
      async (s) => {
        const { row, bytes } = await this.read(s, r)
        const data_url =
          row.mime === 'application/pdf'
            ? null
            : 'data:image/webp;base64,' +
              (await imagePreview(bytes, row.mime, 1920)).preview.toString('base64')
        await s.audit('evidence.read', row.attachment_id)
        return {
          ...row,
          data_url,
          download_path: '/v1/attachments/' + row.attachment_id + '/download',
        }
      },
      'evidence.read',
    )
  }
  @Get('attachments/:id/download') async download(@Req() r: Request, @Res() res: Response) {
    let file!: Awaited<ReturnType<DocumentsApi['read']>>
    await this.run(
      r,
      'account',
      Responses.ok,
      async (s) => {
        file = await this.read(s, r)
        await s.audit('evidence.download', file.row.attachment_id)
        return { ok: true }
      },
      'evidence.download',
    )
    res
      .attachment(file.row.file_name)
      .type(file.row.mime)
      .set('X-Content-Type-Options', 'nosniff')
      .set('Content-Length', String(file.bytes.length))
    await pipeline(Readable.from(file.bytes), res)
  }
  @Post('attachments/:id/archive') @HttpCode(200) archive(@Req() r: Request) {
    return this.run(
      r,
      'account',
      Responses.ok,
      (s) => archiveAttachment(s, id.parse(r.params.id)),
      'evidence.archive',
    )
  }

  private async pdf(
    r: Request,
    res: Response,
    permission: string,
    kind: string,
    generate: Renderer | { prepare: (s: Session) => ReturnType<typeof prepareCatalogue> },
  ) {
    let bytes!: Buffer, digest!: string
    const action = 'pdf.' + kind
    const render = (generatePdf: Renderer) => async (s: Session) => {
      bytes = await generatePdf(s)
      digest = sha256(bytes)
      await s.audit(action, r.params.id ? String(r.params.id) : null, 'ok', {
        version_id: r.params.versionId ?? null,
        evidence_ref: digest,
      })
      return { ok: true }
    }
    const work =
      typeof generate === 'function'
        ? render(generate)
        : {
            prepare: async (reader: Session) => {
              const prepare = await generate.prepare(reader)
              return async () => ({ write: render(await prepare()) })
            },
          }
    await this.run(r, permission, Responses.ok, work, action)
    res
      .attachment(kind + '-' + digest.slice(0, 12) + '.pdf')
      .type('application/pdf')
      .set('X-Document-SHA256', digest)
      .send(bytes)
  }
  @Get('quotes/:id/versions/:versionId/pdf') quote(@Req() r: Request, @Res() res: Response) {
    return this.pdf(r, res, 'quote', 'quote', (s) =>
      quotationPdf(s, id.parse(r.params.id), id.parse(r.params.versionId)),
    )
  }
  @Get('orders/:id/documents/:versionId/pdf') document(@Req() r: Request, @Res() res: Response) {
    return this.pdf(r, res, 'document', 'document', (s) =>
      documentPdf(s, id.parse(r.params.id), id.parse(r.params.versionId)),
    )
  }
  @Post('catalog/catalogue/pdf') @HttpCode(200) catalogue(@Req() r: Request, @Res() res: Response) {
    return this.pdf(r, res, 'read', 'catalogue', {
      prepare: (s) => prepareCatalogue(s, this.deps.storage, CatalogueInput.parse(r.body)),
    })
  }
}
