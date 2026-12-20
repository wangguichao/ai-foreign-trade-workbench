import 'reflect-metadata'
import {
  Controller,
  Module,
  Get,
  Post,
  Req,
  HttpCode,
  UseInterceptors,
  UploadedFile,
  HttpException,
  Inject,
  type ArgumentsHost,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { FileInterceptor } from '@nestjs/platform-express'
import type { Request, Response } from 'express'
import { z } from 'zod'
import {
  Responses,
  Role,
  Revision,
  ProductInput,
  Draft,
  VisualRequest,
  Preflight,
  Approval,
  PublishRequest,
  Review,
  ErrorBody,
} from '@ftw/contracts'
import {
  Session,
  Fault,
  requireThat,
  demo,
  uid,
  type Database,
  packs,
  paginate,
  current,
  saveProduct,
  assets,
  asset,
  review,
  content,
  prepareDrafts,
  aiStatus,
  connectorStatus,
  storedConnectorStatus,
  AiError,
  user,
  preflight,
  approve,
  publish,
  attempt,
  attempts,
  reconcile,
} from '@ftw/persistence'
import { prepareVisual, upload, type Upload, type Storage } from './storage'
export type Dependencies = { db: Database; redis: () => Promise<boolean>; storage: Storage }
function identity(r: Request) {
  const role = Role.options.find((v) => encodeURIComponent(v) === r.header('x-demo-role'))
  const workspace = r.header('x-workspace') || 'B2B'
  const scope = { ...demo, workspace: workspace === 'B2C' ? 'B2C' : 'B2B' }
  return {
    actor: { role: role ?? ('财务' as Role), scope, request: uid() },
    allowed:
      !!role &&
      Object.entries(scope).every(
        ([k, v]) =>
          !r.header('x-' + k.replace('_', '-')) || r.header('x-' + k.replace('_', '-')) === v,
      ),
  }
}
function failure(e: unknown) {
  if (e instanceof AiError)
    return new Fault(
      e.code === 'ai_sensitive'
        ? 422
        : e.code === 'ai_timeout'
          ? 504
          : e.code === 'ai_rate'
            ? 429
            : 502,
      e.code,
      null,
      '管理员',
    )
  if (e instanceof Fault) return e
  if (e instanceof z.ZodError)
    return new Fault(422, 'validation', e.issues[0]?.path.join('.') || null, '资料员')
  if (e instanceof HttpException)
    return new Fault(e.getStatus(), e.getStatus() === 413 ? 'size_limit' : 'invalid_request')
  if ((e as { code?: string })?.code === '23505') return new Fault(409, 'unique_conflict')
  return new Fault(500, 'service_error')
}
class Rejected extends Error {
  constructor(
    readonly fault: Fault,
    readonly request: string,
  ) {
    super()
  }
}
type Work = (s: Session) => Promise<unknown>
type Prepared = { write: Work; discard?: () => Promise<void> }
type Staged = { prepare: (reader: Session) => Promise<() => Promise<Prepared>> }
@Controller('v1')
class Api {
  constructor(@Inject('deps') private deps: Dependencies) {}
  private async run(r: Request, action: string, schema: z.ZodType, work: Work | Staged) {
    const { actor, allowed } = identity(r)
    const db = this.deps.db
    let discard: Prepared['discard']
    try {
      let write: Work
      if (typeof work === 'function') write = work
      else {
        const generate = await db.transaction(async (sql) => {
          await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
          const reader = new Session(sql, actor)
          requireThat(allowed && actor.role === '运营', 403, 'scope_denied')
          await reader.one(
            'SELECT 1 FROM role_grants WHERE @s AND user_id=? AND role_id=? AND action=?',
            user(actor.role),
            actor.role,
            action,
          )
          return work.prepare(reader)
        })
        const prepared = await generate()
        write = prepared.write
        discard = prepared.discard
      }
      return await db.transaction(async (sql) => {
        const s = new Session(sql, actor)
        requireThat(allowed && (await s.permitted(action)), 403, 'scope_denied')
        if (r.method === 'POST') await s.lock()
        const data = await write(s)
        const parsed = schema.safeParse(JSON.parse(JSON.stringify(data)))
        if (!parsed.success) throw new Fault(500, 'response_contract')
        // From here COMMIT may already have reached the database. Never delete on uncertain commit.
        discard = undefined
        return { request_id: actor.request, data: parsed.data }
      })
    } catch (e) {
      await discard?.()
      const f = failure(e)
      await db.transaction((sql) =>
        new Session(sql, actor).audit(action, null, 'denied', { reason_code: f.code }),
      )
      throw new Rejected(f, actor.request)
    }
  }
  @Get('health') async health() {
    const [postgres, redis] = await Promise.all([
      this.deps.db
        .transaction(async (sql) => {
          await sql.query('SELECT 1')
          return true
        })
        .catch(() => false),
      this.deps.redis().catch(() => false),
    ])
    return {
      request_id: uid(),
      data: Responses.health.parse({
        status: postgres && redis ? 'ok' : 'degraded',
        postgres,
        redis,
      }),
    }
  }
  @Get('industry-packs') packs(@Req() r: Request) {
    return this.run(r, 'read', Responses.packs, async (s) =>
      paginate(await packs(s), undefined, 'pack_code'),
    )
  }
  @Get('industry-packs/:code/versions/:version') pack(@Req() r: Request) {
    return this.run(r, 'read', Responses.pack, async (s) => {
      const p = (await packs(s)).find(
        (p) => p.pack_code === r.params.code && p.version_no === r.params.version,
      )
      requireThat(p, 404, 'pack_not_found')
      return p
    })
  }
  @Get('products') products(@Req() r: Request) {
    return this.run(r, 'read', Responses.products, async (s) => {
      const list = paginate(
        await s.rows<{ product_id: string }>(
          'SELECT product_id FROM products WHERE @e ORDER BY created_at DESC,product_id',
        ),
        r.query.cursor as string,
        'product_id',
      )
      return {
        ...list,
        items: await Promise.all(list.items.map((row) => current(s, row.product_id))),
      }
    })
  }
  @Post('products') create(@Req() r: Request) {
    return this.run(r, 'catalog', Responses.product, (s) =>
      saveProduct(s, ProductInput.parse(r.body)),
    )
  }
  @Post('products/:id/versions') version(@Req() r: Request) {
    return this.run(r, 'catalog', Responses.product, (s) => {
      const input = Revision.parse(r.body)
      return saveProduct(s, input, String(r.params.id), input.expected_version_id)
    })
  }
  @Get('media') media(@Req() r: Request) {
    return this.run(r, 'read', Responses.media, async (s) =>
      paginate(await assets(s), r.query.cursor as string, 'version_id'),
    )
  }
  @Post('media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10485761, files: 1, fields: 0 } }))
  upload(@Req() r: Request, @UploadedFile() f: Upload) {
    return this.run(r, 'upload', Responses.asset, (s) => upload(s, this.deps.storage, f))
  }
  @Get('media/:id/preview') preview(@Req() r: Request) {
    return this.run(r, 'read', z.string(), async (s) => {
      const a = await asset(s, String(r.params.id))
      await s.audit('preview', a.version_id)
      return this.deps.storage.preview(a.object_ref)
    })
  }
  @Post('media/:id/reviews') review(@Req() r: Request) {
    return this.run(r, 'review', Responses.asset, (s) =>
      review(s, String(r.params.id), Review.parse(r.body)),
    )
  }
  @Get('ai/status') status(@Req() r: Request) {
    return this.run(r, 'read', Responses.aiStatus, async () => aiStatus())
  }
  @Get('connectors/status') channels(@Req() r: Request) {
    return this.run(r, 'read', Responses.connectorStatus, (s) => storedConnectorStatus(s.sql))
  }
  @Post('visuals') visuals(@Req() r: Request) {
    return this.run(r, 'generate', Responses.visual, {
      prepare: (s) => prepareVisual(s, this.deps.storage, VisualRequest.parse(r.body)),
    })
  }
  @Post('drafts') drafts(@Req() r: Request) {
    return this.run(r, 'generate', Responses.drafts, {
      prepare: (s) => prepareDrafts(s, Draft.parse(r.body)),
    })
  }
  @Get('contents/:id') content(@Req() r: Request) {
    return this.run(r, 'read', Responses.content, (s) => content(s, String(r.params.id)))
  }
  @Post('contents/:id/preflight') check(@Req() r: Request) {
    return this.run(r, 'check', Responses.report, (s) =>
      preflight(s, String(r.params.id), Preflight.parse(r.body).translation_verified),
    )
  }
  @Post('contents/:id/approvals') approve(@Req() r: Request) {
    return this.run(r, 'approve', Responses.approval, (s) =>
      approve(s, String(r.params.id), Approval.parse(r.body)),
    )
  }
  @Post('publish-attempts') @HttpCode(202) publish(@Req() r: Request) {
    return this.run(r, 'publish', Responses.attempt, (s) => {
      const { expected_mode, ...input } = PublishRequest.parse(r.body)
      const mode = connectorStatus().mode
      requireThat(
        (expected_mode ?? 'mock') === mode && (mode === 'mock' || input.scenario === 'ok'),
        409,
        'publish_mode_changed',
      )
      return publish(s, input, r.header('Idempotency-Key') || '')
    })
  }
  @Get('publish-attempts') attempts(@Req() r: Request) {
    return this.run(r, 'read', Responses.attempts, async (s) =>
      paginate(await attempts(s), r.query.cursor as string, 'attempt_id'),
    )
  }
  @Get('publish-attempts/:id') attempt(@Req() r: Request) {
    return this.run(r, 'read', Responses.attempt, (s) => attempt(s, String(r.params.id)))
  }
  @Post('publish-attempts/:id/reconcile') @HttpCode(202) reconcile(@Req() r: Request) {
    return this.run(r, 'publish', Responses.attempt, (s) => reconcile(s, String(r.params.id)))
  }
  @Get('audit-events') audit(@Req() r: Request) {
    return this.run(r, 'audit', Responses.audit, async (s) => {
      const cursor = r.query.cursor as string | undefined
      const rows = await s.rows<{ event_id: string }>(
        `SELECT * FROM audit_events WHERE @s ${r.query.business === '1' ? "AND action<>'audit.read'" : ''} ${cursor ? 'AND (occurred_at,event_id)<(SELECT occurred_at,event_id FROM audit_events WHERE @s AND event_id=?)' : ''} ORDER BY occurred_at DESC,event_id DESC LIMIT 21`,
        cursor,
      )
      await s.audit('audit.read', null)
      return paginate(rows, undefined, 'event_id')
    })
  }
}
export async function app(deps: Dependencies) {
  @Module({ controllers: [Api], providers: [{ provide: 'deps', useValue: deps }] })
  class Root {}
  const server = await NestFactory.create(Root, { logger: false, abortOnError: false })
  server.useGlobalFilters({
    async catch(error: unknown, host: ArgumentsHost) {
      const http = host.switchToHttp()
      const f = error instanceof Rejected ? error.fault : failure(error)
      const { actor } = identity(http.getRequest())
      if (!(error instanceof Rejected) && f.status < 500)
        await deps.db
          .transaction((sql) =>
            new Session(sql, actor).audit('request', null, 'denied', { reason_code: f.code }),
          )
          .catch(() => console.error('审计存储不可用'))
      http
        .getResponse<Response>()
        .status(f.status)
        .json(
          ErrorBody.parse({
            request_id: error instanceof Rejected ? error.request : actor.request,
            code: f.code,
            field: f.field,
            retryable: f.status >= 500,
            owner_role: f.owner,
          }),
        )
    },
  })
  server.enableCors({ origin: process.env.WEB_ORIGIN || 'http://localhost:18900' })
  await server.init()
  return server
}
