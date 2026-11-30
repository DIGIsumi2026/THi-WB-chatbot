// Case insensitive intrgrations 
export type QueryIntent = 'browse' | 'price' | 'stock' | 'details' | 'purchase'

export function normalizeMessage(input: string): string {
  return input.normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

const replacements: Array<[RegExp, string]> = [
  [/\bbluetooth\s+(?:speakers?|spekers?|sound\s*boxes?)\b/gi, 'bluetooth speaker'],
  [/\bwireless\s+speakers?\b/gi, 'wireless speaker'],
  [/\bgaming\s+mice\b/gi, 'gaming mouse'],
  [/\bgaming\s+mouse(?:s)?\b/gi, 'gaming mouse'],
  [/\bw[- ]king\b/gi, 'wking'],
  [/\bsmart\s+televisions?\b/gi, 'smart tv'],
  [/\btelevisions?\b/gi, 'tv'],
  [/\bsmart\s+tvs?\b/gi, 'smart tv'],
  [/\bhead\s*phones?\b/gi, 'headphones'],
  [/\bhead\s*sets?\b/gi, 'headphones'],
  [/\bair\s*fryers?\b/gi, 'air fryer'],
  [/\bear\s*buds?\b/gi, 'earbuds'],
  [/\bchargers?\b/gi, 'charger'],
  [/\bkeyboards?\b/gi, 'keyboard'],
  [/\b(?:inches|inchs)\b/gi, 'inch'],
  [/\b(?:speakers|spekers)\b/gi, 'speaker'],
  [/\b(?:mouses|mice)\b/gi, 'mouse'],
]

const stopwords = new Set([
  'i','im','me','my','we','our','can','could','would','you','your','please','show','tell',
  'find','give','want','need','looking','for','a','an','the','is','are','do',
  'does','have','has','in','at','of','about','any','some','available','availability',
  'details','detail','spec','specs','specification','specifications',
  'price','prices','pricing','cost','much','how','stock','check','what','whats',
  'buy','purchase','send','with','on','this','that','to','from','there',
  'hi','hello','list','products','product','models','model','options','items',
  'item','catalog','recommend','recommended','recommendations','suggest','sell',
  'selling','offers','offer','which','please','now','today','anyone','one',
  'something','anything','like','get','also','be','a','am','its','it',
  'kind','kinds','type','types','all','got','provide','at','for','here','there',
  'interested','interests','will','may','whats','hey'
])

export function parseProductQuery(input: string): { query: string; intent: QueryIntent } {
  const raw = normalizeMessage(input)
  const intent: QueryIntent = /\b(how\s+much|cost|price|pricing|rate)\b/i.test(raw) ? 'price'
    : /\b(stock|available|availability|in stock|have in store)\b/i.test(raw) ? 'stock'
    : /\b(buy|purchase|reserve|order)\b/i.test(raw) ? 'purchase'
    : /\b(details|specs|specifications|features)\b/i.test(raw) ? 'details'
    : 'browse'
  let normalized = raw
  for (const [pattern, substitute] of replacements) normalized = normalized.replace(pattern, substitute)

  // digits and model punctuation
  const tokens = normalized
    .replace(/[^\p{L}\p{N}+\-]+/gu, ' ')
    .split(/\s+/)
    .filter(token => token && !stopwords.has(token))

  return { query: tokens.slice(0, 7).join(' ').trim(), intent }
}
