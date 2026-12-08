import type { WASocket, WAMessage } from '@whiskeysockets/baileys'
import { config } from '../config/env.js'
import { replyFor } from '../chatbot/router.js'
import {
  isBotWakeCommand,
  isBotStopCommand,
  startBotSession,
  stopBotSession,
  touchBotSession,
  isBotSessionActive
} from '../chatbot/bot-session.js'
import {
  handleRawBrandPollVote,
  registerBrandPollVoteHandler,
  sendBrandPoll,
  sendProductPoll
} from './brand-polls.js'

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
  if (!config.allowedContacts.length) return false
  const value = jid.toLowerCase()
  const localPart = value.split('@')[0].replace(/\D/g, '')
  return config.allowedContacts.some(item => {
    const allowed = item.replace(/\D/g, '')
    return value === item || (allowed.length >= 8 && localPart === allowed)
  })
}

async function sendBotReply(
  socket: WASocket,
  jid: string,
  reply: Awaited<ReturnType<typeof replyFor>>
): Promise<void> {
  if (reply.brandChoices?.length) {
    const mode = (process.env.BRAND_BUTTON_MODE ?? 'off').trim().toLowerCase()
    const intro = mode === 'poll'
      ? reply.text.replace(
          'Tap a brand button, type the brand name, or reply with the number.',
          'Tap the brand name in the poll below. You do not need to press View votes. Or reply with the brand name/number.'
        )
      : reply.text.replace(
          'Tap a brand button, type the brand name, or reply with the number.',
          'Reply with the brand name or number.'
        )
    await socket.sendMessage(jid, { text: intro })
    if (mode === 'poll') {
      try {
        await sendBrandPoll(socket, jid, reply.brandChoices)
      } catch (error) {
        console.error('[THi Bot] Brand poll failed; text selection still works:', error)
      }
    }
    return
  }

  // Brand selected: show ONLY a short instruction and a tappable product poll.
  // Do not send a list of descriptions or multiple product photos here.
  if (reply.productChoices?.length) {
    const mode = (process.env.BRAND_BUTTON_MODE ?? 'off').trim().toLowerCase()
    if (mode === 'poll') {
      await socket.sendMessage(jid, { text: reply.text })
      try {
        await sendProductPoll(socket, jid, reply.productChoices, !!reply.productHasMore)
        return
      } catch (error) {
        console.warn('[THi Bot] Product poll failed. Falling back to names only:', error)
      }
    }
    const choices = reply.productChoices.map((p, i) => `${i + 1}. ${p.label}`).join('\n')
    await socket.sendMessage(jid, {
      text: `🛍️ *Choose a product:*\n\n${choices}\n\n` +
        'Reply with a number to view ONLY that product’s photo and details.' +
        (reply.productHasMore ? '\nType *more* for more products.' : '')
    })
    return
  }

  if (reply.productImages?.length) {
    await socket.sendMessage(jid, { text: reply.text })
    if (process.env.SEND_PRODUCT_PREVIEW_IMAGES !== 'false') {
      for (const product of reply.productImages.slice(0, 5)) {
        try {
          await socket.sendMessage(jid, {
            image: { url: product.imageUrl }, caption: product.caption
          })
        } catch (error) {
          console.warn('[THi Bot] Product preview image failed:', error)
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
      console.warn('[THi Bot] Product image failed; sending text instead:', error)
    }
  }
  await socket.sendMessage(jid, { text: reply.text })
}

export async function handleIncomingMessage(socket: WASocket, message: WAMessage): Promise<void> {
  const jid = message.key.remoteJid
  if (!jid || message.key.fromMe) return
  if (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return
  if (!message.message || !isAllowed(jid)) return

  const onChoice = async (chatJid: string, choice: string): Promise<void> => {
    if (!isAllowed(chatJid)) return
    // Poll votes are only accepted while this customer's /bot session is active.
    if (!await touchBotSession(chatJid)) return
    const action = choice === 'menu' || choice === 'more' || choice.startsWith('product:')
      ? choice : `brand:${choice}`
    const answer = await replyFor(chatJid, action)
    if (await isBotSessionActive(chatJid)) {
      await sendBotReply(socket, chatJid, answer)
    }
  }

  // Register for decrypted votes, and also handle the raw encrypted vote
  // that some Baileys 7 RC releases deliver in messages.upsert instead.
  registerBrandPollVoteHandler(socket, onChoice)
  const wasPollVote = await handleRawBrandPollVote(socket, message, onChoice)
  if (wasPollVote) return

  const text = textFromMessage(message)
  if (!text?.trim()) return
  const messageId = `${jid}:${message.key.id ?? ''}`
  if (processedMessageIds.has(messageId)) return
  processedMessageIds.add(messageId)
  if (processedMessageIds.size > 2000) processedMessageIds.clear()

  try {
    // /bot explicitly switches THIS customer from human to bot mode.
    // Sales may continue helping other customers independently.
    if (isBotWakeCommand(text)) {
      if (!await startBotSession(jid)) return
      const welcome = await replyFor(jid, 'menu')
      if (await isBotSessionActive(jid)) {
        await sendBotReply(socket, jid, welcome)
      }
      return
    }

    if (isBotStopCommand(text)) {
      const stopped = await stopBotSession(jid)
      if (stopped) {
        await socket.sendMessage(jid, {
          text: '✅ THi chatbot stopped. Your conversation is now waiting for our sales team. Type */bot* whenever you want to browse products again.'
        })
      }
      return
    }

    // "Hi", product questions and other messages remain completely silent
    // unless the customer previously activated /bot for this conversation.
    if (!await touchBotSession(jid)) return
    const reply = await replyFor(jid, text)
    if (await isBotSessionActive(jid)) {
      await sendBotReply(socket, jid, reply)
    }
  } catch (error) {
    // Fail closed: avoid sending unwanted automation while Supabase is down.
    console.error('[THi Bot] Activation / message handling failed:', error)
  }
}
