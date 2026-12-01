import type { WASocket, WAMessage } from '@whiskeysockets/baileys'
import { config } from '../config/env.js'
import { replyFor } from '../chatbot/router.js'
import { sendExperimentalBrandButtons } from './brand-buttons.js'

const processedMessageIds = new Set<string>()

function textFromMessage(message: WAMessage): string | null {
  const first = message.message
  const content = first?.ephemeralMessage?.message ?? first?.viewOnceMessage?.message ?? first
  const direct = content?.conversation ?? content?.extendedTextMessage?.text ?? content?.imageMessage?.caption
  if (direct) return direct
  const selectedButton = content?.buttonsResponseMessage?.selectedButtonId
  if (selectedButton) return selectedButton
  const selectedTemplate = content?.templateButtonReplyMessage?.selectedId
  if (selectedTemplate) return selectedTemplate
  const selectedRow = content?.listResponseMessage?.singleSelectReply?.selectedRowId
  if (selectedRow) return selectedRow
  const paramsJson = content?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
  if (paramsJson) {
    try {
      const parsed = JSON.parse(paramsJson) as { id?: string; selectedId?: string }
      return parsed.id ?? parsed.selectedId ?? null
    } catch { return null }
  }
  return null
}

function isAllowed(jid: string): boolean {
  if (!config.allowedContacts.length) return false // Safe default: don't reply to arbitrary personal chats.
  const value = jid.toLowerCase()
  const localPart = value.split('@')[0].replace(/\D/g,'')
  return config.allowedContacts.some(item => {
    const allowed = item.replace(/\D/g, '')
    return value === item || (allowed.length >= 8 && localPart === allowed)
  })
}

export async function handleIncomingMessage(socket: WASocket, message: WAMessage): Promise<void> {
  const jid = message.key.remoteJid
  if (!jid || message.key.fromMe) return
  if (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return
  if (!message.message) return
  const text = textFromMessage(message)
  if (!text?.trim()) return

  if (!isAllowed(jid)) {
    // The identifier may end in @s.whatsapp.net or @lid; include its full value in BOT_ALLOWED_CONTACTS.
    console.log(`[THi Bot] Ignored non-allowlisted chat (${jid}). Add this JID to BOT_ALLOWED_CONTACTS only if it is a test account.`)
    return
  }

  const messageId = `${jid}:${message.key.id ?? ''}`
  if (processedMessageIds.has(messageId)) return
  processedMessageIds.add(messageId)
  if (processedMessageIds.size > 2000) processedMessageIds.clear()

  const reply = await replyFor(jid, text)
  if (reply.brandChoices?.length) {
    // Always send readable text as a fallback; experimental buttons follow it.
    await socket.sendMessage(jid, { text: reply.text })
    if ((process.env.BRAND_BUTTON_MODE ?? 'experimental').toLowerCase() !== 'off') {
      try {
        await sendExperimentalBrandButtons(socket, jid, reply.brandChoices)
      } catch (error) {
        console.warn('[Brand buttons unavailable; text menu remains usable]', error)
      }
    }
    return
  }
  if (reply.productImages?.length) {
    await socket.sendMessage(jid, { text: reply.text })
    // Bounded to 5 per page. Optional env flag to disable media previews.
    if (process.env.SEND_PRODUCT_PREVIEW_IMAGES !== 'false') {
      for (const product of reply.productImages.slice(0, 5)) {
        try {
          await socket.sendMessage(jid, {
            image: { url: product.imageUrl }, caption: product.caption
          })
        } catch (error) {
          console.warn('[Product preview image failed]', error)
        }
      }
    }
    return
  }
  if (reply.imageUrl) {
    try {
      await socket.sendMessage(jid, { image: { url: reply.imageUrl }, caption: reply.text })
      return
    } catch (error) {
      console.error('[Product image sending failed; falling back to text]', error)
    }
  }
  await socket.sendMessage(jid, { text: reply.text })
}
