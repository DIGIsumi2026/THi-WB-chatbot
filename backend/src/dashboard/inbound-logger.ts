import type { WASocket, WAMessage } from '@whiskeysockets/baileys'
import { config } from '../config/env.js'
import { getSupabase } from '../database/supabase.js'

/*
 * inbound customer-message logger (test-contact)
 */
const attachedSockets = new WeakSet<WASocket>()
const pendingByJid = new Map<string, Promise<void>>()

function isAllowedTestContact(jid: string): boolean {
  if (!config.allowedContacts.length) return false
  const normalizedJid = jid.toLowerCase()
  const jidNumber = normalizedJid.split('@')[0].replace(/\D/g, '')
  return config.allowedContacts.some(value => {
    const allowed = value.trim().toLowerCase()
    const allowedNumber = allowed.replace(/\D/g, '')
    return allowed === normalizedJid ||
      (allowedNumber.length >= 8 && jidNumber === allowedNumber)
  })
}

function isCustomerChat(jid: string): boolean {
  return (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')) &&
    isAllowedTestContact(jid)
}

function extractContent(message: WAMessage): { body: string; mediaType: string | null } | null {
  const first = message.message
  const content = first?.ephemeralMessage?.message ??
    first?.viewOnceMessage?.message ??
    first

  if (!content) return null
  if (content.protocolMessage || content.reactionMessage ||
      content.pollCreationMessage || content.pollCreationMessageV3 ||
      content.pollUpdateMessage) return null

  const body = (
    content.conversation ??
    content.extendedTextMessage?.text ??
    content.imageMessage?.caption ??
    content.videoMessage?.caption ??
    content.documentMessage?.caption ??
    content.buttonsResponseMessage?.selectedDisplayText ??
    content.listResponseMessage?.title ??
    ''
  ).trim().slice(0, 3000)

  const mediaType = content.imageMessage ? 'image' :
    content.videoMessage ? 'video' :
    content.audioMessage ? 'audio' :
    content.documentMessage ? 'document' :
    content.stickerMessage ? 'sticker' : null

  // Do not log empty/system events as customer inquiries.
  if (!body && !mediaType) return null
  return { body: body || `[${mediaType}]`, mediaType }
}

function messageTimestamp(message: WAMessage): string {
  const seconds = Number(String(message.messageTimestamp ?? ''))
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000).toISOString()
    : new Date().toISOString()
}

async function ensureCustomer(jid: string, pushName: string | null): Promise<string> {
  const db = getSupabase()
  const now = new Date().toISOString()
  const { data: found, error: findError } = await db.from('thi_customers')
    .select('id,display_name').eq('jid', jid).maybeSingle()
  if (findError) throw findError

  if (found) {
    const update: Record<string, string> = { last_seen_at: now }
    if (!found.display_name && pushName) update.display_name = pushName
    const { error } = await db.from('thi_customers').update(update).eq('id', found.id)
    if (error) throw error
    return found.id as string
  }

  const phone = jid.endsWith('@s.whatsapp.net')
    ? '+' + jid.split('@')[0].replace(/\D/g, '')
    : null // A @lid identifier is not a phone number.
  const { data: created, error } = await db.from('thi_customers').insert({
    jid, display_name: pushName, phone, first_seen_at: now, last_seen_at: now
  }).select('id').single()
  if (!error && created) return created.id as string

  // A second event may have created the same customer concurrently.
  if (error?.code === '23505') {
    const { data: retry, error: retryError } = await db.from('thi_customers')
      .select('id').eq('jid', jid).single()
    if (retryError) throw retryError
    return retry.id as string
  }
  throw error ?? new Error('Could not create customer record')
}

async function ensureInquiry(customerId: string, when: string): Promise<string> {
  const db = getSupabase()
  const { data: found, error: findError } = await db.from('thi_inquiries')
    .select('id').eq('customer_id', customerId).neq('status', 'resolved')
    .order('started_at', { ascending: false }).limit(1).maybeSingle()
  if (findError) throw findError
  if (found) return found.id as string

  const { data: created, error } = await db.from('thi_inquiries').insert({
    customer_id: customerId,
    status: 'new',
    started_at: when,
    last_message_at: when,
    last_customer_message_at: when
  }).select('id').single()
  if (!error && created) return created.id as string

  // Unique partial index: only one unresolved inquiry per customer.
  if (error?.code === '23505') {
    const { data: retry, error: retryError } = await db.from('thi_inquiries')
      .select('id').eq('customer_id', customerId).neq('status', 'resolved')
      .limit(1).single()
    if (retryError) throw retryError
    return retry.id as string
  }
  throw error ?? new Error('Could not create inquiry record')
}

async function recordInbound(message: WAMessage): Promise<void> {
  const jid = message.key.remoteJid
  const waId = message.key.id
  if (!jid || !waId || message.key.fromMe || !isCustomerChat(jid)) return

  const content = extractContent(message)
  if (!content) return

  const db = getSupabase()
  // Idempotent on WhatsApp message ID, including reconnects and duplicate events.
  const { data: existing, error: checkError } = await db.from('thi_whatsapp_messages')
    .select('id').eq('chat_jid', jid).eq('whatsapp_id', waId).maybeSingle()
  if (checkError) throw checkError
  if (existing) return

  const when = messageTimestamp(message)
  const now = new Date().toISOString()
  const name = message.pushName?.trim().slice(0, 120) || null
  const customerId = await ensureCustomer(jid, name)
  const inquiryId = await ensureInquiry(customerId, when)

  const { error: insertError } = await db.from('thi_whatsapp_messages').insert({
    inquiry_id: inquiryId,
    customer_id: customerId,
    chat_jid: jid,
    whatsapp_id: waId,
    direction: 'inbound',
    source: 'customer',
    body: content.body,
    media_type: content.mediaType,
    whatsapp_at: when,
    observed_at: now,
    delivery_status: 'observed'
  })
  if (insertError?.code === '23505') return // Same WhatsApp message already logged.
  if (insertError) throw insertError

  // Logging an inbound message does NOT mark it as human-pending or activate /bot.
  // The later inquiry-management stage will determine ownership and SLA status.
  const { error: updateError } = await db.from('thi_inquiries').update({
    last_message_at: when,
    last_customer_message_at: when,
    updated_at: now
  }).eq('id', inquiryId)
  if (updateError) throw updateError

  console.log('[THi Dashboard] Inbound message saved to Supabase:', waId)
}

function schedule(message: WAMessage): void {
  const jid = message.key.remoteJid
  if (!jid || !isCustomerChat(jid) || message.key.fromMe) return
  const previous = pendingByJid.get(jid) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(() => recordInbound(message))
  pendingByJid.set(jid, next)
  void next.catch(error => {
    console.error('[THi Dashboard] Inbound logging failed:',
      error instanceof Error ? error.message : error)
  }).finally(() => {
    if (pendingByJid.get(jid) === next) pendingByJid.delete(jid)
  })
}

/** Call once on the existing socket immediately after makeWASocket(). */
export function attachInboundDashboardLogger(socket: WASocket): void {
  if (process.env.THI_DASHBOARD_LOGGING_ENABLED !== 'true') {
    console.log('[THi Dashboard] Inbound logging disabled (test mode).')
    return
  }
  if (attachedSockets.has(socket)) return
  attachedSockets.add(socket)

  socket.ev.on('messages.upsert', ({ type, messages }) => {
    if (type !== 'notify') return // No historical backfill or inflated counts.
    for (const message of messages) schedule(message)
  })
  console.log('[THi Dashboard] Inbound logger enabled for allowlisted test contacts.')
}
