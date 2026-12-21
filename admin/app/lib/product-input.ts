export const PRODUCT_IMAGE_BUCKET = 'thi-product-images'
export const MAX_PRODUCT_IMAGE = 5 * 1024 * 1024
export const imageExtensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
}

function optionalText(value: unknown, max = 200) {
  return value === null || typeof value === 'string' && value.length <= max
}

export function validProductFields(value: unknown, editing: boolean): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as Record<string, unknown>
  return (!editing || typeof p.catalog_item_no === 'number' &&
    Number.isInteger(p.catalog_item_no) && p.catalog_item_no > 0) &&
    ['brand','category','name'].every(key => typeof p[key] === 'string' &&
      (p[key] as string).trim().length > 0 && (p[key] as string).length <= 200) &&
    optionalText(p.model) && optionalText(p.product_code) &&
    typeof p.specifications === 'string' && p.specifications.length <= 10000 &&
    Array.isArray(p.tags) && p.tags.length <= 30 &&
    p.tags.every((tag: unknown) => typeof tag === 'string' && tag.length <= 60) &&
    typeof p.search_text === 'string' && p.search_text.length <= 20000 &&
    (!editing || p.source_page === null || typeof p.source_page === 'number' && Number.isInteger(p.source_page) && p.source_page >= 0) &&
    (p.price_lkr === null || typeof p.price_lkr === 'number' && Number.isFinite(p.price_lkr) &&
      p.price_lkr >= 0 && p.price_lkr <= 9999999999.99) &&
    (p.price_verified_at === null || typeof p.price_verified_at === 'string' && Number.isFinite(Date.parse(p.price_verified_at))) &&
    (p.image_url === null || typeof p.image_url === 'string' && p.image_url.length <= 2048 &&
      /^https:\/\//i.test(p.image_url)) &&
    ['unverified','in_stock','limited','out_of_stock'].includes(String(p.availability_status)) &&
    (p.stock_quantity === null || typeof p.stock_quantity === 'number' && Number.isInteger(p.stock_quantity) && p.stock_quantity >= 0) &&
    typeof p.is_active === 'boolean'
}

export function validImageSignature(bytes: Uint8Array, type: string) {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (type === 'image/png') return [137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b)
  return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8,12)) === 'WEBP'
}
