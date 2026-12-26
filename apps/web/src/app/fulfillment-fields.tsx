import type { FormEvent } from 'react'
import type { Workspace } from './use-workspace'

export const digits = (n: number | string) =>
  String(n).replace(
    /^(-?\d+)(.*)$/,
    (_, s: string, tail: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + tail,
  )
export const yuan = (n: string | null) => (n === null ? '待补凭证' : '¥' + digits(n))
export function submit(
  w: Workspace,
  save: (values: Record<string, string>, form: HTMLFormElement) => Promise<void>,
) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = Object.fromEntries(
      Array.from(new FormData(form), ([k, v]) => [k, String(v).trim()]),
    )
    void w.run(() => save(values, form))
  }
}

export function Field({
  label,
  name,
  type = 'text',
  hint,
  initial,
  optional = false,
  min = 1,
  max,
  locked = false,
}: {
  label: string
  name: string
  type?: string
  hint?: string
  initial?: string | number
  optional?: boolean
  min?: number
  max?: number
  locked?: boolean
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type === 'money' ? 'text' : type}
        required={!optional}
        inputMode={type === 'money' ? 'decimal' : undefined}
        maxLength={240}
        defaultValue={initial}
        min={type === 'number' ? min : undefined}
        max={max}
        readOnly={locked}
        placeholder={hint}
      />
    </label>
  )
}
export function Options({ labels }: { labels: Record<string, string> }) {
  return (
    <>
      {Object.entries(labels).map(([value, name]) => (
        <option key={value} value={value}>
          {name}
        </option>
      ))}
    </>
  )
}
