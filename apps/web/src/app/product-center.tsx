import { useState } from 'react'
import { packId, ProductInput, type Pack, type Product } from '@ftw/contracts'
import { fieldName, industries, stamp } from './labels'
import { Icon } from './icons'
import { collectFacts, FactEditor, hasModel, initialEntry } from './fact-editor'
import type { Workspace } from './use-workspace'

const conditions = {
  fitment: '声明适配',
  aftermarket: '售后替换件',
  dimensions: '展示尺寸',
  installation: '需要安装',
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
        {!access.editor && <small>由资料员建档或编辑，可在「演示调试」切换岗位。</small>}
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
            <small>{item.sku}</small>
            <span className="row">
              <span className="badge">{industries[item.pack_code]}</span>
              {item.tasks.length ? (
                <span className="badge warn">待补 {item.tasks.length} 项</span>
              ) : (
                <span className="badge ok">必填已核实</span>
              )}
            </span>
          </button>
        ))}
      </section>
      {packs.length > 0 && (product || access.editor) ? (
        <Editor
          key={product?.version_id || 'new'}
          product={product}
          packs={packs}
          workspace={workspace}
        />
      ) : (
        <p>请资料员建立商品档案。</p>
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
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        submit(event.currentTarget)
      }}
    >
      <fieldset disabled={!workspace.access.editor || workspace.busy} className="panel stack">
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
                defaultValue={product?.[key]}
                placeholder={'填写' + label}
              />
            </label>
          ))}
        </div>
        <h2 className="divider">行业模板与合规规则</h2>
        <div className="templates">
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
