import test from 'node:test';
import assert from 'assert';
import { createBotRouter, replyFor } from './router.js';
import type {CatalogProduct} from '../products/product-service.js';

const products: CatalogProduct[] = [
    { id:'p1',catalog_item_no:11,name:'W-KING D220',brand:'W-KING',category:'Speakers',model:'D220',product_code:'10003120',specifications:'40W speaker',image_url:null,price_lkr:null,price_verified_at:null,availability_status:'unverified',source_page:11 },
    { id:'p2',catalog_item_no:12,name:'W-KING D320',brand:'W-KING',category:'Speakers',model:'D320',product_code:'10003121',specifications:'40W omnidirectional speaker',image_url:null,price_lkr:null,price_verified_at:null,availability_status:'unverified',source_page:11 }
]

const search = async(query:string,offset=0,limit=6)=>{
    const words = query.toLocaleLowerCase().split(' ').filter(Boolean)
    return products.filter(p=>words.every(w=>[p.name,p.model,p.specifications,'bluetooth speaker'].join(' ').toLocaleLowerCase().includes(w))).slice(offset,offset+limit)
}

test('case-insensitive showroom intent and welcome', async()=>{
    const{replyFor}=createBotRouter(search)
    assert.match((await replyFor('a','Hi')).text,/Welcome/)
    assert.match((await replyFor('a','WJHWRE IS YOUR SHOWROOM?')).text,/Colombo 14/)
})

test('free text search, ordinal selection, contextual price',async()=>{
    const{replyFor}=createBotRouter(search)
    assert.match((await replyFor('b','BLUETOOTH SPEAKERS')).text,/D220/)
    assert.match((await replyFor('b','the FIRST one')).text,/Product Details/)
    assert.match((await replyFor('b', 'how much is THAT?')).text,/Product Price Inquiry/)
})


test ('model price search and collectio only rule',async()=>{
    const{replyFor}=createBotRouter(search)
    const msg=await replyFor('c','how MUCH is the d220?')
    assert.match(msg.text,/Product Price Inquiry/)
    assert.match(msg.text,/confirm/i)
    assert.match((await replyFor('c','Do you offer delivery?')).text,/collection only/i)
})

test('context should not be confused across contacts',async()=>{
    const {replyFor}=createBotRouter(search)
    await replyFor('d','bluetooth speakers')
    const different=await replyFor('e','how mush is that')
    assert.match(different.text,/Wich product/i)
})
