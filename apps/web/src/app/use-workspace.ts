import { useCallback, useState, useEffect, useMemo, useRef } from 'react'
import {
  Channel,
  editableCopy,
  revisionPayload,
  type ContentRevision,
  type Data,
  type Product,
  type ProductInput,
  type Content,
  type Role,
  type Scenario,
  type Pack,
  type VisualRequest,
} from '@ftw/contracts'
import {
  approvalBody,
  createApi,
  downloadImage,
  downloadFile,
  errorText,
  type Api,
  type Space,
} from './api'
import { duration } from './use-elapsed'
import { permissions, findingTips } from './labels'
import { useAttempts } from './use-attempts'

export type Page =
  'studio' | 'products' | 'records' | 'quote' | 'truck' | 'audit' | 'settings' | 'grid' | 'wallet'
export type Decision = Data<'today'>['groups'][number]['cards'][number]
export type Step = 1 | 2 | 3
type Lightbox = { item: Data<'asset'>; compare: boolean; auto?: boolean }
export type Selection = {
  step: Step
  latest?: { assetId: string; elapsed: string }
  productId: string
  assetId: string
  channels: Channel[]
  scenario: Scenario
  versions: string[]
  index: number
}
export const initialSelection: Selection = {
  step: 1,
  productId: '',
  assetId: '',
  channels: ['facebook_page', 'x'],
  scenario: 'ok',
  versions: [],
  index: 0,
}
export type Workspace = ReturnType<typeof useWorkspace>
type Input = {
  port: string
  role: Role
  space: Space
  initial: Selection
  start: Page
  me: Data<'me'>
}

async function listProducts(api: Api, active = () => true) {
  const path = 'products?include_archived=1'
  const catalog = await api(path, 'products')
  while (active() && catalog.next_cursor) {
    const more = await api(path + '&cursor=' + catalog.next_cursor, 'products')
    catalog.items.push(...more.items)
    catalog.next_cursor = more.next_cursor
  }
  return catalog
}
function mediaPath(productId: string) {
  return 'media?product_id=' + encodeURIComponent(productId)
}

async function listMedia(api: Api, productId: string, active = () => true) {
  const path = mediaPath(productId) + '&include_archived=1'
  const images = await api(path, 'media')
  while (active() && images.next_cursor) {
    const more = await api(path + '&cursor=' + images.next_cursor, 'media')
    images.items.push(...more.items)
    images.next_cursor = more.next_cursor
  }
  return images.items.filter((item) => item.product_ids.includes(productId))
}

export function usable(item: Data<'asset'>, channel?: string) {
  return (
    item.rights_status === 'approved' &&
    (!channel || (item.channels?.includes(channel) && item.regions?.includes('us')))
  )
}

export function useWorkspace({ port, role, space, initial, start, me }: Input) {
  const api = useMemo(() => createApi(port, space), [port, space])
  const [page, setPage] = useState<Page>(start)
  const [focus, setFocus] = useState<Decision>()
  const [ai, setAi] = useState<Data<'aiStatus'>>()
  const [connectors, setConnectors] = useState<Data<'connectorStatus'>>()
  const [drawingSince, setDrawingSince] = useState<number>()
  const [generatingSince, setGeneratingSince] = useState<number>()
  const [lightbox, showPhoto] = useState<Lightbox>()
  const [edit, setEdit] = useState<ContentRevision | null>(null)
  const [brief, setBrief] = useState('')
  const [allProducts, setProducts] = useState<Product[]>([])
  const [packs, setPacks] = useState<Pack[]>([])
  const products = allProducts.filter((p) => !p.archived)
  const [allAssets, setAssets] = useState<Data<'media'>['items']>([])
  const assets = allAssets.filter((item) => !item.archived)
  const [mediaState, setMediaState] = useState<'ready' | 'loading' | 'failed'>('ready')
  const [selection, setSelection] = useState(initial)
  const [contents, setContents] = useState<Content[]>([])
  const scenario = selection.scenario
  function setScenario(value: Scenario) {
    setSelection((previous) => ({ ...previous, scenario: value }))
  }
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'warn' | 'bad' }>()
  const error = toast?.tone === 'bad' ? toast.text : ''
  const tell = (text: string) => setToast({ text, tone: 'ok' })
  const caution = (text: string) => setToast({ text, tone: 'warn' })
  const warn = (text: string) => setToast({ text, tone: 'bad' })
  const dismiss = useCallback(() => setToast(undefined), [])
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(role === '财务')
  const [reload, setReload] = useState(0)
  const [auditKey, refreshAudit] = useState(0)
  const pending = useRef(false)
  const { productId, assetId, channels, index } = selection
  const product = products.find((item) => item.product_id === productId)
  const media = assets.find((item) => item.version_id === assetId)
  const content = contents[index]
  const saved = content && editableCopy(content.payload)
  const dirty = !!edit && (edit.title !== saved?.title || edit.body !== saved?.body)
  const preview =
    dirty && edit ? revisionPayload(content.payload, edit, content.tracking_url) : content?.payload
  const access = permissions(role)
  const records = useAttempts(api, page === 'records', role !== '财务')
  const versionAttempts = records.items.filter(
    (row) => row.content_version_id === content?.version_id,
  )
  const attempt = versionAttempts.find((row) => row.status !== 'cancelled')

  useEffect(() => {
    if (role === '财务') return
    let active = true
    async function load() {
      const [catalog, templates, status, channelsStatus, drafts] = await Promise.all([
        listProducts(api, () => active),
        api('industry-packs', 'packs'),
        api('ai/status', 'aiStatus'),
        api('connectors/status', 'connectorStatus'),
        Promise.all(initial.versions.map((version) => api('contents/' + version, 'content'))),
      ])
      if (!active) return
      const selected =
        catalog.items.find((item) => !item.archived && item.product_id === initial.productId) ??
        catalog.items.find((p) => !p.archived)
      const images = selected ? await listMedia(api, selected.product_id, () => active) : []
      if (!active) return
      const image =
        images.find((item) => !item.archived && item.version_id === initial.assetId) ??
        images.find((a) => !a.archived)
      const valid = drafts.every(
        (draft) =>
          draft.product_version_id === selected?.version_id &&
          draft.payload.images[0] === image?.version_id,
      )
      setProducts(catalog.items)
      setAi(status)
      setConnectors(channelsStatus)
      setAssets(images)
      setPacks(templates.items)
      setSelection({
        ...initial,
        step: selected && image ? initial.step : 1,
        productId: selected?.product_id || '',
        assetId: image?.version_id || '',
        ...(!valid ? { versions: [], index: 0 } : {}),
      })
      if (valid) setContents(drafts)
      else caution('商品或素材已更新，请重新生成。')
      setLoaded(true)
    }
    void load().catch((reason) => {
      if (active) warn(errorText(reason))
    })
    return () => {
      active = false
    }
  }, [api, initial, role, reload])

  // A rapid product change must discard even a partially paginated previous response.
  useEffect(() => {
    if (mediaState !== 'loading' || !productId) return
    let active = true
    void listMedia(api, productId, () => active).then(
      (images) => {
        if (!active) return
        setAssets(images)
        setSelection((prev) => ({
          ...prev,
          assetId: images.find((a) => !a.archived)?.version_id ?? '',
        }))
        setMediaState('ready')
      },
      () => {
        if (active) setMediaState('failed')
      },
    )
    return () => {
      active = false
    }
  }, [api, productId, mediaState])

  function navigate(next: Page, decision?: Decision) {
    if (busy || dirty) return
    if (role === '财务' && !['grid', 'wallet', 'audit', 'settings'].includes(next)) {
      caution('财务可处理资金、合规任务，并查阅审计记录。')
      return
    }
    if (loaded) dismiss()
    if (next === 'studio' && decision?.section === 'content') {
      void run(async () => {
        const draft = await api('contents/' + decision.focus_id, 'content')
        const target = products.find((p) => p.version_id === draft.product_version_id)
        if (!target) return caution('关联商品已变更，请从商品中心核对版本。')
        const images = await listMedia(api, target.product_id)
        const image = images.find((a) => a.version_id === draft.payload.images[0] && !a.archived)
        if (!image) return caution('原图已归档，请先核对素材。')
        setAssets(images)
        setMediaState('ready')
        setContents([draft])
        setSelection({
          ...initialSelection,
          productId: target.product_id,
          assetId: image.version_id,
          channels: [draft.channel],
          versions: [draft.version_id],
          step: 3,
        })
        setFocus(decision)
        setPage(next)
        window.scrollTo(0, 0)
      })
      return
    }
    if (next === 'studio' && decision?.section === 'rights') {
      void run(async () => {
        let mediaPage = await api('media', 'media')
        let item = mediaPage.items.find((a) => a.version_id === decision.focus_id)
        while (!item && mediaPage.next_cursor) {
          mediaPage = await api('media?cursor=' + mediaPage.next_cursor, 'media')
          item = mediaPage.items.find((a) => a.version_id === decision.focus_id)
        }
        const target = products.find((p) => item?.product_ids.includes(p.product_id))
        if (!target || !item) return caution('素材已归档或未关联有效商品，请核对原件。')
        const images = await listMedia(api, target.product_id)
        setAssets(images)
        setMediaState('ready')
        setContents([])
        setSelection({
          ...initialSelection,
          productId: target.product_id,
          assetId: item.version_id,
        })
        setPage(next)
        setFocus(decision)
        window.scrollTo(0, 0)
      })
      return
    }
    setFocus(decision)
    setPage(next)
    window.scrollTo(0, 0)
  }
  const stepBlock = dirty
    ? '请先保存或放弃微调，再切换步骤。'
    : !product
      ? '请先在商品中心建档并选择商品。'
      : mediaState === 'loading'
        ? '正在读取该商品的素材…'
        : mediaState === 'failed'
          ? '该商品素材读取失败，请重试。'
          : !media
            ? '请先上传或选择一张主图。'
            : ''
  function goToStep(step: Step) {
    if (pending.current || dirty || (step !== 1 && stepBlock)) return
    dismiss()
    setSelection((prev) => ({ ...prev, step }))
    document.getElementById('studio-steps')?.scrollIntoView({ block: 'start' })
  }
  function reset(change: Partial<Selection>) {
    setEdit(null)
    const step = change.productId !== undefined ? 1 : selection.step
    const next = { ...selection, step, ...change, versions: [], index: 0 }
    if (next.productId !== productId) {
      setBrief('')
      setAssets([])
      showPhoto(undefined)
      next.assetId = ''
      next.latest = undefined
      setMediaState(next.productId ? 'loading' : 'ready')
    }
    setSelection(next)
    setContents([])
    dismiss()
  }
  async function run(work: () => Promise<void>, message = '') {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    dismiss()
    try {
      await work()
      if (message) tell(message)
    } catch (reason) {
      warn(errorText(reason))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  function save(data: ProductInput) {
    return run(async () => {
      const result = product
        ? await api('products/' + productId + '/versions', 'product', {
            ...data,
            expected_version_id: product.version_id,
          })
        : await api('products', 'product', data)
      setProducts([result, ...allProducts.filter((item) => item.product_id !== result.product_id)])
      reset({ productId: result.product_id })
      window.scrollTo(0, 0)
    }, '商品档案已保存，关联内容需重新生成与确认。')
  }
  function upload(file?: File) {
    if (!file || !product || mediaState !== 'ready' || !access.upload || busy) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      return warn('请选择 PNG、JPEG 或 WebP 图片。')
    if (!file.size || file.size > 10485760) return warn('图片不能为空，且不能超过 10 MiB。')
    const form = new FormData()
    form.set('file', file)
    return run(async () => {
      const image = await api(mediaPath(productId), 'asset', form)
      setAssets([image, ...allAssets])
      reset({ assetId: image.version_id })
    }, '原图已可用，可直接棚拍或生成草稿。')
  }
  function review(item: Data<'asset'>) {
    if (!access.owner || !assets.includes(item)) return
    const version = item.version_id
    return run(async () => {
      await api('media/' + version + '/reviews', 'asset', {
        license_ref: '负责人确认 · 商品素材 ' + version.slice(0, 8),
        regions: ['us'],
        channels: Channel.options,
        valid_from: new Date(Date.now() - 60000).toISOString(),
        valid_to: new Date(Date.now() + 30 * 86400000).toISOString(),
        decision: 'approved',
      })
      setContents(contents.map((item) => ({ ...item, approval_id: null, report: null })))
      // Restoring a source can also change the effective rights of its descendants.
      setAssets(await listMedia(api, productId))
    }, '授权已更新，请逐渠道重新预检。')
  }
  function draw(
    reference: Data<'asset'>,
    options: Pick<VisualRequest, 'size' | 'quality' | 'style_note' | 'channel'>,
  ) {
    if (
      !product ||
      !assets.includes(reference) ||
      !access.operator ||
      dirty ||
      !usable(reference, options.channel)
    )
      return
    return run(async () => {
      const start = performance.now()
      setDrawingSince(start)
      try {
        const result = await api('visuals', 'visual', {
          ...options,
          product_version_id: product.version_id,
          pack_version_id: product.pack_version_id,
          reference_asset_ids: [reference.version_id],
        })
        setAssets([result, ...allAssets])
        const elapsed = duration(start)
        reset({ assetId: result.version_id, latest: { assetId: result.version_id, elapsed } })
        showPhoto({ item: result, compare: true, auto: true })
        tell('AI 棚拍图已生成（耗时 ' + elapsed + '），可直接拖动核对细节。')
      } finally {
        setDrawingSince(undefined)
      }
    })
  }
  function generate() {
    if (!product || !media || !channels.length || !access.operator || dirty) return
    return run(async () => {
      const start = performance.now()
      setGeneratingSince(start)
      const drafts = await api('drafts', 'drafts', {
        product_version_id: product.version_id,
        pack_version_id: product.pack_version_id,
        asset_version_ids: [assetId],
        channels,
        market: 'us',
        locale: 'en',
        campaign_id: 'social',
        brief: brief.trim() || undefined,
      }).finally(() => setGeneratingSince(undefined))
      setEdit(null)
      setContents(drafts.contents)
      setSelection({
        ...selection,
        index: 0,
        versions: drafts.contents.map((item) => item.version_id),
      })
      tell('多渠道英文草稿已生成（耗时 ' + duration(start) + '）。')
    })
  }
  function revise(title: string, body: string) {
    if (!content || !access.operator || !dirty) return
    return run(async () => {
      const result = await api('contents/' + content.version_id + '/revisions', 'content', {
        title,
        body,
      })
      const next = contents.map((item) => (item.version_id === content.version_id ? result : item))
      setContents(next)
      setSelection((prev) => ({ ...prev, versions: next.map((item) => item.version_id) }))
      setEdit(null)
    }, '微调已保存为新版本，旧版审批已复位。请重新核对译文并预检。')
  }
  function check() {
    if (!content || dirty || !access.dispatch || content.approval_id) return
    return run(async () => {
      const path = 'contents/' + content.version_id
      const report = await api(path + '/preflight', 'report', { translation_verified: true })
      const checked = { ...content, report, approval_id: null }
      setContents(contents.map((item) => (item === content ? checked : item)))
      const finding = report.findings[0]
      if (finding) {
        caution(
          '预检拦截 ' +
            report.findings.length +
            ' 项 · ' +
            (findingTips[finding.code] || finding.resolution) +
            '。',
        )
        return
      }
      if (!access.owner) return tell('预检已通过，请负责人确认定稿。')

      const { approval_id } = await api(path + '/approvals', 'approval', approvalBody(checked))
      setContents(contents.map((item) => (item === content ? { ...checked, approval_id } : item)))
      tell(
        content.action === 'export'
          ? '当前渠道已定稿，请核对后导出人工发布包。'
          : '当前渠道已定稿，尚未提交。请核对目标账号后继续。',
      )
    })
  }
  async function publish(scheduled_for = attempt?.scheduled_for ?? undefined) {
    // Bind retries to the same submission until cancellation explicitly permits a new one.
    const previous = versionAttempts.find((row) => row.status === 'cancelled')
    const result = await api(
      'publish-attempts',
      'attempt',
      {
        content_version_id: content.version_id,
        connector_account_id: content.account_id,
        action: content.action,
        approval_id: content.approval_id,
        scheduled_for,
        expected_mode: connectors?.mode,
        scenario: connectors?.mode === 'live' ? 'ok' : (attempt?.scenario ?? scenario),
      },
      previous ? 'retry-' + previous.attempt_id : 'post-' + content.version_id,
    )
    records.update(result)
    if (result.status === 'cancelled') records.retry()
    return result
  }
  function cancelAttempt(row: Data<'attempt'>) {
    if (
      !access.dispatch ||
      !window.confirm('确认取消这条排期？取消后不会自动发布，可重新选择时间。')
    )
      return
    return run(async () => {
      try {
        records.update(await api('publish-attempts/' + row.attempt_id + '/cancel', 'attempt', {}))
      } finally {
        records.retry()
      }
    }, '排期已取消，可为同一版内容重新排期或立即发布。')
  }
  function archiveMedia(item: Data<'asset'>) {
    return run(
      async () => {
        const { archived } = await api('media/' + item.version_id + '/archive', 'archived', {
          archived: !item.archived,
        })
        setAssets(allAssets.map((a) => (a === item ? { ...a, archived } : a)))
        if (item === media || !media)
          reset({
            step: 1,
            assetId: archived
              ? (assets.find((a) => a !== item)?.version_id ?? '')
              : item.version_id,
            latest: undefined,
          })
      },
      item.archived ? '素材已恢复' : '素材已归档，可随时恢复。',
    )
  }
  function archiveProduct(item: Product) {
    return run(
      async () => {
        const { archived } = await api('products/' + item.product_id + '/archive', 'archived', {
          archived: !item.archived,
        })
        setProducts(allProducts.map((p) => (p === item ? { ...p, archived } : p)))
        if (item === product || !product)
          reset({
            productId: archived
              ? (products.find((p) => p !== item)?.product_id ?? '')
              : item.product_id,
          })
      },
      item.archived ? '商品已恢复' : '商品已停用并归档。',
    )
  }
  return {
    api,
    me,
    settings: me.workspace_settings,
    setConnectors,
    brief,
    setBrief,
    archiveMedia,
    archiveProduct,
    hiddenMedia: allAssets.filter((a) => a.archived),
    hiddenProducts: allProducts.filter((p) => p.archived),
    download: (id: string) => run(() => downloadImage(port, space, id)),
    file: (path: string, filename: string, body?: object) =>
      run(() => downloadFile(port, space, path, filename, body)),
    sheet: (path: string, filename: string) => run(() => downloadFile(port, space, path, filename)),
    async refreshCatalog(first?: string) {
      const { items } = await listProducts(api)
      setProducts(items)
      reset({ productId: first ?? productId })
    },
    async refreshImages() {
      if (productId) setAssets(await listMedia(api, productId))
    },
    role,
    space,
    access,
    page,
    focus,
    navigate,
    selection,
    stepBlock,
    goToStep,
    lightbox,
    showPhoto,
    reset,
    selectChannel: (index: number) => {
      setEdit(null)
      setSelection({ ...selection, index })
      dismiss()
    },
    products,
    product,
    packs,
    assets,
    mediaState,
    retryMedia: () => setMediaState('loading'),
    media,
    contents,
    content,
    attempt,
    records,
    save,
    upload,
    review,
    ai,
    connectors,
    draw,
    drawing: drawingSince !== undefined,
    drawingSince,
    generate,
    generating: generatingSince !== undefined,
    generatingSince,
    edit,
    setEdit,
    dirty,
    preview,
    revise,
    check,
    publish,
    cancelAttempt,
    scenario,
    setScenario,
    toast,
    tell,
    caution,
    error,
    dismiss,
    loaded,
    retry: () => {
      dismiss()
      setReload((value) => value + 1)
    },
    busy,
    run,
    auditKey,
    refreshAudit: () => refreshAudit((value) => value + 1),
  }
}
