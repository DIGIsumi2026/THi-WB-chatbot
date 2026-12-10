/**
 * THi category names are not a one-to-one match with product categories in the PDF.
 * In particular TVs, speakers and remotes share the same legacy category.
 * This module detects category inquiries and matches *actual product content*.
 * Brand choices are derived from active products, not from hardcoded brand names.
 */
export type CategoryKind =
  | 'home-entertainment' | 'tv' | 'speaker' | 'remote'
  | 'beverage' | 'coffee' | 'kettle' | 'juicer'
  | 'kitchen' | 'air-fryer' | 'blender' | 'rice-cooker'
  | 'breakfast' | 'toaster' | 'sandwich' | 'waffle' | 'popcorn'
  | 'fan' | 'home-care' | 'vacuum' | 'iron' | 'personal-care'
  | 'computer-gaming' | 'gaming-mouse' | 'mouse' | 'keyboard'
  | 'phone-audio' | 'headphones' | 'earbuds' | 'charger' | 'cable'
  | 'air-conditioner' | 'generator' | 'hdmi' | 'home-appliances'
  | 'cable-connectivity' | 'power-ups'

export interface CategoryInfo { kind: CategoryKind; title: string }
export interface CategorizedProduct {
  name: string
  category: string
  brand?: string
  model?: string | null
  tags?: string[]
  search_text?: string | null
}

function norm(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

/** Detect customer category terms including natural-language category questions. */
export function detectCategory(query: string): CategoryInfo | null {
  const q = norm(query)
  if (!q) return null
  const found = (r: RegExp) => r.test(q)
  const yes = (kind: CategoryKind, title: string): CategoryInfo => ({ kind, title })

  // Narrow categories must precede broad groups.
  if (found(/\b(?:tv\s*(?:and)?\s*home entertainment|televisions?\s*(?:and)?\s*home entertainment|home entertainment)\b/))
    return yes('home-entertainment', 'TVs & Home Entertainment')
  if (found(/\b(?:remote controls?|remotes?|tv remotes?|voice remotes?|infrared remotes?)\b/))
    return yes('remote', 'TV Remotes')
  if (found(/\b(?:tv|tvs|television|televisions|qled|oled)\b/))
    return yes('tv', 'Televisions & Smart TVs')
  if (found(/\b(?:bluetooth speakers?|wireless speakers?|portable speakers?|speakers?|soundbars?)\b/))
    return yes('speaker', 'Speakers')

  if (found(/\b(?:beverage|coffee station)\b/)) return yes('beverage', 'Beverage & Coffee Station')
  if (found(/\b(?:coffee makers?|coffee machines?|espresso)\b/)) return yes('coffee', 'Coffee Machines')
  if (found(/\b(?:kettles?|water boilers?)\b/)) return yes('kettle', 'Electric Kettles')
  if (found(/\b(?:juicers?|citrus juicers?|masticating juicers?)\b/)) return yes('juicer', 'Juicers')

  if (found(/\b(?:air fryers?|airfryers?)\b/)) return yes('air-fryer', 'Air Fryers')
  if (found(/\b(?:blenders?|mixers?|food processors?)\b/)) return yes('blender', 'Blenders & Mixers')
  if (found(/\b(?:rice cookers?|pressure cookers?)\b/)) return yes('rice-cooker', 'Cookers')
  if (found(/\b(?:kitchen|cookware|cooking appliances?|food prep|frying pans?|gas stoves?)\b/))
    return yes('kitchen', 'Kitchen Cookware & Food Prep')

  if (found(/\b(?:sandwich makers?|sandwich grills?)\b/)) return yes('sandwich', 'Sandwich Makers')
  if (found(/\b(?:waffle makers?)\b/)) return yes('waffle', 'Waffle Makers')
  if (found(/\b(?:popcorn makers?)\b/)) return yes('popcorn', 'Popcorn Makers')
  if (found(/\b(?:toasters?)\b/)) return yes('toaster', 'Toasters')
  if (found(/\b(?:breakfast|snack makers?)\b/)) return yes('breakfast', 'Breakfast & Snack Makers')

  if (found(/\b(?:air conditioners?|air conditioning|inverter ac|ac units?|ac)\b/))
    return yes('air-conditioner', 'Air Conditioners')
  if (found(/\b(?:fans?|cooling fans?|stand fans?|pedestal fans?)\b/))
    return yes('fan', 'Cooling Fans')
  if (found(/\b(?:vacuum cleaners?|vacuums?)\b/)) return yes('vacuum', 'Vacuum Cleaners')
  if (found(/\b(?:steam irons?|ironing|irons?)\b/)) return yes('iron', 'Irons & Garment Care')
  if (found(/\b(?:home maintenance|home care|garment care|cleaning appliances?)\b/))
    return yes('home-care', 'Home Maintenance & Garment Care')
  if (found(/\b(?:personal care|hair dryers?|trimmers?|hair clippers?|grooming)\b/))
    return yes('personal-care', 'Personal Care')

  if (found(/\b(?:gaming mice|gaming mouse|gaming mouses)\b/)) return yes('gaming-mouse', 'Gaming Mice')
  if (found(/\b(?:mice|mouse|mouses)\b/)) return yes('mouse', 'Computer Mice')
  if (found(/\b(?:keyboards?|keypads?)\b/)) return yes('keyboard', 'Keyboards & Keypads')
  if (found(/\b(?:computer|pc accessories|game accessories|gaming accessories|gaming gear|gaming)\b/))
    return yes('computer-gaming', 'Computer & Gaming Accessories')

  // Website additions from the THi comparison workbook (2026-12-01)
  // Recognize the whole department BEFORE narrower HDMI/cable/UPS terms.
  if (found(/\b(?:cables? (?:and )?connectivity|connectivity(?: products?| accessories?)?|hdmi (?:and )?connectivity|power strips?|extension (?:cords?|sockets?|boards?))\b/))
    return yes('cable-connectivity', 'Cable & Connectivity')
  if (found(/\b(?:power and ups|power ups|ups and power|ups(?: systems?| units?)?|uninterruptible power suppl(?:y|ies)|power backup|backup power|power systems?)\b/))
    return yes('power-ups', 'Power & UPS')

  if (found(/\b(?:earbuds?|earphones?|tws)\b/)) return yes('earbuds', 'Earbuds & Earphones')
  if (found(/\b(?:headphones?|headsets?)\b/)) return yes('headphones', 'Headphones & Headsets')
  if (found(/\b(?:chargers?|charging adapters?)\b/)) return yes('charger', 'Chargers')
  if (found(/\b(?:charging cables?|usb cables?|phone cables?|cables?)\b/)) return yes('cable', 'Cables')
  if (found(/\b(?:phone accessories|mobile accessories|personal entertainment|audio accessories)\b/))
    return yes('phone-audio', 'Audio & Phone Accessories')

  if (found(/\b(?:generators?|power generators?)\b/)) return yes('generator', 'Generators')
  if (found(/\b(?:hdmi|converters?|adaptors?|adapters?|splitters?|multiviewers?)\b/))
    return yes('hdmi', 'HDMI Products')
  if (found(/\b(?:home appliances?|household appliances?)\b/))
    return yes('home-appliances', 'Home Appliances')
  return null
}

/** Match on name/category/tags rather than PDF category alone. */
export function categoryMatches(info: CategoryInfo, p: CategorizedProduct, term = ''): boolean {
  const name = norm(p.name)
  const cat = norm(p.category)
  const tags = norm((p.tags ?? []).join(' '))
  const hay = `${name} ${cat} ${tags}`
  const inCat = (needle: string) => cat.includes(needle)
  const word = (r: RegExp) => r.test(`${name} ${tags}`)
  const isTv = word(/\b(?:tv|television|qled|oled)\b/) && !/\bremote\b/.test(name)
  const isSpeaker = inCat('speaker') || word(/\b(?:speaker|speakers|soundbar)\b/)
  const isRemote = word(/\bremote\b/)
  let match = false
  switch (info.kind) {
    case 'home-entertainment': match = inCat('televisions and home entertainment') || isTv || isSpeaker || isRemote; break
    case 'tv': match = isTv; break
    case 'speaker': match = isSpeaker; break
    case 'remote': match = isRemote; break
    case 'beverage': match = inCat('beverage') || /\b(?:coffee|kettle|juicer)\b/.test(hay); break
    case 'coffee': match = word(/\bcoffee\b/); break
    case 'kettle': match = word(/\bkettle\b/); break
    case 'juicer': match = word(/\bjuicer\b/); break
    case 'kitchen': match = inCat('kitchen') || /\b(?:air fryer|cookware|rice cooker|blender|mixer|stove)\b/.test(name); break
    case 'air-fryer': match = word(/\bair ?fryer\b/); break
    case 'blender': match = word(/\b(?:blender|mixer|food processor)\b/); break
    case 'rice-cooker': match = word(/\b(?:rice cooker|pressure cooker)\b/); break
    case 'breakfast': match = inCat('breakfast') || word(/\b(?:toaster|waffle|sandwich maker|popcorn maker)\b/); break
    case 'toaster': match = word(/\btoaster\b/); break
    case 'sandwich': match = word(/\bsandwich\b/); break
    case 'waffle': match = word(/\bwaffle\b/); break
    case 'popcorn': match = word(/\bpopcorn\b/); break
    case 'fan': match = inCat('cooling fans') || word(/\b(?:fan|fans)\b/); break
    case 'home-care': match = inCat('home maintenance') || word(/\b(?:vacuum|iron|garment)\b/); break
    case 'vacuum': match = word(/\bvacuum\b/); break
    case 'iron': match = word(/\b(?:iron|ironing)\b/); break
    case 'personal-care': match = inCat('personal care') || word(/\b(?:hair dryer|trimmer|clipper|grooming)\b/); break
    case 'computer-gaming': match = inCat('computer and game accessories') || inCat('gaming') || word(/\b(?:gaming mouse|keyboard|keypad|game controller)\b/); break
    case 'gaming-mouse': match = word(/\bgaming mouse\b/) || (word(/\bmouse\b/) && (cat.includes('gaming') || tags.includes('gaming'))); break
    case 'mouse': match = word(/\b(?:mouse|mice)\b/); break
    case 'keyboard': match = word(/\b(?:keyboard|keypad)\b/); break
    case 'phone-audio': match = inCat('personal entertainment') || inCat('phone accessories') || inCat('audio accessories') || word(/\b(?:headphones|headset|earbud|earphone|charger)\b/); break
    case 'headphones': match = word(/\b(?:headphones|headset)\b/); break
    case 'earbuds': match = word(/\b(?:earbud|earphone|tws)\b/); break
    case 'charger': match = word(/\bcharger\b/); break
    case 'cable': match = word(/\bcable\b/); break
    case 'air-conditioner': match = inCat('air conditioner') || word(/\b(?:air conditioner|air conditioning|inverter ac)\b/); break
    case 'generator': match = inCat('generator') || word(/\bgenerator\b/); break
    // The broad website department includes HDMI equipment and power strips.
    case 'cable-connectivity':
      match = inCat('cable and connectivity') || inCat('cables and connectivity') ||
        word(/\b(?:hdmi|cables?|adapters?|converters?|splitters?|extenders?|multiviewers?|power strips?|extension cords?)\b/)
      break
    // Website UPS products, and any future generator/power-backup records.
    case 'power-ups':
      match = inCat('power and ups') || inCat('uninterruptible') || inCat('generator') ||
        word(/\b(?:ups|uninterruptible power supply|power backup|backup power|generators?)\b/)
      break
    case 'hdmi':
      match = word(/\b(?:hdmi|multiviewers?)\b/)
      break
    case 'home-appliances': match = inCat('kitchen') || inCat('breakfast') || inCat('beverage') || inCat('home maintenance') || inCat('personal care') || inCat('cooling fans') || inCat('air conditioner'); break
  }
  if (!match) return false
  // "43 inch TV" must not offer brands that have no matching 43-inch TVs.
  if (info.kind === 'tv') {
    const size = norm(term).match(/\b(\d{2,3})\s*(?:inch|inches|in)\b/)
    if (size && !new RegExp(`\\b${size[1]}\\s*(?:inch|inches|in)\\b`).test(hay)) return false
  }
  return true
};
