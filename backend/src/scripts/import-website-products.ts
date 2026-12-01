import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { getSupabase } from '../database/supabase.js'

interface WebItem {
  catalog_item_no: number; brand: string; category: string; name: string
  model: string | null; product_code: string | null
  website_price_lkr: number | null; source_url: string; source_kind: string
  specifications: string; tags: string[]; search_text: string
  availability_status: string; image_url: string | null
  import_ready: boolean; review_notes: string; observed_date: string
  photo_review_required: boolean
}

// Default imports ONLY reviewed candidates. Others stay in Excel for staff review.
async function main() {
  const file = resolve(process.cwd(), 'data', 'website-only-products.json')
  const rows = JSON.parse(await readFile(file, 'utf8')) as WebItem[]
  const allowReview = process.env.IMPORT_UNREVIEWED_WEBSITE_PRODUCTS === 'true'
  const eligible = rows.filter(row => row.import_ready || allowReview)
  const db = getSupabase()

  const payload = eligible.map(p => ({
    catalog_item_no: p.catalog_item_no, brand:p.brand,category:p.category,
    name:p.name,model:p.model,product_code:p.product_code,
    specifications:p.specifications,tags:p.tags,search_text:p.search_text,
    source_url:p.source_url,source_kind:'thi.lk',source_page:null,
    image_url: p.photo_review_required ? null : p.image_url,
    website_price_lkr:p.website_price_lkr,
    website_price_checked_at:p.observed_date + 'T00:00:00Z',
    price_lkr:null,price_verified_at:null,
    availability_status:p.availability_status,
    stock_quantity:null,is_active:true,
    photo_review_required:p.photo_review_required,
    source_notes:p.review_notes || null
  }))
  if (!payload.length) { console.log('No import-ready products');return }

  // Cross-check by URL: keep the import re-runnable without creating duplicates.
  for (const row of payload) {
    const {data:existing,error:lookupError} = await db.from('products')
      .select('id,catalog_item_no,price_lkr,price_verified_at,availability_status,image_url')
      .eq('source_url',row.source_url).maybeSingle()
    if(lookupError) throw new Error(`Lookup failed: ${lookupError.message}`)
    if(existing){
      // Never overwrite staff-verified price, stock status or a staff-replaced image.
      const {error} = await db.from('products').update({
        brand:row.brand,category:row.category,name:row.name,
        model:row.model,product_code:row.product_code,
        specifications:row.specifications,tags:row.tags,search_text:row.search_text,
        website_price_lkr:row.website_price_lkr,
        website_price_checked_at:row.website_price_checked_at,
        source_notes:row.source_notes
      }).eq('id',existing.id)
      if(error)throw new Error(`Update failed for ${row.name}: ${error.message}`)
      console.log('Updated web reference:',row.name)
    } else {
      // Avoid accidentally replacing an existing product with a reused catalog number.
      const {data:idUsed,error:checkError}=await db.from('products').select('id')
        .eq('catalog_item_no',row.catalog_item_no).maybeSingle()
      if(checkError)throw new Error(checkError.message)
      if(idUsed)throw new Error(`Catalog number ${row.catalog_item_no} already used. Change the assigned number before importing ${row.name}.`)
      const {error}=await db.from('products').insert(row)
      if(error)throw new Error(`Insert failed for ${row.name}: ${error.message}`)
      console.log('Inserted:',row.name)
    }
  }
  console.log(`Processed ${payload.length} website-only rows. Skipped ${rows.length-payload.length} requiring review.`)
  console.log('No website price has been copied into the staff-verified selling price.')
}

main().catch(error=>{console.error(error);process.exitCode=1})
