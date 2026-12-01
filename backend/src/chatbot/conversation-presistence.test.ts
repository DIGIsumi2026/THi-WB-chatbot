import test from 'node:test'
import assert from 'node:assert/strict'
import { createBotRouter } from './router.js'
import { createMemoryConversationStore } from './conversation-store.js'
import type { CatalogProduct } from '../products/product-service.js'

const products: CatalogProduct[] = [
  { id:'p1',catalog_item_no:11,name:'W-KING D220',brand:'W-KING',category:'Speakers',model:'D220',product_code:'10003120',specifications:'40W speaker',image_url:null,price_lkr:null,price_verified_at:null,availability_status:'unverified',source_page:11 },
  { id:'p2',catalog_item_no:12,name:'W-KING D320',brand:'W-KING',category:'Speakers',model:'D320',product_code:'10003121',specifications:'40W omnidirectional speaker',image_url:null,price_lkr:null,price_verified_at:null,availability_status:'unverified',source_page:11 }
]

const search = async (query: string, offset = 0, limit = 6) => {
  const words = query.toLowerCase().split(' ').filter(Boolean)
  return products.filter(p => words.every(w => [p.name,p.model,p.specifications,'bluetooth speaker'].join(' ').toLowerCase().includes(w))).slice(offset,offset+limit)
}
const lookup = async (id: string) => products.find(p => p.id === id) ?? null

test('last selected product survives new bot instance', async () => {
  const store = createMemoryConversationStore()
  const first = createBotRouter(search, {store, lookupProduct: lookup})
  await first.replyFor('111@lid','BLUETOOTH SPEAKER')
  await first.replyFor('111@lid','the first one')
  const restarted = createBotRouter(search, {store, lookupProduct: lookup})
  assert.match((await restarted.replyFor('111@lid','HOW MUCH IS THAT?')).text,/D220/)
})

test('last page survives restart and still supports ordinal selection', async () => {
  const store = createMemoryConversationStore()
  await createBotRouter(search, {store, lookupProduct: lookup}).replyFor('111@lid','bluetooth speaker')
  const restarted = createBotRouter(search, {store, lookupProduct: lookup})
  assert.match((await restarted.replyFor('111@lid','the second one')).text,/D320/)
})

test('menu clears saved context and contacts remain isolated', async () => {
  const store = createMemoryConversationStore()
  const router = createBotRouter(search, {store, lookupProduct: lookup})
  await router.replyFor('111@lid','D220')
  assert.match((await router.replyFor('222@lid','how much is that?')).text,/Which product/)
  await router.replyFor('111@lid','MENU')
  const restarted = createBotRouter(search,{store, lookupProduct: lookup})
  assert.match((await restarted.replyFor('111@lid','how much is that?')).text,/Which product/)
})

test('price changes are retrieved from products, not persisted price snapshots', async () => {
  const store = createMemoryConversationStore()
  await createBotRouter(search,{store, lookupProduct:lookup}).replyFor('111@lid','D220')
  products[0] = {...products[0],price_lkr:12500,price_verified_at:'2026-11-29T12:00:00Z'}
  try {
    const restarted = createBotRouter(search,{store, lookupProduct:lookup})
    assert.match((await restarted.replyFor('111@lid','how much is that')).text,/12,500/)
  } finally {
    products[0] = {...products[0],price_lkr:null,price_verified_at:null}
  }
})

test('saved state is expired after its configured retention period', async () => {
  const store = createMemoryConversationStore(1)
  const router = createBotRouter(search,{store, lookupProduct:lookup})
  await router.replyFor('111@lid','D220')
  await new Promise(resolve => setTimeout(resolve,10))
  assert.match((await router.replyFor('111@lid','how much is that')).text,/Which product/)
})
