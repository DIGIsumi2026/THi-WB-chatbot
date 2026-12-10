import type { WASocket, WAMessage } from '@whiskeysockets/baileys'
import { AsyncLocalStorage } from 'node:async_hooks'
import { config } from '../config/env.js'
import { getSupabase } from '../database/supabase.js'
import { BOT_STOP_CONFIRMATION, LEGACY_BOT_STOP_CONFIRMATION } from '../whatsapp/bot-messages.js'

/**
 * THi Dashboard - Step 3B.2: monitor outgoing messages from the linked WhatsApp account.
 *
 * IMPORTANT:
 *  - Attach to the SAME socket as your existing chatbot, only once per socket.
 *  - Keep attachInboundDashboardLogger(socket) from Step 3B.1.
 *  - Do NOT install alongside attachDashboardBridge(socket) from the earlier full
 *    dashboard package: it already wraps sendMessage and records outgoing messages.
 *  - This version watches ONLY allowlisted test customers with existing inquiries.
 *  - It does not send WhatsApp messages or modify the product /bot / poll handlers.
 *
 * A fromMe message is not automatically a human reply: the Node.js chatbot also
 * sends fromMe messages. Locally sent message IDs are tagged before classification.
 * Untagged recent outgoing messages are inferred to be from another linked device.
 * This inference can be wrong after delayed sync or a restart; validate on phones.
 */

const seenSockets = new WeakSet<WASocket>()
const localBotIds = new Map<string, number>()
const dashboardSendContext = new AsyncLocalStorage<{agentId: string}>()
const localDashboardIds = new Map<string, { agentId: string; at: number }>()
const byChatQueue = new Map<string, Promise<void>>()
const BOT_ID_CACHE_LIMIT = 5000
const BOT_ECHO_GRACE_MS = 1100
// Old history-sync echoes must not be interpreted as new human takeovers.
const FRESH_MESSAGE_WINDOW_MS = 2 * 60_000
const LOCAL_SEND_SETTLE_TIMEOUT_MS = 8000
// Per-chat rather than global: Customer A's bot activity must never affect B.
const localSendsByJid = new Map<string, number>()

function changeLocalSends(jid: string, delta: number): void {
  const next = (localSendsByJid.get(jid) ?? 0) + delta
  if (next <= 0) localSendsByJid.delete(jid)
  else localSendsByJid.set(jid, next)
}

/** Wait for an in-flight bot send in the SAME chat to expose its WhatsApp ID. */
async function waitForLocalSends(jid: string): Promise<boolean> {
  const until = Date.now() + LOCAL_SEND_SETTLE_TIMEOUT_MS
  while ((localSendsByJid.get(jid) ?? 0) > 0 && Date.now() < until) {
    await new Promise<void>(resolve => setTimeout(resolve, 100))
  }
  return (localSendsByJid.get(jid) ?? 0) === 0
}

function isValidPersonalJid(jid: string): boolean {
  return jid.endsWith('@lid') || jid.endsWith('@s.whatsapp.net')
}

function isAllowedContact(jid: string): boolean {
  if (config.allowedContacts.length === 0) return false
  const value = jid.trim().toLowerCase()
  const digits = value.split('@')[0].replace(/\D/g, '')
  return config.allowedContacts.some(raw => {
    const allowed = raw.trim().toLowerCase()
    const allowedDigits = allowed.split('@')[0].replace(/\D/g, '')
    return value === allowed || (allowedDigits.length >= 8 && digits === allowedDigits)
  })
}

function rememberBotMessage(id: string): void {
  localBotIds.set(id, Date.now())
  if (localBotIds.size > BOT_ID_CACHE_LIMIT) {
    const oldest = localBotIds.keys().next().value
    if (oldest) localBotIds.delete(oldest)
  }
}

function rememberDashboardMessage(id: string, agentId: string): void {
  localDashboardIds.set(id, { agentId, at: Date.now() })
  if (localDashboardIds.size > BOT_ID_CACHE_LIMIT) {
    const oldest = localDashboardIds.keys().next().value
    if (oldest) localDashboardIds.delete(oldest)
  }
}

/** Use only from the authenticated local dashboard bridge. */
export function sendDashboardText(socket: WASocket, jid: string, text: string, agentId: string) {
  return dashboardSendContext.run({ agentId }, () => socket.sendMessage(jid, { text }))
}

function messageTime(message: WAMessage): Date | null {
  const seconds = Number(String(message.messageTimestamp ?? ''))
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const date = new Date(seconds * 1000)
  return Number.isNaN(date.getTime()) ? null : date
}

function isRecentlySent(message: WAMessage): boolean {
  const date = messageTime(message)
  if (!date) return false
  const age = Date.now() - date.getTime()
  return age >= -60_000 && age <= FRESH_MESSAGE_WINDOW_MS
}

/** Avoid counting poll votes, edit/reaction events, and other protocol traffic. */
function readOutgoingContent(message: WAMessage): { body: string; mediaType: string | null } | null {
  const outer = message.message
  const content = outer?.ephemeralMessage?.message ??
    outer?.viewOnceMessage?.message ??
    outer?.viewOnceMessageV2?.message ??
    outer
  if (!content) return null
  if (content.protocolMessage || content.reactionMessage ||
    content.pollCreationMessage || content.pollCreationMessageV3 ||
    content.pollUpdateMessage ||
    content.interactiveMessage || content.interactiveResponseMessage) return null

  const text = (
    content.conversation ??
    content.extendedTextMessage?.text ??
    content.imageMessage?.caption ??
    content.videoMessage?.caption ??
    content.documentMessage?.caption ??
    ''
  ).trim().slice(0, 3000)
  const mediaType = content.imageMessage ? 'image' :
    content.videoMessage ? 'video' :
    content.documentMessage ? 'document' :
    content.audioMessage ? 'audio' :
    content.stickerMessage ? 'sticker' : null
  if (!text && !mediaType) return null
  return { body: text || `[${mediaType}]`, mediaType }
}

function phoneFromJid(jid: string | null | undefined): string | null {
  if (!jid) return null
  const found = /^(\d{7,15})(?::\d+)?@s\.whatsapp\.net$/.exec(jid)
  return found ? `+${found[1]}` : null
}

type Customer = { id: string; jid: string }
type MessageWithAlternate = WAMessage['key'] & { senderPn?: string | null }

/** Match only a customer already created by Step 3B.1, never invent a phone from a LID. */
async function findExistingCustomer(message: WAMessage): Promise<Customer | null> {
  const jid = message.key.remoteJid
  if (!jid || !isValidPersonalJid(jid)) return null
  const key = message.key as MessageWithAlternate
  const candidates = [jid, key.remoteJidAlt, key.senderPn]
    .filter((v): v is string => typeof v === 'string' && isValidPersonalJid(v))
  const db = getSupabase()

  for (const candidate of new Set(candidates)) {
    const { data, error } = await db.from('thi_customers')
      .select('id,jid').eq('jid', candidate).maybeSingle()
    if (error) throw error
    if (data && isAllowedContact(data.jid)) return data as Customer
  }

  // If the phone was previously verified (Step 3B.1), it can join an incoming
  // @lid conversation to an outgoing phone-JID event. Never match by LID digits.
  const phone = candidates.map(phoneFromJid).find(Boolean)
  if (!phone) return null
  const { data, error } = await db.from('thi_customers')
    .select('id,jid').eq('phone', phone).limit(2)
  if (error) throw error
  if (data?.length === 1 && isAllowedContact(data[0].jid)) {
    return data[0] as Customer
  }
  return null
}

async function getOpenInquiry(customerId: string) {
  const { data, error } = await getSupabase().from('thi_inquiries')
    .select('id,status,started_at,last_message_at,first_human_reply_at,last_human_reply_at')
    .eq('customer_id', customerId)
    .neq('status', 'resolved')
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data
}

function newestIso(a: string | null | undefined, b: string): string {
  return a && Date.parse(a) > Date.parse(b) ? a : b
}

/**
 * A phone reply updates SLA timestamps but MUST NOT cancel a customer's /bot.
 * PostgreSQL performs ownership + inquiry updates together, per customer.
 */
async function applyHumanReply(
  customer: Customer,
  inquiry: NonNullable<Awaited<ReturnType<typeof getOpenInquiry>>>,
  when: string,
  source: 'manual_phone' | 'manual_dashboard',
  agentId?: string | null
): Promise<void> {
  if (source === 'manual_dashboard' && !agentId) {
    throw new Error('Dashboard reply missing agent identity')
  }
  const { data, error } = source === 'manual_dashboard'
    ? await getSupabase().rpc('thi_note_dashboard_reply', {
        p_jid: customer.jid, p_inquiry_id: inquiry.id, p_at: when, p_agent_id: agentId
      })
    : await getSupabase().rpc('thi_note_manual_phone_reply', {
        p_jid: customer.jid, p_inquiry_id: inquiry.id, p_at: when
      })
  if (error) throw new Error(`Manual reply status update failed: ${error.message}`)
  console.log(data === true
    ? '[THi Dashboard] Human reply recorded; sales controls this chat.'
    : '[THi Dashboard] Human reply recorded; bot mode preserved or old sync ignored.')
}

async function recordOutgoing(message: WAMessage, eventType: 'notify' | 'append', socketStartedAt: number): Promise<void> {
  if (!message.key.fromMe || !message.message || !message.key.id) return
  const jid = message.key.remoteJid
  if (!jid || !isValidPersonalJid(jid)) return
  const details = readOutgoingContent(message)
  if (!details) return
  const customer = await findExistingCustomer(message)
  if (!customer) return
  const inquiry = await getOpenInquiry(customer.id)
  if (!inquiry) return

  const db = getSupabase()
  const waId = message.key.id
  const isStopConfirmation = details.mediaType === null &&
    (details.body === BOT_STOP_CONFIRMATION || details.body === LEGACY_BOT_STOP_CONFIRMATION)
  const { data: already, error: lookupError } = await db.from('thi_whatsapp_messages')
    .select('id,source,sent_by_agent').eq('chat_jid', customer.jid).eq('whatsapp_id', waId).maybeSingle()
  if (lookupError) throw lookupError
  if (already) {
    // A prior bot echo may have been saved before its local send was tagged.
    // Correct the record and, critically, never run the manual-reply RPC for it.
    if (isStopConfirmation && already.source !== 'bot') {
      const { error: correctionError } = await db.from('thi_whatsapp_messages')
        .update({ source: 'bot' }).eq('id', already.id)
      if (correctionError) throw correctionError
      console.warn('[THi Dashboard] Corrected /stop bot confirmation source. Review any older human reply metrics.')
      return
    }
    // If recording succeeded but the status RPC failed, a repeated sync event
    // can safely retry the idempotent reply-state transition.
    if (already.source === 'manual_phone' || already.source === 'manual_dashboard') {
      await applyHumanReply(customer, inquiry,
        messageTime(message)?.toISOString() ?? new Date().toISOString(), already.source, already.sent_by_agent)
    }
    return
  }

  // Bot messages can echo via messages.upsert BEFORE sendMessage() resolves.
  // Wait for local sends in this chat only, not sends to other customers.
  const settled = await waitForLocalSends(jid)
  if (settled) {
    await new Promise<void>(resolve => setTimeout(resolve, BOT_ECHO_GRACE_MS))
  }
  const isKnownBot = localBotIds.has(waId)
  const dashboardSend = localDashboardIds.get(waId)
  // Do not take over chats for messages sent before this socket was attached.
  // Such messages can be delayed history-sync echoes from previous bot runs.
  const msgDate = messageTime(message)
  const fresh = isRecentlySent(message) && !!msgDate &&
    msgDate.getTime() >= socketStartedAt - 5000
  // Never assign a manual source when a local bot send is still unresolved.
  // A stale or ambiguous echo must not lock a customer's bot session.
  const source = isStopConfirmation ? 'bot' : dashboardSend ? 'manual_dashboard' : isKnownBot ? 'bot' :
    (fresh && settled ? 'manual_phone' : 'outbound_unknown')

  const date = messageTime(message)
  const when = date?.toISOString() ?? new Date().toISOString()
  const { error: insertError } = await db.from('thi_whatsapp_messages').insert({
    inquiry_id: inquiry.id,
    customer_id: customer.id,
    chat_jid: customer.jid,
    whatsapp_id: waId,
    direction: 'outbound',
    source,
    sent_by_agent: dashboardSend?.agentId ?? null,
    body: details.body,
    media_type: details.mediaType,
    whatsapp_at: when,
    observed_at: new Date().toISOString(),
    delivery_status: 'observed'
  })
  if (insertError?.code === '23505') return
  if (insertError) throw insertError

  if (source === 'manual_phone' || source === 'manual_dashboard') {
    await applyHumanReply(customer, inquiry, when, source, dashboardSend?.agentId)
    console.log(`[THi Dashboard] ${source} reply observed (${eventType}); session mode checked.`)
  } else {
    const { error: statusError } = await db.from('thi_inquiries').update({
      last_message_at: newestIso(inquiry.last_message_at, when),
      updated_at: new Date().toISOString()
    }).eq('id', inquiry.id)
    if (statusError) throw statusError
    console.log(`[THi Dashboard] Outgoing ${source} message observed.`)
  }
}

function queueOutgoing(message: WAMessage, type: 'notify' | 'append', socketStartedAt: number): Promise<void> {
  const jid = message.key.remoteJid
  if (!message.key.fromMe || !jid || !isValidPersonalJid(jid)) return Promise.resolve()
  const previous = byChatQueue.get(jid) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(() => recordOutgoing(message, type, socketStartedAt))
  byChatQueue.set(jid, next)
  void next.catch(error => {
    console.error('[THi Dashboard] Outbound logging failed:', error instanceof Error ? error.message : error)
  }).finally(() => {
    if (byChatQueue.get(jid) === next) byChatQueue.delete(jid)
  })
  return next
}

/** Attach once to the existing QR-linked WhatsApp socket. */
export function attachOutboundDashboardLogger(socket: WASocket): void {
  if (process.env.THI_DASHBOARD_LOGGING_ENABLED !== 'true') {
    console.log('[THi Dashboard] Outgoing logging disabled.')
    return
  }
  if (seenSockets.has(socket)) return
  seenSockets.add(socket)
  const startedAt = Date.now()

  // Hook relayMessage first: Baileys generally calls it from sendMessage(),
  // supplying messageId BEFORE the WhatsApp message is echoed to this device.
  const originalRelay = socket.relayMessage.bind(socket)
  socket.relayMessage = (async (...args: Parameters<WASocket['relayMessage']>) => {
    const messageId = args[2]?.messageId
    const dashboard = dashboardSendContext.getStore()
    if (messageId && dashboard) rememberDashboardMessage(messageId, dashboard.agentId)
    else if (messageId) rememberBotMessage(messageId)
    return originalRelay(...args)
  }) as WASocket['relayMessage']

  const originalSend = socket.sendMessage.bind(socket)
  socket.sendMessage = (async (...args: Parameters<WASocket['sendMessage']>) => {
    const jid = args[0]
    if (jid) changeLocalSends(jid, 1)
    let recorded: Promise<void> | undefined
    let sent: Awaited<ReturnType<WASocket['sendMessage']>> | undefined
    const dashboard = dashboardSendContext.getStore()
    try {
      sent = await originalSend(...args)
      if (sent?.key?.id) {
        if (dashboard) rememberDashboardMessage(sent.key.id, dashboard.agentId)
        else rememberBotMessage(sent.key.id)
        // Record local replies even if WhatsApp never echoes them back.
        recorded = queueOutgoing(sent, 'notify', startedAt)
      }
    } finally {
      if (jid) changeLocalSends(jid, -1)
    }
    // The dashboard reports success only once WhatsApp AND the inquiry state
    // have been written. Bot replies continue using the existing async logger.
    if (dashboard && recorded) await recorded
    return sent
  }) as WASocket['sendMessage']

  socket.ev.on('messages.upsert', ({ type, messages }) => {
    if (type !== 'notify' && type !== 'append') return
    for (const message of messages) queueOutgoing(message, type, startedAt)
  })

  console.log('[THi Dashboard] Outgoing observer enabled for allowlisted customers.')
}
