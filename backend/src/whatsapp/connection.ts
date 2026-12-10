import makeWASocket, {DisconnectReason, fetchLatestWaWebVersion, useMultiFileAuthState} from '@whiskeysockets/baileys'

import { Boom } from '@hapi/boom'
import qrcode from 'qrcode-terminal'
import pino from 'pino'
import { config } from '../config/env.js'
import { handleIncomingMessage } from './message-handler.js'
import { getStoredBrandPollMessage } from './brand-polls.js'
import {attachOutboundDashboardLogger} from '../dashboard/outbound-logger.js'
import { attachDashboardReplyBridge } from '../dashboard/reply-bridge.js'

//inbound logger 
import {attachInboundDashboardLogger} from '../dashboard/inbound-logger.js'


const logger = pino({ level: config.logLevel })

let reconnectAttempts = 0

//cache the whatsapp Web version
let cachedVersion:
  Awaited<ReturnType<typeof fetchLatestWaWebVersion>>['version']
  | undefined

async function getWhatsAppVersion() {
  if (cachedVersion) {
    return cachedVersion
  }

  console.log('🔍 Checking WhatsApp Web version...')

  const { version, isLatest, error } =
    await fetchLatestWaWebVersion()

  if (!isLatest) {
    console.error(
      '❌ Failed to fetch the current WhatsApp Web version.',
      error
    )

    throw new Error(
      'WhatsApp Web version lookup failed. ' +
      'Check your internet connection or Baileys version.'
    )
  }

  cachedVersion = version

  console.log(
    '✅ WhatsApp Web version:',
    version.join('.')
  )

  return version
}

export async function connectWhatsApp(): Promise<void> {
  //load the saved WhatsApp session
  const { state, saveCreds } =
    await useMultiFileAuthState(config.sessionDir)

  //fetch the WhatsApp Web version.
  const version = await getWhatsAppVersion()

  //initialize the Baileys connection
  const socket = makeWASocket({
    auth: state,
    version,
    logger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage: getStoredBrandPollMessage
  })

//web soket (inbound logger)
//record customer messages
attachInboundDashboardLogger(socket)
//record outgoing messages
attachOutboundDashboardLogger(socket)
//backend connection file 
attachDashboardReplyBridge(socket)


  let reconnectScheduled = false

  // save authentication credentials and key updates
  socket.ev.on('creds.update', saveCreds)

  // monitor the WhatsApp connection.
  socket.ev.on(
    'connection.update',
    ({ qr, connection, lastDisconnect }) => {
      //display QR code when pairing is needed
      if (qr) {
        console.log(
          '\n📱 Scan this QR code using ' +
          'WhatsApp → Linked Devices → Link a device.\n'
        )

        qrcode.generate(qr, { small: true })
      }

      //whatsApp connection established
      if (connection === 'open') {
        reconnectAttempts = 0
        reconnectScheduled = false

        console.log(
          '✅ THi WhatsApp bot connected successfully!'
        )

        console.log(
          '💬 Chatbot is ready. Try sending: hi'
        )
      }

      // whatsApp connection closed
      if (connection === 'close') {
        if (reconnectScheduled) return

        const status = (
          lastDisconnect?.error as Boom | undefined
        )?.output?.statusCode

        console.warn(
          `⚠️ WhatsApp connection closed. Status: ${status ?? 'unknown'}`
        )

        //stop retrying if the account is logged out
        if (status === DisconnectReason.loggedOut) {
          console.error(
            '❌ WhatsApp session logged out. ' +
            'New QR pairing may be required.'
          )

          console.log(
            'Do not delete your session files without a backup.'
          )

          return
        }

        reconnectAttempts += 1

        //prevent endless retries when WhatsApp rejects
        //the connection with status 405
        if (status === 405 && reconnectAttempts >= 3) {
          console.error(
            '❌ WhatsApp rejected the connection ' +
            'with status 405 multiple times.'
          )

          console.error(
            'Check your installed Baileys version ' +
            'and WhatsApp Web compatibility.'
          )

          return
        }

        reconnectScheduled = true

        //exponential backoff with a maximum of 30 seconds
        const delay = Math.min(
          30_000,
          1_000 * 2 ** Math.min(reconnectAttempts, 5)
        )

        console.warn(
          `🔄 Reconnecting in ${delay / 1000} seconds...`
        )

        setTimeout(() => {
          void connectWhatsApp().catch(error => {
            console.error(
              '❌ WhatsApp reconnection failed:',
              error
            )
          })
        }, delay)
      }
    }
  )

  //preserve incoming message order per conversation
  const pendingByJid = new Map<string, Promise<void>>()

  socket.ev.on('messages.upsert', ({ type, messages }) => {
    if (type !== 'notify') return

    for (const message of messages) {
      
    //confugire whatsapp to log incoming messages to the dashboard

/*
      if (!message.key.fromMe) {
      console.log(
      '📱 WhatsApp Incoming Contact ID:',
       message.key.remoteJid
      )

      console.log(
      '📞 Alternative Phone JID:',
      message.key.remoteJidAlt ?? 'Not available'
    )
  }
*/
      const jid = message.key.remoteJid

      if (!jid) continue

      const previous =
        pendingByJid.get(jid) ?? Promise.resolve()

      const next = previous
        .catch(() => undefined)
        .then(() =>
          handleIncomingMessage(socket, message)
        )

      pendingByJid.set(jid, next)

      void next
        .catch(error => {
          console.error(
            '❌ Incoming message processing failed:',
            error
          )
        })
        .finally(() => {
          if (pendingByJid.get(jid) === next) {
            pendingByJid.delete(jid)
          }
        })
    }
  })
}
