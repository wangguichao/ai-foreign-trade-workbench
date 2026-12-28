import { analyzeMessage, aiStatus, paymentAlert } from '@ftw/ai'
import type { ApproveReply, LeadMessage, MessageInput } from '@ftw/contracts'
import { requireThat, Session, uid } from './db'
import { activeLead, findLead } from './inquiries'
import { quarantine } from './finance'
import type { Meter } from './quota'

const snapshot = `SELECT * FROM lead_messages WHERE @s AND lead_id=? AND message_id=?
  ORDER BY version_no DESC LIMIT 1`
const latest = (s: Session, lead: string, id: string) => s.one<LeadMessage>(snapshot, lead, id)

export async function messages(s: Session, lead: string) {
  await findLead(s, lead)
  const rows = await s.rows<LeadMessage>(
    `SELECT history.*,u.display_name AS approver_name FROM (
    SELECT DISTINCT ON (message_id) * FROM lead_messages WHERE @s AND lead_id=?
    ORDER BY message_id,version_no DESC
  ) history LEFT JOIN users u ON @e.u AND u.user_id=history.approved_by ORDER BY recorded_at DESC,message_id`,
    lead,
  )
  await s.audit('message.read', lead)
  return rows
}

export async function addMessage(
  s: Session,
  lead_id: string,
  input: ReturnType<typeof MessageInput.parse>,
) {
  await activeLead(s, lead_id)
  const message_id = uid()
  const security_alert = paymentAlert(input.original_text)
  if (security_alert)
    requireThat(
      !/(?:\d[\s.-]*){7}/.test(input.original_text.normalize('NFKC')),
      422,
      'mask_account',
    )
  await s.insert('lead_messages', {
    lead_id,
    ...input,
    message_id,
    version_id: message_id,
    version_no: 1,
    status: input.direction === 'inbound' ? 'received' : 'draft',
    security_alert,
  })
  if (security_alert && input.direction === 'inbound') await quarantine(s, lead_id, message_id)
  await s.audit('message.create', message_id, 'ok', { version_id: message_id })
  return latest(s, lead_id, message_id)
}

async function append(
  s: Session,
  m: LeadMessage,
  action: string,
  changes: Partial<LeadMessage>,
  evidence?: string,
) {
  const version_id = uid()
  // Copy only the authorized snapshot. The database assigns the new author and timestamp.
  const fields: Partial<LeadMessage> = { ...m }
  delete fields.created_at
  delete fields.created_by
  await s.insert('lead_messages', {
    ...fields,
    ...changes,
    version_id,
    version_no: m.version_no + 1,
    previous_version_id: m.version_id,
  })
  await s.audit(action, m.message_id, 'ok', {
    version_id,
    previous_version_id: m.version_id,
    evidence_ref: evidence ?? null,
  })
  return latest(s, m.lead_id, m.message_id)
}

export async function prepareAnalysis(
  reader: Session,
  lead: string,
  id: string,
  authorized: boolean,
) {
  await activeLead(reader, lead)
  const initial = await latest(reader, lead, id)
  requireThat(initial.status === 'received', 409, 'message_state')
  requireThat(!aiStatus().text.ready || authorized, 422, 'ai_permission')
  return async (meter: Meter) => {
    const [{ usage, ...result }] = await meter('inquiry', [
      { object_id: id, call: () => analyzeMessage(initial.original_text) },
    ])
    return {
      write: async (s: Session) => {
        await activeLead(s, lead)
        const m = await latest(s, lead, id)
        requireThat(m.version_id === initial.version_id, 409, 'stale_version')
        return append(
          s,
          m,
          'message.analyze',
          { ...result, status: 'draft' },
          JSON.stringify({ mode: result.ai_mode, usage }),
        )
      },
    }
  }
}

export async function approveReply(
  s: Session,
  lead: string,
  id: string,
  input: ReturnType<typeof ApproveReply.parse>,
) {
  await activeLead(s, lead)
  const m = await latest(s, lead, id)
  requireThat(m.version_id === input.expected_version_id, 409, 'stale_version')
  const reply_text =
    input.reply_text ?? m.ai_reply_draft ?? (m.direction === 'outbound' ? m.original_text : null)
  requireThat(m.status === 'draft' && reply_text, 409, 'message_state')
  const security_alert = m.security_alert || paymentAlert(reply_text)
  requireThat(!security_alert || input.independent_check_ref, 422, 'payment_verification')
  return append(s, m, 'message.approve', {
    status: 'approved',
    reply_text,
    security_alert,
    independent_check_ref: input.independent_check_ref ?? null,
    approved_by: s.userId,
    approved_at: new Date().toISOString(),
  })
}

export async function releaseReply(
  s: Session,
  lead: string,
  id: string,
  expected: string,
  sent: boolean,
) {
  await activeLead(s, lead)
  const m = await latest(s, lead, id)
  requireThat(m.version_id === expected, 409, 'stale_version')
  requireThat(m.status === 'approved' && m.approved_by && m.reply_text, 409, 'message_state')
  if (sent) return append(s, m, 'message.sent', { status: 'sent' })
  await s.audit('message.export', id, 'ok', { version_id: m.version_id })
  return { text: m.reply_text }
}
