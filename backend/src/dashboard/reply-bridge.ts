import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import type { WASocket } from '@whiskeysockets/baileys'
import { config } from '../config/env.js'
import { getSupabase } from '../database/supabase.js'
import {sendDashboardText} from './outbound-logger.js'

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
let activeSocket: WASocket | null = null
let connected = false
let started = false

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function authorized(value: unknown): boolean {
  const secret = process.env.THI_INTERNAL_BRIDGE_TOKEN
  if (typeof value !== 'string' || !secret || secret.length < 24) return false
  const a = Buffer.from(value), b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = ''
  for await (const chunk of req) {
    text += chunk.toString('utf8')
    if (text.length > 10_000) throw new Error('Request too large')
  }
  const parsed: unknown = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body')
  return parsed as Record<string, unknown>
}

function allowedJid(jid: string) {
  if (!jid.endsWith('@lid') && !jid.endsWith('@s.whatsapp.net')) return false
  const raw = jid.toLowerCase(), digits = raw.split('@')[0].replace(/\D/g, '')
  return config.allowedContacts.some(contact => {
    const candidate = contact.trim().toLowerCase()
    const allowed = candidate.split('@')[0].replace(/\D/g, '')
    return candidate === raw || (allowed.length >= 8 && allowed === digits)
  })
}

async function sendReply(input: Record<string, unknown>) {
  const inquiryId = String(input.inquiryId ?? '')
  const agentId = String(input.agentId ?? '')
  const key = String(input.idempotencyKey ?? '')
  const body = typeof input.text === 'string' ? input.text.trim() : ''
  if (!isId(inquiryId) || !isId(agentId) || !isId(key) || !body || body.length > 3000) {
    return { status: 400, result: { error: 'Invalid reply.' } }
  }
  const db = getSupabase()
  const { data: staff, error: staffError } = await db.from('thi_staff_profiles')
    .select('id').eq('id', agentId).eq('is_active', true).maybeSingle()
  if (staffError) throw staffError
  if (!staff) return { status: 403, result: { error: 'Inactive staff account.' } }
  const { data: prior, error: priorError } = await db.from('thi_dashboard_outbox')
    .select('status,whatsapp_id,inquiry_id,agent_id').eq('id', key).maybeSingle()
  if (priorError) throw priorError
  if (prior) {
    if (prior.agent_id !== agentId || prior.inquiry_id !== inquiryId) {
      return { status: 409, result: { error: 'Request ID already used.' } }
    }
    return prior.status === 'sent'
      ? { status: 200, result: { success: true, duplicate: true, whatsappId: prior.whatsapp_id } }
      : { status: 409, result: { error: 'Reply is already processing or needs manual review. Refresh the chat.' } }
  }
  if (!connected || !activeSocket) return { status: 503, result: { error: 'WhatsApp is disconnected.' } }
  const { data: inquiry, error: inquiryError } = await db.from('thi_inquiries')
    .select('id,status,thi_customers(jid)').eq('id', inquiryId).maybeSingle()
  if (inquiryError) throw inquiryError
  const customer = inquiry?.thi_customers as { jid: string } | { jid: string }[] | null | undefined
  const jid = Array.isArray(customer) ? customer[0]?.jid : customer?.jid
  if (!inquiry || !jid || !allowedJid(jid)) {
    return { status: 404, result: { error: 'Open allowlisted inquiry not found.' } }
  }
  if (inquiry.status === 'resolved' || inquiry.status === 'bot_active') {
    return { status: 409, result: { error: 'Inquiry is resolved or customer is using /bot.' } }
  }
  const { error: insertError } = await db.from('thi_dashboard_outbox').insert({
    id: key, inquiry_id: inquiryId, agent_id: agentId, body, status: 'queued',
  })
  if (insertError?.code === '23505') return { status: 409, result: { error: 'Reply already submitted. Refresh the chat.' } }
  if (insertError) throw insertError

  const { data: canSend, error: beginError } = await db.rpc('thi_begin_dashboard_reply', {
    p_jid: jid, p_inquiry_id: inquiryId, p_agent_id: agentId,
  })
  if (beginError || !canSend) {
    await db.from('thi_dashboard_outbox').update({ status: 'failed', error: beginError?.message ?? 'Bot active or inquiry closed' }).eq('id', key)
    return beginError
      ? { status: 500, result: { error: 'Dashboard reply database function unavailable. Run migration 012.' } }
      : { status: 409, result: { error: 'Customer switched to /bot or the inquiry closed. Reply was not sent.' } }
  }

  try {
    const sent = await sendDashboardText(activeSocket, jid, body, agentId)
    if (!sent?.key?.id) throw new Error('WhatsApp did not return a message ID')
    const { error: updateError } = await db.from('thi_dashboard_outbox').update({
      status: 'sent', whatsapp_id: sent.key.id, sent_at: new Date().toISOString(), error: null,
    }).eq('id', key)
    if (updateError) throw updateError
    return { status: 200, result: { success: true, whatsappId: sent.key.id } }
  } catch (error) {
    // Never retry automatically: the phone may have received the message.
    await db.from('thi_dashboard_outbox').update({
      status: 'failed', error: String(error).slice(0, 500),
    }).eq('id', key)
    return { status: 503, result: { error: 'Send status unknown. Refresh the chat and check WhatsApp before resending.' } }
  }
}

function serve() {
  if (started) return
  if (!process.env.THI_INTERNAL_BRIDGE_TOKEN || process.env.THI_INTERNAL_BRIDGE_TOKEN.length < 24) {
    console.warn('[THi Dashboard] Reply bridge disabled: set a 24+ character THI_INTERNAL_BRIDGE_TOKEN.')
    return
  }
  started = true
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/action') return json(res, 404, { error: 'Not found.' })
    if (!authorized(req.headers['x-thi-bridge-token'])) return json(res, 401, { error: 'Unauthorized.' })
    try {
      const reply = await sendReply(await readBody(req))
      return json(res, reply.status, reply.result)
    } catch (error) {
      console.error('[THi Dashboard] Reply failed:', error)
      return json(res, 500, { error: 'Could not process reply.' })
    }
  })
  const port = Number(process.env.THI_DASHBOARD_BRIDGE_PORT ?? '8787')
  server.listen(port, '127.0.0.1', () => console.log(`[THi Dashboard] Reply bridge on 127.0.0.1:${port}`))
}

/** Attach to the SAME socket after attachOutboundDashboardLogger(socket). */
export function attachDashboardReplyBridge(socket: WASocket): void {
  if (process.env.THI_DASHBOARD_LOGGING_ENABLED !== 'true') {
    console.warn('[THi Dashboard] Reply bridge requires outgoing logging enabled.')
    return
  }
  activeSocket = socket
  connected = false
  socket.ev.on('connection.update', ({ connection }) => {
    if (activeSocket !== socket) return
    if (connection === 'open') connected = true
    if (connection === 'close') connected = false
  })
  serve()
}
