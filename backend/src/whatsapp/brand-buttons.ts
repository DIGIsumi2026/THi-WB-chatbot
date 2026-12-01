import {
  generateWAMessageFromContent,
  proto,
  type WASocket
} from '@whiskeysockets/baileys'

/**
 * Clickable brand quick replies (experimental with the QR/Baileys connection).
 * IDs are interpreted by router.ts, e.g. "brand:Samsung".
 * WhatsApp supports up to three quick-reply buttons per message.
 * The message handler must continue sending its plain-text fallback.
 */
export async function sendExperimentalBrandButtons(
  socket: WASocket,
  jid: string,
  brands: string[]
): Promise<void> {
  const userJid = socket.user?.id
  if (!userJid) {
    console.warn('[THi Bot] Brand buttons skipped: WhatsApp socket is not connected.')
    return
  }

  const choices = [...new Set(brands.map(b => b.trim()).filter(Boolean))].slice(0, 25)
  if (!choices.length) return

  // Unofficial Baileys native-flow messages may need these extra binary nodes.
  // This is an experimental best-effort format, not an officially supported API.
  const additionalNodes = [
    {
      tag: 'biz',
      attrs: { actual_actors: '2', host_storage: '2' },
      content: [
        {
          tag: 'interactive',
          attrs: { type: 'native_flow', v: '1' },
          content: [
            { tag: 'native_flow', attrs: { name: 'mixed', v: '9' } }
          ]
        }
      ]
    }
  ]

  for (let offset = 0; offset < choices.length; offset += 3) {
    const group = choices.slice(offset, offset + 3)
    const buttons = group.map(brand => ({
      name: 'quick_reply',
      buttonParamsJson: JSON.stringify({
        display_text: brand.slice(0, 20),
        id: `brand:${brand}`
      })
    }))

    const message = generateWAMessageFromContent(
      jid,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2
            },
            interactiveMessage: proto.Message.InteractiveMessage.fromObject({
              body: {
                text: choices.length <= 3
                  ? 'Select a brand by tapping a button:'
                  : `Select a brand (${Math.floor(offset / 3) + 1}/${Math.ceil(choices.length / 3)}):`
              },
              nativeFlowMessage: { buttons }
            })
          }
        }
      },
      { userJid }
    )

    if (!message.message || !message.key.id) {
      throw new Error('Baileys did not generate a valid brand-button message.')
    }

    await socket.relayMessage(jid, message.message, {
      messageId: message.key.id,
      additionalNodes
    })
    console.log(`[THi Bot] Sent interactive brand choices: ${group.join(', ')}`)
  }
}
