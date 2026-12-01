import {getSupabase} from "../database/supabase.js";

/* catalog IDs */
export interface ConversationContext {
  term?: string
  nextOffset?: number
  lastPageIds: string[]
  selectedProductId?: string
}

export interface ConversationStore {
  load(jid: string): Promise<ConversationContext | null>
  save(jid: string, state: ConversationContext): Promise<void>
  clear(jid: string): Promise<void>
}

// UI context- expires 24 hours of inactivity 
export const CONTEXT_TTL_MS = 24 * 60 * 60 * 1000

function copyContext(value: ConversationContext): ConversationContext {
  return { ...value, lastPageIds: [...value.lastPageIds] }
}


// local fallback store (test only)
export function createMemoryConversationStore(ttlMs = CONTEXT_TTL_MS): ConversationStore {
  const rows = new Map<string, { value: ConversationContext; expiresAt: number }>()
  return {
    async load(jid) {
      const row = rows.get(jid)
      if (!row) return null
      if (Date.now() >= row.expiresAt) { rows.delete(jid); return null }
      return copyContext(row.value)
    },
    async save(jid, value) {
      rows.set(jid, { value: copyContext(value), expiresAt: Date.now() + ttlMs })
    },
    async clear(jid) { rows.delete(jid) }
  }
}

interface ConversationRow {
  search_term: string | null
  next_offset: number | null
  last_page_ids: string[] | null
  selected_product_id: string | null
  expires_at: string
}
 //production store used by whatsapp bot (backend)
 export const supabaseConversationStore: ConversationStore = {
  async load(jid) {
    const { data, error } = await getSupabase()
      .from('bot_conversation_context')
      .select('search_term,next_offset,last_page_ids,selected_product_id,expires_at')
      .eq('jid', jid)
      .maybeSingle()

    if (error) throw new Error(`Cannot load WhatsApp conversation context: ${error.message}`)
    if (!data) return null
    const row = data as ConversationRow
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await this.clear(jid)
      return null
    }
    return {
      term: row.search_term ?? undefined,
      nextOffset: row.next_offset ?? undefined,
      lastPageIds: row.last_page_ids ?? [],
      selectedProductId: row.selected_product_id ?? undefined
    }
  },
  async save(jid, state) {
    const { error } = await getSupabase()
      .from('bot_conversation_context')
      .upsert({
        jid,
        search_term: state.term ?? null,
        next_offset: state.nextOffset ?? null,
        last_page_ids: state.lastPageIds,
        selected_product_id: state.selectedProductId ?? null,
        updated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + CONTEXT_TTL_MS).toISOString()
      }, { onConflict: 'jid' })

    if (error) throw new Error(`Cannot save WhatsApp conversation context: ${error.message}`)
  },
  async clear(jid) {
    const { error } = await getSupabase()
      .from('bot_conversation_context')
      .delete()
      .eq('jid', jid)
    if (error) throw new Error(`Cannot clear WhatsApp conversation context: ${error.message}`)
  }
}
