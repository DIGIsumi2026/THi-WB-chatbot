import { MAIN_MENU, SHOWROOM_INFO } from './menu.js'
import { detectGeneralIntent, refersToCurrentProduct, requestedPosition } from './intent.js'
import { detectCategory } from './category-macher.js'
import { normalizeMessage, parseProductQuery, type QueryIntent } from './query-parser.js'
import { getProductById, priceLabel, searchProducts, searchBrands, searchProductsByBrand, searchCategoryProducts, stockLabel, type CatalogProduct, type BrandMatch } from '../products/product-service.js'
import { createMemoryConversationStore, supabaseConversationStore, type ConversationContext, type ConversationStore } from './conversation-store.js'

export interface BotReply {
  text: string; imageUrl?: string; brandChoices?: string[]
  productImages?: { imageUrl: string; caption: string }[]
  productChoices?: { id: string; label: string }[]
  productHasMore?: boolean
}
type ProductSearch = (term: string, offset?: number, limit?: number) => Promise<CatalogProduct[]>
type ProductLookup = (id: string) => Promise<CatalogProduct | null>
type BrandSearch = (term: string) => Promise<BrandMatch[]>
type BrandProductSearch = (term: string, brand: string, offset?: number, limit?: number) => Promise<CatalogProduct[]>
type CategorySearch = (term: string) => Promise<CatalogProduct[]>
export interface RouterOptions {
  store?: ConversationStore
  lookupProduct?: ProductLookup
  searchBrands?: BrandSearch
  searchByBrand?: BrandProductSearch
  searchCategory?: CategorySearch
}

const PAGE_SIZE = 5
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
    text: `${header}\n\n*${productTitle(p)}*\n🏷️ Brand: ${p.brand}\n📝 ${excerpt(p.specifications, 480)}\n\n`+
      `💰 Price: ${priceLabel(p)}\n📦 Availability: ${stockLabel(p)}\n`+
      note + '\n\n🏬 *Showroom collection only.*\nType *menu* to return home.',
    imageUrl: p.image_url ?? undefined
  }
}

/**
 * A brand search now offers a PRODUCT POLL, not a wall of specifications.
 * Only the customer's final product selection receives an image and details.
 */
function productList(products: CatalogProduct[], term: string, hasMore: boolean): BotReply {
  return {
    text: `✅ *${term}*\n\n` +
      '🛍️ *Choose a product* in the poll below.\n' +
      'Tap a model and vote to receive its *photo, specifications and price status*.\n\n' +
      'If the poll is unavailable, reply with a product number (1–' + products.length + ').',
    productChoices: products.map(p => ({ id: p.id, label: productTitle(p) })),
    productHasMore: hasMore
  }
}

function selectionPrompt(pageLength: number): BotReply {
  if (pageLength) {
    return plain('Which product do you mean? Reply with its model or say *the first one* / *the second one*.')
  }
  return plain('Which product are you interested in? For example, *W-KING D220*, *gaming mouse* or *43 inch TV*.')
}

/**
 * Search the catalog and persist the IDs shown, preserving ordering for "first one".
 * The exported production router uses Supabase; test-created routers default to memory.
 */
export function createBotRouter(search: ProductSearch, options: RouterOptions = {}) {
  const store = options.store ?? createMemoryConversationStore()
  const knownProducts = new Map<string, CatalogProduct>()
  const searchBrandOptions = options.searchBrands ?? searchBrands
  const searchByBrand = options.searchByBrand ?? searchProductsByBrand
  const searchCategory = options.searchCategory ?? (search === searchProducts
    ? searchCategoryProducts
    : async (term: string) => search(term, 0, 500))
  const lookupProduct: ProductLookup = options.lookupProduct ??
    (async id => knownProducts.get(id) ?? null)

  async function find(jid: string, state: ConversationContext, term: string,
    offset = 0, intent: QueryIntent = 'browse', brand?: string): Promise<BotReply> {
    const isCategory = detectCategory(term) !== null
    const results = isCategory
      ? (await searchCategory(term))
          .filter(p => !brand || p.brand.toLowerCase() === brand.toLowerCase())
          .slice(offset, offset + PAGE_SIZE + 1)
      : brand
        ? await searchByBrand(term, brand, offset, PAGE_SIZE + 1)
        : await search(term, offset, PAGE_SIZE + 1)
    const page = results.slice(0, PAGE_SIZE)
    if (!page.length) {
      if (offset > 0) return plain('There are no more matches. Try a new product search.')
      state.term = undefined
      state.nextOffset = undefined
      state.lastPageIds = []
      state.selectedProductId = undefined
      state.selectedBrand = undefined
      await store.save(jid, state)
      return plain(`Sorry, I couldn't find products matching *${term}* in our catalog.\n` +
        'Try another product name or ask for the sales team.')
    }

    for (const item of page) knownProducts.set(item.id, item)
    const hasMore = results.length > PAGE_SIZE
    state.term = term
    state.pendingBrandTerm = undefined
    state.brandOptions = []
    state.selectedBrand = brand
    state.nextOffset = hasMore ? offset + PAGE_SIZE : undefined
    state.lastPageIds = page.map(p => p.id)
    state.selectedProductId = !brand && page.length === 1 && !hasMore ? page[0].id : undefined
    await store.save(jid, state) // Persist BEFORE returning the message to WhatsApp.

    if (!brand && page.length === 1 && !hasMore) return productDetails(page[0], intent)
    return productList(page, brand ? `${brand} — ${term}` : term, hasMore)
  }

  async function replyFor(jid: string, inputText: string): Promise<BotReply> {
    const input = inputText.trim()
    if (!input || input.length > 400) return plain('Please send a short product name or question.')
    const lower = normalizeMessage(input)
    const general = detectGeneralIntent(input)

    try {
      if (general === 'menu') {
        await store.clear(jid)
        return plain(MAIN_MENU)
      }

      const state = await store.load(jid) ?? { lastPageIds: [] }

      // Product poll votes carry an exact UUID. Accept ONLY IDs on the latest
      // product page saved for this chat, preventing stale/spoofed selections.
      if (lower.startsWith('product:')) {
        const id = input.slice('product:'.length).trim()
        if (!state.lastPageIds.includes(id)) {
          return plain('That product choice is no longer active. Please choose from the latest product poll.')
        }
        const product = await lookupProduct(id)
        if (!product) return plain('This product is no longer available in the catalog. Please search again.')
        state.selectedProductId = id
        await store.save(jid, state)
        return productDetails(product)
      }

      if (general === 'more') {
        if (!state.term || state.nextOffset === undefined)
          return plain('No more products to show. Try another product name.')
        return await find(jid, state, state.term, state.nextOffset, 'browse', state.selectedBrand)
      }
      if (general === 'delivery') return plain('🏬 We currently offer *showroom collection only*. Delivery is not available.\n\n' + SHOWROOM_INFO)
      if (general === 'location') return plain(SHOWROOM_INFO)
      if (general === 'hours') return plain('🕒 Please contact our showroom team to confirm today’s opening hours.\n📞 +94 70 709 0909')
      if (general === 'support') return plain('🛠️ Need warranty or technical support?\nContact +94 70 709 0909 or info@thi.lk.\nA support ticket system will be added with the admin portal.')
      if (general === 'agent') return plain('👨‍💼 Our sales team can help with prices, product selection and purchase inquiries.\n📞 +94 70 709 0909\n📧 info@thi.lk\n\nLive staff takeover is not active yet.')
      if (general === 'order_status') return plain('📦 Order tracking will be enabled when the staff-approved sales dashboard is ready.\nFor now, contact +94 70 709 0909.')

      // Brand buttons send `brand:Samsung` (or customers can type "Samsung").
      // Resolve brand BEFORE treating the text as a new product search.
      if (state.pendingBrandTerm && (state.brandOptions?.length ?? 0) > 0) {
        const selected = lower.startsWith('brand:') ? lower.slice(6).trim() : lower
        const selectedIndex = /^\d+$/.test(selected) ? Number(selected) - 1 : -1
        const matchingBrand = state.brandOptions!.find(b => normalizeMessage(b) === selected) ??
          (selectedIndex >= 0 ? state.brandOptions![selectedIndex] : undefined)
        if (matchingBrand) {
          const term = state.pendingBrandTerm
          return await find(jid, state, term, 0, 'browse', matchingBrand)
        }
        if (lower.startsWith('brand:')) {
          return plain('That brand is not in the available choices. Please select one of the displayed brands.')
        }
        // A new question starts a new search; stale brand state must not trap the user.
        state.pendingBrandTerm = undefined
        state.brandOptions = []
        await store.save(jid, state)
      }

      const { query, intent } = parseProductQuery(input)
      const position = requestedPosition(input)
      if (position !== null && state.lastPageIds.length) {
        const id = state.lastPageIds[position]
        if (!id) return plain(`Please choose a product between 1 and ${state.lastPageIds.length}, or type its model.`)
        const product = await lookupProduct(id)
        if (!product) return plain('That product is no longer listed. Please search for another product.')
        state.selectedProductId = id
        await store.save(jid, state)
        return productDetails(product, intent)
      }

      if (!query || (refersToCurrentProduct(lower) && /^(?:it|this|that|the\s+product|same\s+one)$/.test(query))) {
        if (state.selectedProductId && (intent !== 'browse' || refersToCurrentProduct(lower) || general === 'purchase')) {
          const product = await lookupProduct(state.selectedProductId)
          if (!product) {
            state.selectedProductId = undefined
            await store.save(jid, state)
            return plain('That product is no longer listed. Please search for another product.')
          }
          // Re-read from products: current staff-approved price/stock, not old snapshots.
          await store.save(jid, state)
          return productDetails(product, intent === 'browse' && general === 'purchase' ? 'purchase' : intent)
        }
        if (intent !== 'browse' || general === 'purchase' || refersToCurrentProduct(lower))
          return selectionPrompt(state.lastPageIds.length)
        return plain('Tell us what product you need, such as *Bluetooth speaker* or *43 inch TV*.')
      }

      if (general === 'purchase') {
        if (state.selectedProductId) {
          const product = await lookupProduct(state.selectedProductId)
          if (!product) return plain('That product is no longer listed. Please search for another product.')
          await store.save(jid, state)
          return productDetails(product, 'purchase')
        }
        return selectionPrompt(state.lastPageIds.length)
      }

      // Exact models bypass the brand menu; category browsing NEVER does.
      // In particular, the old `names.length > 1` condition was the bug:
      // it immediately listed items for all single-brand categories.
      const looksLikeModel = /\b(?:[a-z]{1,6}[- ]?\d{2,}[\w-]*|\d{4,}[a-z-]*|[a-z]+\d{2,}[\w-]*)\b/i.test(query)
      const category = detectCategory(query)
      let names: string[] = []
      if (category) {
        // Category lookup uses actual active products, not the older brand RPC.
        const categoryProducts = await searchCategory(query)
        names = [...new Set(categoryProducts.map(p => p.brand).filter(Boolean))]
      } else if (!looksLikeModel && intent === 'browse') {
        names = [...new Set((await searchBrandOptions(query)).map(b => b.brand).filter(Boolean))]
      }

      if (names.length > 0) {
        names.sort((a,b) => a.localeCompare(b))
        names = names.slice(0,25)
        state.pendingBrandTerm = query
        state.brandOptions = names
        state.selectedBrand = undefined
        state.selectedProductId = undefined
        state.lastPageIds = []
        state.nextOffset = undefined
        state.term = undefined
        await store.save(jid, state)
        const label = category?.title ?? query
        return {
          text: `🏷️ *Select a brand — ${label}*\n\n` +
            names.map((b,i) => `${i+1}. *${b}*`).join('\n') +
            '\n\nTap a brand button, type the brand name, or reply with the number.',
          brandChoices: names // All brands listed; sender picks up to 3 quick-reply buttons.
        }
      }
      if (category) {
        return plain(`Sorry, there are currently no active products in *${category.title}*. ` +
          'Please try another category or contact our sales team.')
      }
      return await find(jid, state, query, 0, intent)
    } catch (error) {
      console.error('[THi conversation context / catalog error]', error)
      return plain('Sorry, we cannot access your product conversation right now. Please try again shortly, or contact +94 70 709 0909.')
    }
  }

  return { replyFor }
}

// Live bot: Supabase-backed state and fresh product lookup.
export const { replyFor } = createBotRouter(searchProducts, {
  store: supabaseConversationStore,
  lookupProduct: getProductById,
  searchBrands,
  searchByBrand: searchProductsByBrand,
  searchCategory: searchCategoryProducts
})
