import { getSupabase } from '../database/supabase.js'

export interface ConversationContext {
  term?: string
  nextOffset?: number
  lastPageIds: string[]
  selectedProductId?: string
  pendingBrandTerm?: string
  brandOptions?: string[]
  selectedBrand?: string
}
export interface ConversationStore {
  load(jid: string): Promise<ConversationContext | null>
  save(jid: string, state: ConversationContext): Promise<void>
  clear(jid: string): Promise<void>
}
export const CONTEXT_TTL_MS = 24 * 60 * 60 * 1000
function copyContext(v: ConversationContext): ConversationContext {
  return {...v, lastPageIds: [...v.lastPageIds],brandOptions:[...(v.brandOptions??[])]}
}
export function createMemoryConversationStore(ttlMs = CONTEXT_TTL_MS): ConversationStore {
  const rows = new Map<string,{value:ConversationContext;expiresAt:number}>()
  return {
    async load(jid) {const r=rows.get(jid);if(!r)return null;if(Date.now()>=r.expiresAt){rows.delete(jid);return null}return copyContext(r.value)},
    async save(jid,value){rows.set(jid,{value:copyContext(value),expiresAt:Date.now()+ttlMs})},
    async clear(jid){rows.delete(jid)}
  }
}
interface ConversationRow {
  search_term:string|null;next_offset:number|null;last_page_ids:string[]|null
  selected_product_id:string|null;pending_brand_term:string|null
  brand_options:string[]|null;selected_brand:string|null;expires_at:string
}
export const supabaseConversationStore:ConversationStore={
  async load(jid){
    const {data,error}=await getSupabase().from('bot_conversation_context')
      .select('search_term,next_offset,last_page_ids,selected_product_id,pending_brand_term,brand_options,selected_brand,expires_at')
      .eq('jid',jid).maybeSingle()
    if(error)throw new Error(`Cannot load conversation: ${error.message}`)
    if(!data)return null
    const r=data as ConversationRow
    if(new Date(r.expires_at).getTime()<=Date.now()){await this.clear(jid);return null}
    return {term:r.search_term??undefined,nextOffset:r.next_offset??undefined,
      lastPageIds:r.last_page_ids??[],selectedProductId:r.selected_product_id??undefined,
      pendingBrandTerm:r.pending_brand_term??undefined,brandOptions:r.brand_options??[],
      selectedBrand:r.selected_brand??undefined}
  },
  async save(jid,state){
    const {error}=await getSupabase().from('bot_conversation_context').upsert({
      jid,search_term:state.term??null,next_offset:state.nextOffset??null,
      last_page_ids:state.lastPageIds,selected_product_id:state.selectedProductId??null,
      pending_brand_term:state.pendingBrandTerm??null,brand_options:state.brandOptions??[],
      selected_brand:state.selectedBrand??null,updated_at:new Date().toISOString(),
      expires_at:new Date(Date.now()+CONTEXT_TTL_MS).toISOString()
    },{onConflict:'jid'})
    if(error)throw new Error(`Cannot save conversation: ${error.message}`)
  },
  async clear(jid){
    const {error}=await getSupabase().from('bot_conversation_context').delete().eq('jid',jid)
    if(error)throw new Error(`Cannot clear conversation: ${error.message}`)
  }
}