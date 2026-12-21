import { useState } from 'react'
import { packId, ProductInput, type Pack, type Product } from '@ftw/contracts'
import { fieldName, industries, stamp } from './labels'
import { Icon } from './icons'
import { collectFacts, FactEditor, hasModel, initialEntry } from './fact-editor'
import type { Workspace } from './use-workspace'
import { useElapsed } from './use-elapsed'

const conditions = {
  fitment: '声明适配',
  aftermarket: '售后替换件',
  dimensions: '展示尺寸',
  installation: '需要安装',
}
function Progress({ product, pack }: { product: Product; pack?: Pack }) {
  const required = pack?.schema.filter(
    ({ required_if: rule }) =>
      rule === 'always' ||
      product.flags[rule] ||
      (rule === 'fitment' && (product.flags.aftermarket || !!product.facts.fitments)),
  )
  if (!required?.length) return <small>当前无必填参数</small>
  const count = required.filter((f) => product.facts[f.key]?.verification === 'verified').length
  const missing = required.length - count
  return (
    <span className={'fact-progress' + (missing ? ' incomplete' : '')}>
      <span className="bar">
        核心参数 {count}/{required.length} 已核实 {missing > 0 && <b>待补 {missing} 项</b>}
      </span>
      <progress max={required.length} value={count} aria-label="已核实核心参数" />
    </span>
  )
}
export function ProductCenter({ workspace }: { workspace: Workspace }) {
  const { products, product, packs, access, reset, busy } = workspace
  return (
    <div className="catalog">
      <section className="panel stack">
        <div className="bar">
          <h2>商品库 · {products.length}</h2>
          <button
            className="link"
            disabled={busy || !access.editor}
            onClick={() => reset({ productId: '' })}
          >
            <Icon name="plus" />
            新增商品
          </button>
        </div>
        {!access.editor && <small>当前岗位只读，负责人或资料员可建档和编辑。</small>}
        {products.map((item) => (
          <button
            className="choice product"
            key={item.product_id}
            disabled={busy}
            aria-pressed={item === product}
            onClick={() => {
              if (item !== product) reset({ productId: item.product_id })
            }}
          >
            <span className="bar">
              <b>{item.name_zh}</b>
              <small>V{item.version_no}</small>
            </span>
            <span className="bar">
              <small>{item.sku}</small>
              <span className="badge">{industries[item.pack_code]}</span>
            </span>
            <Progress product={item} pack={packs.find((p) => packId(p) === item.pack_version_id)} />
          </button>
        ))}
        {access.editor && product && (
          <button disabled={busy} onClick={() => workspace.archiveProduct(product)}>
            停用并归档商品
          </button>
        )}
        {access.editor && (
          <details>
            <summary>查看已归档并恢复 · {workspace.hiddenProducts.length}</summary>
            {workspace.hiddenProducts.map((item) => (
              <div className="bar" key={item.product_id}>
                <span>
                  {item.name_zh} · {item.sku}
                </span>
                <button disabled={busy} onClick={() => workspace.archiveProduct(item)}>
                  恢复商品
                </button>
              </div>
            ))}
          </details>
        )}
      </section>
      {packs.length > 0 && (product || access.editor) ? (
        <Editor
          key={product?.version_id || 'new'}
          product={product}
          packs={packs}
          workspace={workspace}
        />
      ) : (
        <p>请负责人或资料员建立商品档案。</p>
      )}
    </div>
  )
}

function Editor({
  product,
  packs,
  workspace,
}: {
  product?: Product
  packs: Pack[]
  workspace: Workspace
}) {
  const [code, setCode] = useState(product?.pack_code ?? 'general')
  const [raw, setRaw] = useState('')
  const [since, setSince] = useState<number>()
  const elapsed = useElapsed(since)
  const [identity, setIdentity] = useState({
    sku: product?.sku ?? '',
    name_zh: product?.name_zh ?? '',
    name_en: product?.name_en ?? '',
  })
  const [flags, setFlags] = useState(
    product?.flags ?? {
      fitment: false,
      aftermarket: false,
      dimensions: false,
      installation: false,
    },
  )
  const [partitions, setPartitions] = useState(() =>
    Object.fromEntries(
      packs.map((template) => {
        const id = packId(template)
        return [
          id,
          Object.fromEntries(
            template.schema.map((field) => [
              field.key,
              initialEntry(product?.partitions[id]?.[field.key], product?.pack_version_id === id),
            ]),
          ),
        ]
      }),
    ),
  )
  const [error, warn] = useState('')
  const pack = packs.find((item) => item.pack_code === code)!
  const id = packId(pack)
  const entries = partitions[id]
  const history = packs.filter(
    (item) => packId(item) !== product?.pack_version_id && product?.partitions[packId(item)],
  )
  const restored = product?.pack_version_id !== id && product?.partitions[id]
  function extract() {
    const filled =
      Object.values(identity).some(Boolean) ||
      Object.values(entries).some(
        (entry) => entry.text || entry.source || entry.upper || entry.lower || hasModel(entry),
      )
    if (filled && !window.confirm('本次提取会替换基础信息及当前模板的参数和核验状态，是否继续？'))
      return
    void workspace.run(async () => {
      setSince(performance.now())
      const draft = await workspace
        .api('products/extract', 'productExtract', {
          pack_code: code,
          raw_text: raw,
        })
        .finally(() => setSince(undefined))
      const count =
        [draft.sku, draft.name_zh, draft.name_en].filter(Boolean).length +
        Object.keys(draft.facts).length
      if (!count)
        return workspace.caution('没有提取到明确的信息，请核对行业模板及原文中的字段名称。')
      setIdentity({
        sku: draft.sku ?? '',
        name_zh: draft.name_zh ?? '',
        name_en: draft.name_en ?? '',
      })
      setFlags({
        fitment: false,
        aftermarket: false,
        dimensions: false,
        installation: false,
        ...draft.flags,
      })
      const next = Object.fromEntries(
        pack.schema.map(({ key }) => {
          const fact = draft.facts[key]
          return [
            key,
            initialEntry(fact && { ...fact, verification: 'unverified', allowed: false }, false),
          ]
        }),
      )
      setPartitions({ ...partitions, [id]: next })
      warn('')
      workspace.tell(
        '已提取 ' + count + ' 项。请核对原始规格，在「依据与权限设置」勾选「已核实」后再保存。',
      )
    })
  }
  function switchPack(template: Pack) {
    if (template.pack_code === code) return
    const key = packId(template)
    setPartitions({
      ...partitions,
      [key]: Object.fromEntries(
        Object.entries(partitions[key]).map(([field, entry]) => [
          field,
          { ...entry, verified: false },
        ]),
      ),
    })
    setCode(template.pack_code)
    warn('')
  }
  function submit(form: HTMLFormElement) {
    const values = new FormData(form)
    const facts = collectFacts(pack, entries)
    if (typeof facts === 'string') return warn(facts)
    if (restored && Object.keys(restored).some((key) => !facts[key]))
      return warn('系统会恢复历史参数。请先保存切回的模板，再清空不适用的历史参数。')
    const input = ProductInput.safeParse({
      ...Object.fromEntries(values),
      pack_code: code,
      pack_version_id: id,
      flags,
      facts,
      shared_banned_terms: product?.shared_banned_terms ?? [],
    })
    if (!input.success) return warn('请填写有效的 SKU、中英文品名与变更原因。')
    warn('')
    void workspace.save(input.data)
  }
  const templates = (
    <div className="templates" role="group" aria-label="行业模板">
      {packs.map((template) => (
        <label key={packId(template)} className="choice">
          <input
            type="radio"
            checked={code === template.pack_code}
            onChange={() => switchPack(template)}
          />
          {template.label}
        </label>
      ))}
    </div>
  )
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        submit(event.currentTarget)
      }}
    >
      <fieldset disabled={!workspace.access.editor || workspace.busy} className="panel stack">
        {!product && (
          <section className="extract stack">
            <h2>
              <Icon name="studio" />
              AI 极速建档（粘贴介绍自动填表）
            </h2>
            {templates}
            <label>
              产品介绍或规格表
              <textarea
                rows={4}
                maxLength={4000}
                value={raw}
                onChange={(event) => setRaw(event.target.value)}
                placeholder={
                  '按所选模板粘贴带字段名的资料，例如 SKU、中文品名、英文品名、' +
                  pack.schema[0].label
                }
              />
            </label>
            <small>
              {workspace.ai?.text.ready ? '将发送至已配置的文本模型，可能计费。' : '本地模拟提取。'}
              仅粘贴已授权、脱敏的资料。品牌授权依据请手动填写。
            </small>
            <div className="bar">
              <button
                type="button"
                className="primary"
                disabled={raw.trim().length < 5}
                onClick={extract}
              >
                {since === undefined ? 'AI 提取商品草稿' : '正在提取 · 已耗时 ' + elapsed + ' 秒'}
              </button>
              <small>{raw.length} / 4000</small>
            </div>
          </section>
        )}
        <div className="bar">
          <h2>基础信息</h2>
          <span className="badge">{product ? '当前版本 V' + product.version_no : '新增商品'}</span>
        </div>
        <div className="base-fields">
          {(
            [
              ['sku', '商品 SKU'],
              ['name_zh', '中文品名'],
              ['name_en', '英文品名'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                maxLength={240}
                required
                readOnly={key === 'sku' && !!product}
                value={identity[key]}
                onChange={(event) => setIdentity({ ...identity, [key]: event.target.value })}
                placeholder={'填写' + label}
              />
            </label>
          ))}
        </div>
        <h2 className="divider">{product ? '行业模板与合规规则' : pack.label + ' · 合规规则'}</h2>
        {product && templates}
        <div className="note">
          <b>核查项</b> · {pack.checks.map((check) => check.trigger).join('、')}
          <br />
          <b>禁用词</b> ·
          {[...(product?.shared_banned_terms ?? []), ...pack.banned_terms].join('、')}
        </div>
        <div className="row">
          {(Object.keys(flags) as (keyof typeof flags)[])
            .filter((key) => pack.schema.some((field) => field.required_if === key))
            .map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={flags[key]}
                  onChange={(event) => setFlags({ ...flags, [key]: event.target.checked })}
                />
                {conditions[key]}
              </label>
            ))}
        </div>
        <h2 className="divider">业务参数</h2>
        <small>未知参数可留空，保存后会为缺失的必填项分配补证任务。仅保存当前模板的编辑。</small>
        {pack.schema.map((field) => (
          <FactEditor
            key={id + field.key}
            field={field}
            entry={entries[field.key]}
            required={
              field.required_if === 'always' ||
              flags[field.required_if] ||
              (field.required_if === 'fitment' && (flags.aftermarket || hasModel(entries.fitments)))
            }
            change={(value) =>
              setPartitions({ ...partitions, [id]: { ...entries, [field.key]: value } })
            }
          />
        ))}
        {workspace.access.editor && (
          <>
            <label className="divider">
              变更原因
              <input
                required
                maxLength={240}
                name="change_reason"
                defaultValue={product ? '更新资料与核验依据' : '首次建档'}
              />
            </label>
            {error && (
              <p role="alert" className="note bad">
                {error}
              </p>
            )}
            <div className="bar">
              <small>保存后关联草稿需重新生成与确认。</small>
              <button className="primary">{product ? '保存新版本' : '创建商品档案'}</button>
            </div>
          </>
        )}
      </fieldset>
      {!!product?.tasks.length && (
        <section className="panel stack">
          <h2>当前版本补证待办</h2>
          {product.tasks.map((task) => (
            <div key={task.field_key} className="note warn bar">
              <b>{fieldName(task.field_key)}</b>
              <span>
                {task.owner_id} · {stamp(task.due_at)} 前补齐
              </span>
            </div>
          ))}
        </section>
      )}
      {!!history.length && product && (
        <p className="note">
          已保留历史模板数据（
          {history
            .map(
              (item) =>
                item.label + '模板 ' + Object.keys(product.partitions[packId(item)]).length + ' 项',
            )
            .join('、')}
          ），切回时需重新核验。
        </p>
      )}
    </form>
  )
}
