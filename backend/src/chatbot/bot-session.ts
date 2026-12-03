import { getSupabase } from '../database/supabase.js'

/**
 * THi chatbot activation is independent of the product search context.
 * This prevents a `menu` reset from accidentally turning the chatbot off.
 * Each WhatsApp customer has a separate, persistent session.
 */
const SESSION_MINUTES = 30
const TABLE = 'thi_bot_sessions'

export type BotSessionMode = 'idle' | 'bot_active' | 'human_pending' | 'human_active'

function expiresAt(): string {
  return new Date(Date.now() + SESSION_MINUTES * 60_000).toISOString()
}

/** Only the exact /bot command activates the chatbot. */
export function isBotWakeCommand(text: string): boolean {
  return text.trim().toLocaleLowerCase('en-US') === '/bot'
}

/** Optional customer exit command; an ordinary `Hi` never starts the bot. */
export function isBotStopCommand(text: string): boolean {
  return text.trim().toLocaleLowerCase('en-US') === '/stop'
}

/**
 * Atomic activation: the SQL function refuses to replace a human-controlled
 * conversation. If Supabase is unavailable, fail closed (do not auto-reply).
 */
export async function startBotSession(jid: string): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('thi_start_bot_session', {
    p_jid: jid
  })
  if (error) throw new Error(`Cannot activate chatbot session: ${error.message}`)
  return data === true
}

/**
 * Advances the idle timeout ONLY for an already active, unexpired session.
 * If a salesperson has taken control, the update affects zero rows.
 */
export async function touchBotSession(jid: string): Promise<boolean> {
  const now = new Date().toISOString()
  const { data, error } = await getSupabase().from(TABLE)
    .update({ expires_at: expiresAt(), updated_at: now })
    .eq('jid', jid)
    .eq('mode', 'bot_active')
    .gt('expires_at', now)
    .select('jid')
    .maybeSingle()
  if (error) throw new Error(`Cannot refresh chatbot session: ${error.message}`)
  return data !== null
}

/** Check again immediately before sending; avoids replying after a takeover. */
export async function isBotSessionActive(jid: string): Promise<boolean> {
  const { data, error } = await getSupabase().from(TABLE)
    .select('mode,expires_at')
    .eq('jid', jid)
    .maybeSingle()
  if (error) throw new Error(`Cannot read chatbot session: ${error.message}`)
  return data?.mode === 'bot_active' && !!data.expires_at &&
    new Date(data.expires_at).getTime() > Date.now()
}

/** End a chatbot session, but never release someone else's human lock. */
export async function stopBotSession(jid: string): Promise<boolean> {
  const { data, error } = await getSupabase().from(TABLE)
    .update({ mode: 'idle', expires_at: null, updated_at: new Date().toISOString() })
    .eq('jid', jid)
    .eq('mode', 'bot_active')
    .select('jid')
    .maybeSingle()
  if (error) throw new Error(`Cannot stop chatbot session: ${error.message}`)
  return data !== null
}
