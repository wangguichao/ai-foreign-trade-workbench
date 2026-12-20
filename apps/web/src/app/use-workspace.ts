import { useState, useEffect, useMemo, useRef } from 'react'
import {
  Channel,
  type Data,
  type Product,
  type ProductInput,
  type Content,
  type Role,
  type Scenario,
  type Pack,
  type VisualRequest,
} from '@ftw/contracts'
import { approvalBody, createApi, errorText, type Space } from './api'
import { permissions } from './labels'
import { useAttempts } from './use-attempts'

export type Page = 'studio' | 'products' | 'records' | 'audit'
export type Selection = {
  productId: string
  assetId: string
  channels: Channel[]
  scenario: Scenario
  versions: string[]
  index: number
}
export const initialSelection: Selection = {
  productId: '',
  assetId: '',
  channels: ['facebook_page', 'x'],
  scenario: 'ok',
  versions: [],
  index: 0,
}
export type Workspace = ReturnType<typeof useWorkspace>
type Input = { port: string; role: Role; space: Space; initial: Selection; start: Page }

export function useWorkspace({ port, role, space, initial, start }: Input) {
  const api = useMemo(() => createApi(port, space, role), [port, space, role])
  const [page, setPage] = useState<Page>(start)
  const [ai, setAi] = useState<Data<'aiStatus'>>()
  const [connectors, setConnectors] = useState<Data<'connectorStatus'>>()
  const [drawing, setDrawing] = useState(false)
  const [products, setProducts] = useState<Product[]>([])
  const [packs, setPacks] = useState<Pack[]>([])
  const [assets, setAssets] = useState<Data<'media'>['items']>([])
  const [selection, setSelection] = useState(initial)
  const [contents, setContents] = useState<Content[]>([])
  const scenario = selection.scenario
  function setScenario(value: Scenario) {
    setSelection((previous) => ({ ...previous, scenario: value }))
  }
  const [notice, tell] = useState('')
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(role === '财务')
  const [reload, setReload] = useState(0)
  const [auditKey, refreshAudit] = useState(0)
  const pending = useRef(false)
  const { productId, assetId, channels, index } = selection
  const product = products.find((item) => item.product_id === productId)
  const media = assets.find((item) => item.version_id === assetId)
  const content = contents[index]
  const access = permissions(role)
  const records = useAttempts(api, page === 'records', role !== '财务')
  const attempt = records.items.find((row) => row.content_version_id === content?.version_id)

  useEffect(() => {
    if (role === '财务') return
    let active = true
    async function load() {
      const [catalog, templates, images, status, channelsStatus, drafts] = await Promise.all([
        api('products', 'products'),
        api('industry-packs', 'packs'),
        api('media', 'media'),
        api('ai/status', 'aiStatus'),
        api('connectors/status', 'connectorStatus'),
        Promise.all(initial.versions.map((version) => api('contents/' + version, 'content'))),
      ])
      while (active && catalog.next_cursor) {
        const more = await api('products?cursor=' + catalog.next_cursor, 'products')
        catalog.items.push(...more.items)
        catalog.next_cursor = more.next_cursor
      }
      while (active && images.next_cursor) {
        const more = await api('media?cursor=' + images.next_cursor, 'media')
        images.items.push(...more.items)
        images.next_cursor = more.next_cursor
      }
      if (!active) return
      const selected =
        catalog.items.find((item) => item.product_id === initial.productId) ?? catalog.items[0]
      const image =
        images.items.find((item) => item.version_id === initial.assetId) ?? images.items[0]
      const valid = drafts.every(
        (draft) =>
          draft.product_version_id === selected?.version_id &&
          draft.payload.images[0] === image?.version_id,
      )
      setProducts(catalog.items)
      setAi(status)
      setConnectors(channelsStatus)
      setAssets(images.items)
      setPacks(templates.items)
      setSelection({
        ...initial,
        productId: selected?.product_id || '',
        assetId: image?.version_id || '',
        ...(!valid ? { versions: [], index: 0 } : {}),
      })
      if (valid) setContents(drafts)
      else tell('商品或素材已更新，请重新生成。')
      setLoaded(true)
    }
    void load().catch((reason) => {
      if (active) warn(errorText(reason))
    })
    return () => {
      active = false
    }
  }, [api, initial, role, reload])

  function navigate(next: Page) {
    if (busy) return
    if (role === '财务' && next !== 'audit') {
      tell('财务岗位仅可查看团队与审计。请查看下方权限矩阵，或在「演示调试」切换岗位。')
      return
    }
    tell('')
    if (loaded) warn('')
    setPage(next)
    window.scrollTo(0, 0)
  }
  function reset(change: Partial<Selection>) {
    setSelection({ ...selection, ...change, versions: [], index: 0 })
    setContents([])
    warn('')
    tell('')
  }
  async function run(work: () => Promise<void>, message = '') {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    warn('')
    tell('')
    try {
      await work()
      tell(message)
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
      setProducts([result, ...products.filter((item) => item.product_id !== result.product_id)])
      reset({ productId: result.product_id })
      window.scrollTo(0, 0)
    }, '商品档案已保存，关联内容需重新生成与确认。')
  }
  function upload(file?: File) {
    if (!file || !access.upload || busy) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      return warn('请选择 PNG、JPEG 或 WebP 图片。')
    if (!file.size || file.size > 10485760) return warn('图片不能为空，且不能超过 10 MiB。')
    const form = new FormData()
    form.set('file', file)
    return run(async () => {
      const image = await api('media', 'asset', form)
      setAssets([image, ...assets])
      reset({ assetId: image.version_id })
    }, '原图已保存，可先预览草稿。发布前需负责人确认素材授权。')
  }
  function review() {
    return run(async () => {
      const image = await api('media/' + assetId + '/reviews', 'asset', {
        license_ref: '模拟授权单 ' + assetId.slice(0, 8),
        regions: ['us'],
        channels: Channel.options,
        valid_from: new Date(Date.now() - 60000).toISOString(),
        valid_to: new Date(Date.now() + 30 * 86400000).toISOString(),
        decision: 'approved',
      })
      setAssets(assets.map((item) => (item.version_id === assetId ? image : item)))
      setContents(contents.map((item) => ({ ...item, approval_id: null, report: null })))
    }, '授权已更新，请逐渠道重新预检。')
  }
  function draw(options: Pick<VisualRequest, 'size' | 'quality' | 'style_note' | 'channel'>) {
    if (!product || !media || !access.operator) return
    return run(async () => {
      setDrawing(true)
      try {
        const result = await api('visuals', 'visual', {
          ...options,
          product_version_id: product.version_id,
          pack_version_id: product.pack_version_id,
          reference_asset_ids: [assetId],
        })
        setAssets([result, ...assets])
        reset({ assetId: result.version_id })
        document.getElementById('preview')?.scrollIntoView({ block: 'nearest' })
      } finally {
        setDrawing(false)
      }
    }, '已选中新配图，请负责人核对商品细节和素材授权。')
  }
  function generate() {
    if (!product || !media || !channels.length) return
    return run(async () => {
      const drafts = await api('drafts', 'drafts', {
        product_version_id: product.version_id,
        pack_version_id: product.pack_version_id,
        asset_version_ids: [assetId],
        channels,
        market: 'us',
        locale: 'en',
        campaign_id: 'sample',
      })
      setContents(drafts.contents)
      setSelection({
        ...selection,
        index: 0,
        versions: drafts.contents.map((item) => item.version_id),
      })
      document.getElementById('preview')?.scrollIntoView({ block: 'nearest' })
    })
  }
  function check(approve: boolean) {
    return run(async () => {
      const path = 'contents/' + content.version_id
      if (approve) {
        const result = await api(path + '/approvals', 'approval', approvalBody(content))
        setContents(
          contents.map((item) =>
            item === content ? { ...item, approval_id: result.approval_id } : item,
          ),
        )
      } else {
        const report = await api(path + '/preflight', 'report', { translation_verified: true })
        setContents(
          contents.map((item) =>
            item === content ? { ...item, report, approval_id: null } : item,
          ),
        )
      }
    })
  }
  async function publish() {
    const result = await api(
      'publish-attempts',
      'attempt',
      {
        content_version_id: content.version_id,
        connector_account_id: content.account_id,
        action: content.action,
        approval_id: content.approval_id,
        expected_mode: connectors?.mode,
        scenario: connectors?.mode === 'live' ? 'ok' : (attempt?.scenario ?? scenario),
      },
      'demo-' + content.version_id,
    )
    records.update(result)
    return result
  }
  return {
    api,
    role,
    space,
    access,
    page,
    navigate,
    selection,
    reset,
    selectChannel: (index: number) => {
      setSelection({ ...selection, index })
      tell('')
      warn('')
    },
    products,
    product,
    packs,
    assets,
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
    drawing,
    generate,
    check,
    publish,
    scenario,
    setScenario,
    notice,
    error,
    dismiss: () => {
      tell('')
      warn('')
    },
    loaded,
    retry: () => {
      warn('')
      setReload((value) => value + 1)
    },
    busy,
    run,
    auditKey,
    refreshAudit: () => refreshAudit((value) => value + 1),
  }
}
