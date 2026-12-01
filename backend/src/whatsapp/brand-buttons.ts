import { generateWAMessageFromContent, proto, type WASocket } from '@whiskeysockets/baileys'

/**
 * EXPERIMENTAL: unofficial Baileys native-flow quick replies are not guaranteed
 * to display on every WhatsApp client/version. No user/customer data in IDs.
 * Caller always sends a plain text menu first as an accessible fallback.
 */
export async function sendExperimentalBrandButtons(
  socket: WASocket, jid: string, brands: string[]
): Promise<void> {
  if (!brands.length) return
  const buttons = brands.slice(0,3).map(brand => ({
    name: 'quick_reply',
    buttonParamsJson: JSON.stringify({ display_text: brand, id: `brand:${brand}` })
  }))


const userJid = socket.user?.id

if (!userJid) {
  console.warn(
    '[THi Bot] WhatsApp user is not connected yet.'
  )
  return
}

  const message = generateWAMessageFromContent(jid, {
    viewOnceMessage: {
      message: {
        interactiveMessage: proto.Message.InteractiveMessage.fromObject({
          body: { text: 'Tap a brand to browse products:' },
          nativeFlowMessage: { buttons }
        })
      }
    }
  }, { userJid })
  await socket.relayMessage(jid, message.message!, { messageId: message.key.id! })
}
