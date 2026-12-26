import type { FormEvent, ReactNode } from 'react'
import type { Data } from '@ftw/contracts'
import type { Workspace } from './use-workspace'

export type Fields = Record<string, string>
export type Desk = {
  w: Workspace
  refresh: () => void
  profit?: Data<'profitSummary'>
  tasks: Data<'complianceTasks'>
  rules: Data<'rules'>
  packages: Data<'evidencePackages'>
  entries: Data<'bankEntries'>
  fees: Data<'fees'>
  changes: Data<'accountChanges'>
}
export const day = () =>
  new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
export const short = (id: string) => '#' + id.slice(0, 8)
export const money = (v: string | null) =>
  v === null ? '待补' : v.replace(/^-?\d+/, (n) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
export function Field({
  label,
  name,
  value = '',
  type = 'text',
  optional = false,
  hint,
  pattern,
}: {
  label: string
  name: string
  value?: string
  type?: string
  optional?: boolean
  hint?: string
  pattern?: string
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        defaultValue={value}
        required={!optional}
        type={type}
        maxLength={240}
        placeholder={hint}
        pattern={pattern}
      />
    </label>
  )
}
export function Pick({
  name,
  label,
  options,
  optional = false,
  value,
}: {
  name: string
  label: string
  options: Fields
  optional?: boolean
  value?: string
}) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={value ?? ''} required={!optional}>
        <option value="">{optional ? '不关联' : '请选择'}</option>
        {Object.entries(options).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}
export function EntryForm({
  desk,
  children,
  submit,
  save,
}: {
  desk: Desk
  children: ReactNode
  submit: string
  save: (v: Fields) => Promise<unknown>
}) {
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const values = Object.fromEntries(new FormData(form)) as Fields
    void desk.w.run(async () => {
      await save(values)
      form.reset()
      const panel = form.closest('details')
      if (panel) panel.open = false
      desk.refresh()
    }, '已保存，操作记录可在团队与审计中查阅')
  }
  return (
    <form onSubmit={send} className="ledger-fields">
      {children}
      <button className="primary" disabled={desk.w.busy}>
        {submit}
      </button>
    </form>
  )
}
export function refs(desk: Desk) {
  return {
    orders: Object.fromEntries(
      desk.profit?.orders.map((o) => [o.order_id, o.order_no + ' · ' + o.sku]) ?? [],
    ),
    batches: Object.fromEntries(desk.profit?.batches.map((b) => [b.batch_id, b.batch_no]) ?? []),
  }
}
