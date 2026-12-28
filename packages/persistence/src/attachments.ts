import type { AttachmentTarget, Data } from '@ftw/contracts'
import { requireThat, type Session } from './db'

// A quotation confirmation belongs to a specific version, a claim spans all its decisions.
const targets = {
  quote_confirmation: ['quote', 'quote_versions', 'version_id'],
  order_handover: ['document', 'orders', 'order_id'],
  order_milestone: ['document', 'order_milestones', 'milestone_id'],
  custody_event: ['fulfillment', 'custody_events', 'event_id'],
  claim_evidence: ['fulfillment', 'claims', 'claim_id'],
  bank_entry: ['finance', 'bank_entries', 'entry_id'],
  account_change: ['finance', 'bank_account_changes', 'change_id'],
  compliance_task: ['compliance.read', 'compliance_tasks', 'task_id'],
} as const
type Target = Pick<Data<'attachment'>, 'target_type' | 'target_id'>
type Stored = Omit<Data<'attachment'>, 'created_at' | 'created_by'> & { object_ref: string }
export const evidencePermission = (type: AttachmentTarget) => targets[type][0]

export async function checkTarget(s: Session, { target_type, target_id }: Target) {
  const [, table, key] = targets[target_type]
  const limited = target_type === 'compliance_task' && ['运营', '资料员'].includes(s.actor.role)
  await s.one(
    `SELECT 1 FROM ${table} WHERE @s AND ${key}=?` + (limited ? ' AND reviewer_role=?' : ''),
    target_id,
    s.actor.role,
  )
}
export const activeAttachment = `NOT EXISTS (SELECT 1 FROM attachment_archives ar
  WHERE @s.ar AND ar.attachment_id=a.attachment_id)`
const active = `SELECT a.* FROM evidence_attachments a WHERE @s.a AND ${activeAttachment}`
export async function listAttachments(s: Session, target: Target) {
  await checkTarget(s, target)
  const rows = await s.rows(
    active + ' AND a.target_type=? AND a.target_id=? ORDER BY a.created_at DESC,a.attachment_id',
    target.target_type,
    target.target_id,
  )
  await s.audit('evidence.read', target.target_id)
  return rows
}
export async function saveAttachment(s: Session, row: Stored) {
  await checkTarget(s, row)
  await s.insert('evidence_attachments', row)
  await s.audit('evidence.upload', row.attachment_id, 'ok', { evidence_ref: row.sha256 })
  return s.one(active + ' AND a.attachment_id=?', row.attachment_id)
}
export async function authorizedAttachment(s: Session, id: string) {
  const row = await s.one<Stored>(active + ' AND a.attachment_id=?', id)
  requireThat(await s.permitted(evidencePermission(row.target_type)), 403, 'scope_denied')
  await checkTarget(s, row)
  return row
}
export async function archiveAttachment(s: Session, id: string) {
  await authorizedAttachment(s, id)
  await s.insert('attachment_archives', { attachment_id: id })
  await s.audit('evidence.archive', id)
  return { ok: true }
}
