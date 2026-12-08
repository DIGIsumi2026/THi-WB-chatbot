import type { WASocket, WAMessage } from '@whiskeysockets/baileys'
import { config } from '../config/env.js'
import { getSupabase } from '../database/supabase.js'

/**
 * Step 3B.1 — inbound customer-message logger (test-contact only).
 *
 * Additive Baileys listener: does NOT reply, update bot sessions, observe
 * outgoing messages, or interfere with the product/brand poll handlers.
 *
 * Requires public.thi_customers, public.thi_inquiries and
 * public.thi_whatsapp_messages from migration 005_sales_dashboard.sql.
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

/**
 * WhatsApp LIDs (123@lid) are private identifiers, NOT phone numbers.
 * Only accept a WhatsApp PN JID (e.g. 9477...@s.whatsapp.net).
 * Never strip the digits from an @lid or invent a phone number.
 */
function phoneFromPnJid(candidate: unknown): string | null {
  if (typeof candidate !== 'string') return null
  const match = /^(\d{7,15})(?::\d+)?@s\.whatsapp\.net$/i.exec(candidate.trim())
  return match ? `+${match[1]}` : null
}

type MessageKeyWithPn = WAMessage['key'] & { senderPn?: string | null }
type LidLookupSocket = {
  signalRepository?: {
    lidMapping?: {
      getPNForLID?: (lidJid: string) => Promise<string | null | undefined> | string | null | undefined
    }
  }
}

async function resolveCustomerPhone(socket: WASocket, message: WAMessage, jid: string): Promise<string | null> {
  const key = message.key as MessageKeyWithPn

  // Direct message alternate JIDs and PN provided by modern Baileys versions.
  for (const candidate of [jid, key.remoteJidAlt, key.senderPn]) {
    const phone = phoneFromPnJid(candidate)
    if (phone) return phone
  }

  // Baileys only knows a LID-to-phone mapping if WhatsApp provided it previously.
  if (!jid.endsWith('@lid')) return null
  try {
    const lidMapping = (socket as unknown as LidLookupSocket).signalRepository?.lidMapping
    if (!lidMapping?.getPNForLID) return null
    const pnJid = await lidMapping.getPNForLID(jid)
    return phoneFromPnJid(pnJid)
  } catch (error) {
    console.warn('[THi Dashboard] Phone mapping unavailable:',
      error instanceof Error ? error.message : String(error))
    return null
  }
}

async function ensureCustomer(jid: string, pushName: string | null, phone: string | null): Promise<string> {
  const db = getSupabase()
  const now = new Date().toISOString()
  const { data: found, error: findError } = await db.from('thi_customers')
    .select('id,display_name,phone').eq('jid', jid).maybeSingle()
  if (findError) throw findError

  if (found) {
    const update: Record<string, string> = { last_seen_at: now }
    if (!found.display_name && pushName) update.display_name = pushName
    // Backfill previously NULL phone values. Never overwrite a number entered by staff.
    if (!found.phone && phone) update.phone = phone
    const { error } = await db.from('thi_customers').update(update).eq('id', found.id)
    if (error) throw error
    if (update.phone) console.log('[THi Dashboard] Customer phone found from WhatsApp mapping.')
    return found.id as string
  }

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

async function recordInbound(socket: WASocket, message: WAMessage): Promise<void> {
  const jid = message.key.remoteJid
  const waId = message.key.id
  if (!jid || !waId || message.key.fromMe || !isCustomerChat(jid)) return

  const content = extractContent(message)
  if (!content) return

  const when = messageTimestamp(message)
  const now = new Date().toISOString()
  const name = message.pushName?.trim().slice(0, 120) || null
  const phone = await resolveCustomerPhone(socket, message, jid)
  // Update customer BEFORE duplicate check, allowing a previously NULL phone
  // to be filled if newer message metadata or mapping supplies it.
  const customerId = await ensureCustomer(jid, name, phone)

  const db = getSupabase()
  // Idempotent on WhatsApp message ID, including reconnects and duplicate events.
  const { data: existing, error: checkError } = await db.from('thi_whatsapp_messages')
    .select('id').eq('chat_jid', jid).eq('whatsapp_id', waId).maybeSingle()
  if (checkError) throw checkError
  if (existing) return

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

  // Update human-pending status according to THIS customer's current mode.
  // Bot browsing is not counted as a pending human reply; normal human-chat
  // messages reopen pending status until sales responds.
  const { error: updateError } = await db.rpc('thi_note_inbound_for_dashboard', {
    p_jid: jid,
    p_inquiry_id: inquiryId,
    p_at: when,
    p_text: content.body
  })
  if (updateError) throw new Error(`Could not update inquiry ownership: ${updateError.message}`)

  console.log('[THi Dashboard] Inbound message saved to Supabase:', waId)
}

function schedule(socket: WASocket, message: WAMessage): void {
  const jid = message.key.remoteJid
  if (!jid || !isCustomerChat(jid) || message.key.fromMe) return
  const previous = pendingByJid.get(jid) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(() => recordInbound(socket, message))
  pendingByJid.set(jid, next)
  void next.catch(error => {
    console.error('[THi Dashboard] Inbound logging failed:',
      error instanceof Error ? error.message : error)
  }).finally(() => {
    if (pendingByJid.get(jid) === next) pendingByJid.delete(jid)
  })
}

/**
 * When WhatsApp sends a contact update with both LID and PN identifiers,
 * populate the phone field for an already-known customer. Do not create
 * customers or inquiries from contact metadata alone.
 */
type ContactWithPhone = { id?: string | null; lid?: string | null; phoneNumber?: string | null }
async function backfillPhoneFromContact(contact: ContactWithPhone): Promise<void> {
  const lid = contact.id?.endsWith('@lid') ? contact.id
    : contact.lid?.endsWith('@lid') ? contact.lid : null
  if (!lid || !isCustomerChat(lid)) return

  const contactPhone = contact.phoneNumber?.trim()
  const phone = phoneFromPnJid(contactPhone) ?? phoneFromPnJid(contact.id) ??
    (contactPhone && /^\+?\d{7,15}$/.test(contactPhone)
      ? `+${contactPhone.replace(/^\+/, '')}` : null)
  if (!phone) return

  const db = getSupabase()
  const { error } = await db.from('thi_customers')
    .update({ phone })
    .eq('jid', lid)
    .is('phone', null)
  if (error) throw error
}

/**
 * Attempt to fill previously NULL phone values after reconnect.
 * This only checks allowed test LIDs and only uses mappings already known
 * to Baileys; it never tries to guess or reverse a WhatsApp LID.
 */
async function backfillKnownTestPhones(socket: WASocket): Promise<void> {
  const lidMapping = (socket as unknown as LidLookupSocket).signalRepository?.lidMapping
  if (!lidMapping?.getPNForLID) return
  const allowedLids = config.allowedContacts.map(s => s.trim())
    .filter(jid => jid.endsWith('@lid'))
  for (const jid of allowedLids) {
    try {
      const phone = phoneFromPnJid(await lidMapping.getPNForLID(jid))
      if (!phone) continue
      const { error } = await getSupabase().from('thi_customers')
        .update({ phone }).eq('jid', jid).is('phone', null)
      if (error) throw error
    } catch (error) {
      console.warn('[THi Dashboard] Saved contact phone mapping could not be applied:',
        error instanceof Error ? error.message : String(error))
    }
  }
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
    for (const message of messages) schedule(socket, message)
  })

  // Some versions provide the phone number later via contact synchronization.
  const handleContacts = (contacts: ContactWithPhone[]) => {
    for (const contact of contacts) {
      void backfillPhoneFromContact(contact).catch(error => {
        console.error('[THi Dashboard] Contact phone enrichment failed:',
          error instanceof Error ? error.message : error)
      })
    }
  }
  socket.ev.on('contacts.upsert', handleContacts)
  socket.ev.on('contacts.update', handleContacts)

  socket.ev.on('connection.update', ({ connection }) => {
    if (connection !== 'open') return
    void backfillKnownTestPhones(socket).catch(error => {
      console.error('[THi Dashboard] Phone lookup on reconnect failed:',
        error instanceof Error ? error.message : error)
    })
  })

  console.log('[THi Dashboard] Inbound logger enabled for allowlisted test contacts.')
}
