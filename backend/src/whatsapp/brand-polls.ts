import { createHash } from 'node:crypto'
import {
  decryptPollVote,
  getAggregateVotesInPollMessage,
  jidNormalizedUser,
  type WASocket,
  type WAMessage,
  type WAMessageKey
} from '@whiskeysockets/baileys'

/**
 * THi Brand poll: makes a customer vote act like a single-use brand selection.
 * WhatsApp itself controls the UI and the "View votes" label.
 * This handles both decrypted messages.update and raw encrypted
 * pollUpdateMessage events used by some Baileys 7 RC versions.
 * Only call from allowlisted one-to-one chats.
 */
const BACK_TO_MENU = '↩️ Back to menu'
const POLL_TTL_MS = 60 * 60 * 1000
const MAX_OPTIONS = 12
const MAX_POLLS = 300

type StoredPoll = {
  jid: string
  message: WAMessage
  options: string[]
  createdAt: number
  handled: boolean
  actions: Record<string, string>
}

const polls = new Map<string, StoredPoll>()
const registeredSockets = new WeakSet<WASocket>()

// Poll message IDs uniquely identify locally-sent brand polls. Avoid depending
// on the @lid versus @s.whatsapp.net representation in incoming poll keys.
function findPoll(id: string | null | undefined): StoredPoll | undefined {
  if (!id) return undefined
  return polls.get(id)
}

function prunePolls(): void {
  const now = Date.now()
  for (const [id, entry] of polls) {
    if (entry.handled || now - entry.createdAt > POLL_TTL_MS) polls.delete(id)
  }
  while (polls.size > MAX_POLLS) {
    const oldest = polls.keys().next().value
    if (!oldest) break
    polls.delete(oldest)
  }
}

function sameChat(a: string, b: string): boolean {
  return jidNormalizedUser(a) === jidNormalizedUser(b)
}

function uniqueJids(values: Array<string | undefined | null>): string[] {
  return [...new Set(values.filter((value): value is string => !!value)
    .map(jidNormalizedUser))]
}

/** Required by the getMessage option on makeWASocket for poll retry/decryption. */
export async function getStoredBrandPollMessage(key: WAMessageKey) {
  const poll = findPoll(key.id)
  if (!poll || (key.remoteJid && !sameChat(poll.jid, key.remoteJid))) return undefined
  return poll.message.message ?? undefined
}

export async function sendBrandPoll(
  socket: WASocket, jid: string, brands: string[]
): Promise<void> {
  prunePolls()
  const unique = [...new Set(brands.map(b => b.trim()).filter(Boolean))]
  if (!unique.length) return

  const groups: string[][] = []
  for (let i = 0; i < unique.length; i += MAX_OPTIONS) {
    groups.push(unique.slice(i, i + MAX_OPTIONS))
  }

  for (let i = 0; i < groups.length; i++) {
    const options = [...groups[i]!]
    // A one-brand poll needs another choice to be accepted by WhatsApp.
    if (options.length === 1) options.push(BACK_TO_MENU)

    const sent = await socket.sendMessage(jid, {
      poll: {
        name: groups.length === 1 ? '🏷️ Select your brand' : `🏷️ Select brand (${i + 1}/${groups.length})`,
        values: options,
        selectableCount: 1
      }
    })
    if (!sent?.key.id || !sent.message) {
      throw new Error('WhatsApp did not return a poll message ID and content.')
    }
    polls.set(sent.key.id, {
      jid,
      message: sent,
      options,
      createdAt: Date.now(),
      handled: false,
      actions: Object.fromEntries(options.map(option => [option, option === BACK_TO_MENU ? 'menu' : option]))
    })
    console.log(`[THi Bot] Brand poll created for ${options.length} choices.`)
  }
}

/**
 * Product selection poll: ONLY model labels, no specifications or image batch.
 * An option maps to a product UUID, and the router verifies this UUID against
 * the latest page saved in Supabase before revealing the selected details.
 */
export async function sendProductPoll(
  socket: WASocket,
  jid: string,
  products: ReadonlyArray<{ id: string; label: string }>,
  hasMore: boolean
): Promise<void> {
  prunePolls()
  if (!products.length) return
  const entries: Array<[string, string]> = []
  const taken = new Set<string>()
  for (const [index, product] of products.slice(0, 5).entries()) {
    const title = product.label.replace(/\s+/g, ' ').trim().slice(0, 75)
    let label = `${index + 1}. ${title}`
    // Ensure unique poll option labels, even with duplicate names.
    if (taken.has(label)) label = `${index + 1}. ${title.slice(0, 66)} (${index + 1})`
    taken.add(label)
    entries.push([label, `product:${product.id}`])
  }
  if (hasMore) entries.push(['➡️ Show more products', 'more'])
  entries.push([BACK_TO_MENU, 'menu'])

  const options = entries.map(([label]) => label)
  const sent = await socket.sendMessage(jid, {
    poll: {
      name: '🛍️ Choose one product',
      values: options,
      selectableCount: 1
    }
  })
  if (!sent?.key.id || !sent.message) {
    throw new Error('WhatsApp did not return a product poll message ID and content.')
  }
  polls.set(sent.key.id, {
    jid,
    message: sent,
    options,
    createdAt: Date.now(),
    handled: false,
    actions: Object.fromEntries(entries)
  })
  console.log(`[THi Bot] Product poll created with ${products.length} model choices.`)
}

export function choiceFromOptionHashes(
  options: readonly string[], selectedHashes: readonly Uint8Array[]
): string | null {
  // Each selected option is SHA-256(option label) in the encrypted poll vote.
  if (selectedHashes.length !== 1) return null
  const selectedHash = Buffer.from(selectedHashes[0]!).toString('hex')
  return options.find(option =>
    createHash('sha256').update(option, 'utf8').digest('hex') === selectedHash
  ) ?? null
}

async function dispatchChoice(
  poll: StoredPoll,
  choice: string,
  onChoice: (jid: string, choice: string) => Promise<void>
): Promise<void> {
  if (poll.handled || Date.now() - poll.createdAt > POLL_TTL_MS) return
  if (!poll.options.includes(choice)) return
  poll.handled = true // prevent duplicate product responses
  const action = poll.actions[choice]
  if (!action) return
  console.log(`[THi Bot] Poll selection received: ${choice}`)
  try {
    await onChoice(poll.jid, action)
  } catch (error) {
    // Allow a retry via a typed brand name rather than silently claiming success.
    console.error('[THi Bot] Brand selection reply failed:', error)
  }
}

/**
 * Handle a raw poll vote delivered through `messages.upsert`.
 * Baileys 7.0.0-rc14 can omit decrypted `messages.update` pollUpdates.
 * Return true for a recognized poll vote, even if decryption is unavailable.
 */
export async function handleRawBrandPollVote(
  socket: WASocket,
  incoming: WAMessage,
  onChoice: (jid: string, choice: string) => Promise<void>
): Promise<boolean> {
  const pollUpdate = incoming.message?.pollUpdateMessage ??
    incoming.message?.ephemeralMessage?.message?.pollUpdateMessage
  if (!pollUpdate) return false
  if (incoming.key.fromMe) return true

  const pollId = pollUpdate.pollCreationMessageKey?.id
  const poll = findPoll(pollId)
  if (!poll) {
    console.warn('[THi Bot] Received an old/unknown poll vote. Request a fresh brand search.')
    return true
  }
  const incomingJid = incoming.key.remoteJid
  if (!incomingJid || !sameChat(poll.jid, incomingJid)) {
    console.warn('[THi Bot] Ignored poll vote from a different chat.')
    return true
  }
  if (poll.handled) return true
  if (!pollUpdate.vote) return true

  const secret = poll.message.message?.messageContextInfo?.messageSecret
  if (!secret?.length || !pollId) {
    console.warn('[THi Bot] Poll encryption key unavailable. Customer can type brand name.')
    return true
  }

  // For @lid contacts the creator/voter identifiers used for encryption can
  // differ from the message's visible JID. Try the known sender identities.
  const creators = uniqueJids([
    socket.user?.lid, socket.user?.id,
    poll.message.key.participant,
    pollUpdate.pollCreationMessageKey?.participant
  ])
  const voters = uniqueJids([
    incoming.key.participant,
    incoming.key.remoteJid
  ])

  for (const creator of creators) {
    for (const voter of voters) {
      try {
        const vote = decryptPollVote(pollUpdate.vote, {
          pollCreatorJid: creator,
          pollMsgId: pollId,
          pollEncKey: secret,
          voterJid: voter
        })
        const selected = vote.selectedOptions ?? []
        const choice = choiceFromOptionHashes(poll.options, selected)
        if (choice) await dispatchChoice(poll, choice, onChoice)
        else console.warn('[THi Bot] Poll vote did not select exactly one known brand.')
        return true
      } catch {
        // Try the next valid LID/phone identity combination.
      }
    }
  }

  console.warn('[THi Bot] Could not decrypt poll vote. The customer can still type the brand or number. Check Baileys LID mapping if this continues.')
  return true
}

/** Also support Baileys versions that emit already decrypted poll updates. */
export function registerBrandPollVoteHandler(
  socket: WASocket,
  onChoice: (jid: string, choice: string) => Promise<void>
): void {
  if (registeredSockets.has(socket)) return
  registeredSockets.add(socket)

  socket.ev.on('messages.update', updates => {
    for (const { key, update } of updates) {
      if (!update.pollUpdates?.length) continue
      const poll = findPoll(key.id)
      if (!poll || poll.handled || !poll.message.message) continue
      try {
        const votes = getAggregateVotesInPollMessage({
          message: poll.message.message,
          pollUpdates: update.pollUpdates
        }, socket.user?.id)
        const selected = votes.filter(row => row.voters.length > 0 && poll.options.includes(row.name))
        if (selected.length !== 1) continue
        void dispatchChoice(poll, selected[0]!.name, onChoice)
      } catch (error) {
        console.warn('[THi Bot] Could not aggregate poll vote:', error)
      }
    }
  })
}
