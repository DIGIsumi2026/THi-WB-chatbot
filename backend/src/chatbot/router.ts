import {MAIN_MENU, SHOWROOM_INFO } from './menu.js'
import {detectGeneralIntent, refersToCurrentProduct, requestedPosition } from './intent.js'
import {normalizeMessage, parseProductQuery, type QueryIntent } from './query-parser.js'
import {priceLabel, searchProducts, stockLabel, type CatalogProduct } from '../products/product-service.js'

export interface BotReply { text: string; imageUrl?: string }
type ProductSearch = (term: string, offset?: number, limit?: number) => Promise<CatalogProduct[]>
interface SearchState {
  term?: string
  nextOffset?: number
  lastPage: CatalogProduct[]
  selected?: CatalogProduct
  touchedAt: number
}

const PAGE_SIZE = 5
const STATE_TTL_MS = 24 * 60 * 60 * 1000
const plain = (text: string): BotReply => ({ text })

function productTitle(p: CatalogProduct): string {
  return p.model && !p.name.toLowerCase().includes(p.model.toLowerCase())
    ? `${p.name} (${p.model})` : p.name
}

function excerpt(value: string, max = 100): string {
  if (!value) return 'Specifications available from our sales team.'
  if (value.length <= max) return value
  return value.slice(0,max).replace(/\s+\S*$/,'')+'…'
}

function productDetails(p: CatalogProduct, intent: QueryIntent = 'browse'): BotReply {
  const header = intent === 'price' ? '💰 *Product Price Inquiry*' :
    intent === 'stock' ? '📦 *Product Availability*' :
    intent === 'purchase' ? '🛒 *Purchase Inquiry*' : '📦 *Product Details*'
  const note = intent === 'purchase'
    ? '\nOur staff must confirm availability and the quotation before an order is accepted. We are not recording purchase requests in this version.'
    : '\nYou can ask a follow-up like *How much is that?* or *Can I buy it?*'
  return {
    text: `${header}\n\n*${productTitle(p)}*\n🏷️ ${p.brand}\n📝 ${p.specifications || 'Please ask our sales team for specifications.'}\n\n`+
      `💰 Price: ${priceLabel(p)}\n📦 Availability: ${stockLabel(p)}\n`+
      note + '\n\n🏬 *Showroom collection only.*\nType *menu* to return home.',
    imageUrl: p.image_url ?? undefined
  }
}

function productList(products: CatalogProduct[], term: string, hasMore: boolean): BotReply {
  const lines = products.map((p, i) =>
    `${i+1}. *${productTitle(p)}*\n   ${excerpt(p.specifications)}\n   💰 ${priceLabel(p)}`
  ).join('\n\n')
  return plain(`🔎 *Here are products matching "${term}":*\n\n${lines}\n\n`+
    `Type a model name, *the first one*, or a product number (1–${products.length}) to see details.`+
    (hasMore ? '\nSay *more* for additional products.' : '')+
    '\nAsk naturally, e.g. "How much is D220?"')
}

function selectionPrompt(page: CatalogProduct[]): BotReply {
  if (page.length) {
    return plain('Which product do you mean? Reply with its model or say *the first one* / *the second one*.')
  }
  return plain('Which product are you interested in? For example, *W-KING D220*, *gaming mouse* or *43 inch TV*.')
}

/** Instance-scoped routing makes intent matching testable without a live database. */
export function createBotRouter(search: ProductSearch) {
  const stateByJid = new Map<string, SearchState>()
  function getState(jid: string): SearchState {
    const old = stateByJid.get(jid)
    if (old && Date.now()-old.touchedAt < STATE_TTL_MS) {
      old.touchedAt = Date.now()
      return old
    }
    const fresh: SearchState = { lastPage:[], touchedAt: Date.now() }
    stateByJid.set(jid, fresh)
    return fresh
  }

  async function find(jid: string, term: string, offset = 0, intent: QueryIntent = 'browse'): Promise<BotReply> {
    try {
      const found = await search(term, offset, PAGE_SIZE+1)
      const page = found.slice(0,PAGE_SIZE)
      const state = getState(jid)
      if (!page.length) {
        if (offset) return plain('There are no more matches. Try a new product search.')
        state.term = undefined
        state.nextOffset = undefined
        state.lastPage = []
        state.selected = undefined
        return plain(`Sorry, I couldn't find products matching *${term}* in our catalog.\n`+
          'Try another product name or ask for the sales team.')
      }
      const hasMore = found.length > PAGE_SIZE
      state.term = term
      state.nextOffset = hasMore ? offset+PAGE_SIZE : undefined
      state.lastPage = page
      state.selected = page.length === 1 && !hasMore ? page[0] : undefined
      if (page.length === 1 && !hasMore) return productDetails(page[0],intent)
      return productList(page,term,hasMore)
    } catch(err) {
      console.error('[THi catalog search failed]',err)
      return plain('Our product catalog is temporarily unavailable. Please contact +94 70 709 0909.')
    }
  }

  async function replyFor(jid: string, inputText: string): Promise<BotReply> {
    const input = inputText.trim()
    if (!input || input.length > 400) return plain('Please send a short product name or question.')
    const lower = normalizeMessage(input)
    const state = getState(jid)
    const general = detectGeneralIntent(input)

    if (general === 'menu') {
      stateByJid.delete(jid)
      return plain(MAIN_MENU)
    }
    if (general === 'more') {
      if (!state.term || state.nextOffset === undefined) return plain('No more products to show. Try another product name.')
      return find(jid,state.term,state.nextOffset)
    }
    if (general === 'delivery') return plain('🏬 We currently offer *showroom collection only*. Delivery is not available.\n\n'+SHOWROOM_INFO)
    if (general === 'location') return plain(SHOWROOM_INFO)
    if (general === 'hours') return plain('🕒 Please contact our showroom team to confirm today’s opening hours.\n📞 +94 70 709 0909')
    if (general === 'support') return plain('🛠️ Need warranty or technical support?\nContact +94 70 709 0909 or info@thi.lk.\nA support ticket system will be added with the admin portal.')
    if (general === 'agent') return plain('👨‍💼 Our sales team can help with prices, product selection and purchase inquiries.\n📞 +94 70 709 0909\n📧 info@thi.lk\n\nLive staff takeover is not active yet.')
    if (general === 'order_status') return plain('📦 Order tracking will be enabled when the staff-approved sales dashboard is ready.\nFor now, contact +94 70 709 0909.')

    const { query, intent } = parseProductQuery(input)
    const position = requestedPosition(input)
    if (position !== null && state.lastPage.length) {
      const product = state.lastPage[position]
      if (!product) return plain(`Please choose a product between 1 and ${state.lastPage.length}, or type its model.`)
      state.selected = product
      return productDetails(product,intent)
    }

    // A phrase like "How much is that?" or "Can I buy this?" refers to the
    // latest explicitly selected product, not an ambiguous multi-item listing.
    if (!query || (refersToCurrentProduct(lower) && /^(?:it|this|that|the\s+product|same\s+one)$/.test(query))) {
      if (state.selected && (intent !== 'browse' || refersToCurrentProduct(lower) || general === 'purchase'))
        return productDetails(state.selected,intent === 'browse' && general === 'purchase' ? 'purchase' : intent)
      if (intent !== 'browse' || general === 'purchase' || refersToCurrentProduct(lower)) return selectionPrompt(state.lastPage)
      return plain('Tell us what product you need, such as *Bluetooth speaker* or *43 inch TV*.')
    }

    // If the last product is selected and user says only "buy" / "purchase", use it.
    if (general === 'purchase') {
      if (state.selected) return productDetails(state.selected,'purchase')
      return selectionPrompt(state.lastPage)
    }

    return find(jid,query,0,intent)
  }

  return { replyFor }
}

// Existing WhatsApp message-handler can keep importing replyFor unchanged.
export const { replyFor } = createBotRouter(searchProducts)
