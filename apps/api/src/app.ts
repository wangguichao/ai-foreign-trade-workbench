import 'reflect-metadata'
import { InquiryApi } from './inquiry-api'
import { FulfillmentApi } from './fulfillment-api'
import { FinanceApi } from './finance-api'
import { SheetApi } from './sheet-api'
import { DocumentsApi } from './documents-api'
import {
  Controller,
  Module,
  Get,
  Post,
  Req,
  Res,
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
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import type Redis from 'ioredis'
import { LoginLimit } from './login-limit'
import {
  Responses,
  QuotaPolicy,
  Settings,
  ManagedChannel,
  id,
  Role,
  Revision,
  ContentRevision,
  ProductInput,
  ProductExtractRequest,
  packId,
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
  type Actor,
  authMode,
  authenticate,
  login,
  logout,
  sessionLifetime,
  changePassword,
  resetPassword,
  usageDashboard,
  saveQuota,
  usageMeter,
  QuotaExceeded,
  type Meter,
  members,
  addMember,
  setMemberStatus,
  settings,
  saveSettings,
  connections,
  configure,
  prepareConnectionTest,
  channelStatus,
  productIds,
  currentProducts,
  archive,
  Fault,
  requireThat,
  demo,
  uid,
  type Database,
  packs,
  paginate,
  current,
  saveProduct,
  extractProduct,
  assets,
  asset,
  review,
  content,
  reviseContent,
  prepareDrafts,
  aiStatus,
  connectorStatus,
  AiError,
  preflight,
  approve,
  publish,
  cancelAttempt,
  attempt,
  attempts,
  reconcile,
} from '@ftw/persistence'
import { prepareVisual, upload, type Upload, type Storage } from './storage'
export type Dependencies = {
  db: Database
  redis: () => Promise<boolean>
  loginCache?: Redis
  storage: Storage
}
const cookieName = 'ftw_session'
const cookieOptions = (r: Request) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  secure: r.secure,
})
const tokenOf = (r: Request) =>
  r.headers.cookie?.match(/(?:^|;\s*)ftw_session=([a-f0-9]{64})(?:;|$)/)?.[1] ?? ''
type Principal = NonNullable<Awaited<ReturnType<typeof authenticate>>>
const principal = new WeakMap<Request, Principal>()
function identity(r: Request): { actor: Actor; allowed: boolean } {
  const current = principal.get(r)
  const role =
    authMode() === 'demo'
      ? Role.options.find((v) => encodeURIComponent(v) === r.header('x-demo-role'))
      : current?.role
  const space = r.header('x-workspace') || 'B2B'
  const scope = { ...demo, workspace: space === 'B2C' ? 'B2C' : 'B2B' }
  return {
    actor: {
      role: role ?? '财务',
      scope,
      request: uid(),
      userId: authMode() === 'demo' ? undefined : (current?.user_id ?? 'anonymous'),
      sessionId: current?.session_id,
    },
    allowed:
      !!role &&
      Object.entries(scope).every(([k, v]) => {
        const header = r.header('x-' + k.replace('_', '-'))
        return !header || header === v
      }),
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
type Staged = { prepare: (reader: Session) => Promise<(meter: Meter) => Promise<Prepared>> }
async function mediaProduct(s: Session, r: Request) {
  const productId = id.optional().parse(r.query.product_id)
  if (productId) {
    const product = await current(s, productId)
    if (r.method === 'POST') requireThat(!product.archived, 409, 'stale_product')
  }
  return productId
}

export type RequestRunner = (
  r: Request,
  action: string,
  schema: z.ZodType,
  work: Work | Staged,
  deniedAction?: string,
) => ReturnType<typeof run>
async function run(
  db: Database,
  r: Request,
  action: string,
  schema: z.ZodType,
  work: Work | Staged,
  deniedAction = action,
) {
  const { actor, allowed } = identity(r)
  let discard: Prepared['discard']
  async function authorize(s: Session) {
    if (actor.sessionId && r.method === 'POST')
      requireThat(
        (await authenticate(s, tokenOf(r)))?.session_id === actor.sessionId,
        401,
        'auth_required',
      )
    requireThat(
      allowed && (action === 'account' || (await s.permitted(action))),
      403,
      'scope_denied',
    )
  }
  try {
    if (action === 'connections')
      requireThat(actor.role === '负责人' || actor.role === '管理员', 403, 'scope_denied')
    if (['message.approve', 'quote.approve', 'quote.confirm', 'shipment.release'].includes(action))
      requireThat(actor.role === '负责人', 403, 'scope_denied')
    let write: Work
    if (typeof work === 'function') write = work
    else {
      const generate = await db.transaction(async (sql) => {
        await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        const reader = new Session(sql, actor)
        requireThat(allowed, 403, 'scope_denied')
        await reader.one(
          'SELECT 1 FROM role_grants WHERE @s AND user_id=? AND role_id=? AND action=?',
          reader.userId,
          actor.role,
          action,
        )
        return work.prepare(reader)
      })
      const prepared = await generate(usageMeter(db, actor, authorize))
      write = prepared.write
      discard = prepared.discard
    }
    return await db.transaction(async (sql) => {
      const s = new Session(sql, actor)
      if (r.method === 'POST') await s.lock()
      await authorize(s)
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
      new Session(sql, actor).audit(deniedAction, null, 'denied', {
        reason_code: f.code,
        ...(f instanceof QuotaExceeded ? { evidence_ref: f.summary } : {}),
      }),
    )
    throw new Rejected(f, actor.request)
  }
}

@Controller('v1')
class Api {
  constructor(@Inject('deps') private deps: Dependencies) {}
  private readonly loginLimit = new LoginLimit()
  private readonly run: RequestRunner = (...args) => run(this.deps.db, ...args)
  @Get('auth/status') statusAuth(@Req() r: Request) {
    return { request_id: uid(), data: { authenticated: !!principal.get(r) } }
  }
  @Post('auth/login') @HttpCode(200) async signIn(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const actor = { ...identity(r).actor, userId: 'anonymous' }
    try {
      const input = z
        .strictObject({ email: z.string().trim().max(254), password: z.string().max(256) })
        .safeParse(r.body)
      await this.loginLimit.check(
        this.deps.loginCache,
        r.ip ?? r.socket.remoteAddress ?? '',
        input.data?.email ?? '',
      )
      requireThat(input.success && authMode() === 'session', 401, 'invalid_login')
      const token = await this.deps.db.transaction((sql) =>
        login(new Session(sql, actor), input.data.email, input.data.password),
      )
      res.cookie(cookieName, token, { ...cookieOptions(r), maxAge: sessionLifetime })
      return { request_id: actor.request, data: { ok: true } }
    } catch (error) {
      const fault = failure(error)
      await this.deps.db.transaction((sql) =>
        new Session(sql, actor).audit('auth.login', null, 'denied', {
          reason_code: fault.code,
        }),
      )
      throw new Rejected(fault, actor.request)
    }
  }
  @Post('auth/logout') @HttpCode(200) async signOut(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.run(r, 'account', Responses.ok, logout)
    res.clearCookie(cookieName, cookieOptions(r))
    return result
  }
  @Get('auth/me') me(@Req() r: Request) {
    return this.run(r, 'account', Responses.me, async (s) => ({
      ...(principal.get(r) ?? {
        user_id: s.userId,
        email: '',
        display_name: s.actor.role,
        role: s.actor.role,
        status: 'active',
        must_change_password: false,
      }),
      workspace_settings: await settings(s),
      auth_mode: authMode(),
    }))
  }
  @Post('auth/password') @HttpCode(200) password(@Req() r: Request) {
    return this.run(r, 'account', Responses.ok, async (s) => {
      const data = z
        .strictObject({
          current_password: z.string().max(256),
          new_password: z.string().max(256),
        })
        .parse(r.body)
      return changePassword(s, data.current_password, data.new_password)
    })
  }
  @Get('users') team(@Req() r: Request) {
    return this.run(r, 'connections', Responses.users, members)
  }
  @Post('users/:id/reset-password') @HttpCode(200) reset(@Req() r: Request) {
    return this.run(
      r,
      'connections',
      Responses.resetPassword,
      async (s) => {
        const { temporary_password } = z
          .strictObject({ temporary_password: z.string().max(256).optional() })
          .parse(r.body ?? {})
        return resetPassword(s, id.parse(r.params.id), temporary_password)
      },
      'user.reset_password',
    )
  }
  @Post('users') manage(@Req() r: Request) {
    return this.run(r, 'connections', Responses.users, async (s) => {
      const input = z
        .union([
          z.strictObject({ user_id: id, status: z.enum(['active', 'disabled']) }),
          z.strictObject({
            email: z.email().max(254),
            display_name: z.string().trim().min(1).max(80),
            role: Role,
            password: z.string().max(256),
          }),
        ])
        .parse(r.body)
      if ('user_id' in input) await setMemberStatus(s, input.user_id, input.status)
      else await addMember(s, input)
      return members(s)
    })
  }
  @Get('settings') store(@Req() r: Request) {
    return this.run(r, 'read', Responses.settings, settings)
  }
  @Post('settings') updateStore(@Req() r: Request) {
    return this.run(r, 'connections', Responses.settings, (s) =>
      saveSettings(s, Settings.parse(r.body)),
    )
  }
  @Get('connectors/configuration') configuration(@Req() r: Request) {
    return this.run(r, 'read', Responses.connections, connections)
  }
  @Post('connectors/:channel/credentials') credentials(@Req() r: Request) {
    return this.run(r, 'connections', Responses.ok, (s) => {
      const input = z
        .strictObject({
          config: z.record(z.string(), z.string().trim().min(1).max(8192)).nullable(),
        })
        .parse(r.body)
      return configure(s, ManagedChannel.parse(r.params.channel), input.config)
    })
  }
  @Post('connectors/:channel/test') testChannel(@Req() r: Request) {
    return this.run(r, 'connections', Responses.connection, {
      prepare: (s) =>
        prepareConnectionTest(s, ManagedChannel.parse(r.params.channel), this.deps.db),
    })
  }
  @Post('products/:id/archive') archiveProduct(@Req() r: Request) {
    return this.run(r, 'catalog', Responses.archived, (s) =>
      archive(s, 'product', id.parse(r.params.id), z.boolean().parse(r.body?.archived)),
    )
  }
  @Post('media/:id/archive') archiveMedia(@Req() r: Request) {
    return this.run(r, 'upload', Responses.archived, (s) =>
      archive(s, 'media', id.parse(r.params.id), z.boolean().parse(r.body?.archived)),
    )
  }
  @Get('media/:id/download') async download(@Req() r: Request, @Res() res: Response) {
    const version = id.parse(r.params.id)
    let png: Buffer | undefined
    await this.run(r, 'read', Responses.ok, async (s) => {
      const a = await asset(s, version)
      const bytes = await this.deps.storage.read(a.object_ref)
      requireThat(
        createHash('sha256').update(bytes).digest('hex') === a.sha256,
        422,
        'invalid_image',
      )
      png = await sharp(bytes, { limitInputPixels: 32000000 }).rotate().png().toBuffer()
      await s.audit('media.download', version)
      return { ok: true }
    })
    res
      .attachment('media-' + version.slice(0, 8) + '.png')
      .type('image/png')
      .send(png)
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
        await productIds(s, r.query.include_archived === '1'),
        r.query.cursor as string,
        'product_id',
      )
      return {
        ...list,
        items: await currentProducts(
          s,
          list.items.map((row) => row.product_id),
        ),
      }
    })
  }
  @Post('products/extract') extract(@Req() r: Request) {
    return this.run(r, 'catalog', Responses.productExtract, {
      prepare: async (reader) => {
        const { pack_code, raw_text } = ProductExtractRequest.parse(r.body)
        const pack = (await packs(reader)).find((p) => p.pack_code === pack_code)
        requireThat(pack, 404, 'pack_not_found')
        return async (meter) => {
          const [{ draft }] = await meter('extract', [
            {
              object_id: packId(pack),
              call: async () => {
                let usage: Record<string, number> = {}
                const draft = await extractProduct(pack, raw_text, process.env, (counts) => {
                  usage = counts
                })
                return { draft, usage }
              },
            },
          ])
          return {
            write: async (s) => {
              await s.audit('product.extract', packId(pack))
              return draft
            },
          }
        }
      },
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
    return this.run(r, 'read', Responses.media, async (s) => {
      const productId = await mediaProduct(s, r)
      return paginate(
        (await assets(s, productId)).filter((a) => !a.archived || r.query.include_archived === '1'),
        r.query.cursor as string,
        'version_id',
      )
    })
  }
  @Post('media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10485761, files: 1, fields: 0 } }))
  upload(@Req() r: Request, @UploadedFile() f: Upload) {
    return this.run(r, 'upload', Responses.asset, async (s) =>
      upload(s, this.deps.storage, f, await mediaProduct(s, r)),
    )
  }
  @Get('media/:id/preview') preview(@Req() r: Request) {
    return this.run(r, 'read', z.string(), async (s) => {
      const a = await asset(s, String(r.params.id))
      await s.audit('preview', a.version_id)
      if (r.query.size === 'hd') {
        const bytes = await this.deps.storage.read(a.object_ref)
        requireThat(
          createHash('sha256').update(bytes).digest('hex') === a.sha256,
          422,
          'invalid_image',
        )
        // Never expose the private original or its EXIF in the inspection dialog.
        const image = await sharp(bytes, { limitInputPixels: 32000000 })
          .rotate()
          .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 94 })
          .toBuffer()
        return 'data:image/webp;base64,' + image.toString('base64')
      }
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
  @Get('ai/usage') usage(@Req() r: Request) {
    return this.run(r, 'dashboard.read', Responses.aiUsage, usageDashboard)
  }
  @Post('ai/quota') @HttpCode(200) quota(@Req() r: Request) {
    return this.run(
      r,
      'connections',
      Responses.aiUsage,
      (s) => saveQuota(s, QuotaPolicy.parse(r.body)),
      'ai.quota.update',
    )
  }
  @Get('connectors/status') channels(@Req() r: Request) {
    return this.run(r, 'read', Responses.connectorStatus, channelStatus)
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
  @Post('contents/:id/revisions') revise(@Req() r: Request) {
    return this.run(r, 'generate', Responses.content, (s) =>
      reviseContent(s, String(r.params.id), ContentRevision.parse(r.body)),
    )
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
  @Post('publish-attempts/:id/cancel') @HttpCode(200) cancel(@Req() r: Request) {
    return this.run(r, 'publish', Responses.attempt, (s) => cancelAttempt(s, id.parse(r.params.id)))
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
  @Module({
    controllers: [SheetApi, DocumentsApi, Api, InquiryApi, FulfillmentApi, FinanceApi],
    providers: [
      { provide: 'deps', useValue: deps },
      { provide: 'run', useValue: run.bind(null, deps.db) },
    ],
  })
  class Root {}
  const server = await NestFactory.create(Root, { logger: false, abortOnError: false })
  const express = server.getHttpAdapter().getInstance()
  express.disable('x-powered-by')
  if (process.env.TRUST_PROXY === '1') express.set('trust proxy', 1)
  server.use((_req: Request, res: Response, next: () => void) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    })
    next()
  })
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
  const origins = (process.env.WEB_ORIGIN || 'http://localhost:18900')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  server.enableCors({ origin: origins, credentials: true, exposedHeaders: ['X-Document-SHA256'] })
  server.useGlobalGuards({
    async canActivate(context) {
      const http = context.switchToHttp()
      const r = http.getRequest<Request>()
      http.getResponse<Response>().set('Cache-Control', 'private, no-store')
      if (r.method === 'POST' && r.headers.origin)
        requireThat(origins.includes(r.headers.origin), 403, 'scope_denied')
      if (
        authMode() === 'demo' ||
        context.getHandler() === Api.prototype.health ||
        context.getHandler() === Api.prototype.signIn
      )
        return true
      const token = tokenOf(r)
      const account =
        token &&
        (await deps.db.transaction((sql) =>
          authenticate(new Session(sql, identity(r).actor), token),
        ))
      if (account) {
        principal.set(r, account)
        if (account.must_change_password)
          requireThat(
            [
              Api.prototype.statusAuth,
              Api.prototype.me,
              Api.prototype.password,
              Api.prototype.signOut,
            ].some((fn) => fn === context.getHandler()),
            403,
            'password_change_required',
          )
      } else requireThat(context.getHandler() === Api.prototype.statusAuth, 401, 'auth_required')
      return true
    },
  })
  await server.init()
  return server
}
