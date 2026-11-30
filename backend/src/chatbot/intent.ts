import { normalizeMessage } from './query-parser.js';

export type GeneralIntent = 'menu' | 'more' | 'location' | 'support' | 'agent' | 
    'order_status' | 'delivery' | 'catagories' | 'purchase' | 'hours'

/* Detact service requests from natural prases */
export function detectGeneralIntent(input: string): GeneralIntent | null{
    const value = normalizeMessage(input)
    .replace(/[?!.]+$/g,'')
    .trim()

  if (/^(?:hi|hello|hey|hiya|good morning|good afternoon|good evening|greetings)(?:\s+(?:there|bro|team))?$/.test(value)) return 'menu'
  if (/^(?:menu|main menu|home|help|start|restart|start over|cancel|go back)$/.test(value)) return 'menu'
  if (/^(?:more|next|show more|more products|next page|show the next ones)$/.test(value)) return 'more'
  if (/\b(?:delivery|deliver(?:ed|y)?|shipping|ship(?:ping)?|courier)\b/.test(value)) return 'delivery'
  if (/\b(?:opening hours|opening time|closing time|working hours|business hours|what time (?:do you|are you) open|are you open)\b/.test(value)) return 'hours'
  if (/\b(?:phone number|contact number|telephone|mobile number|email address|your contact|how (?:can|do) i (?:call|contact) you)\b/.test(value)) return 'location'
  if (/\b(?:showroom|shop address|store address|store location|shop location|where (?:are|is) (?:you|your (?:shop|store|showroom))|where (?:can|do) i find (?:you|your (?:shop|store))|your address|your location|how (?:can|do) i (?:reach|visit|get to) (?:you|your (?:shop|store|showroom)))\b/.test(value)
      || /^(?:address|location|contact|visit|find us|directions)$/.test(value)) return 'location'
  if (/\b(?:warranty|technical support|repair(?:ing)?|complaint|damaged|faulty|return policy)\b/.test(value)
      || /^(?:support|customer support|i need support)$/.test(value)) return 'support'
  if (/\b(?:human agent|sales (?:person|team|representative)|talk to (?:a |an |your )?(?:person|human|agent|staff|someone)|speak to (?:a |an |your )?(?:person|human|agent|staff|someone)|real person|customer service)\b/.test(value)
      || /^(?:agent|staff|sales|human|i need help)$/.test(value)) return 'agent'
  if (/\b(?:track (?:my |the )?order|order status|where is my order|my order status)\b/.test(value)
      || /^(?:my order|track order)$/.test(value)) return 'order_status'
  if (/^(?:buy|purchase|reserve|place an order|i want to order|i want to buy|can i buy this|can i purchase this)$/.test(value)) return 'purchase'
  return null
}

/* Parse optional natural-language positions in the last displayed page */
export function requestedPosition(input: string): number | null {
  const value = normalizeMessage(input).replace(/[?!.]+$/g,'').trim()
  const match = value.match(/\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\b/)
    ?? value.match(/^(?:the\s+)?(?:number\s+|option\s+|item\s+|product\s+)?([1-5])(?:\s+(?:one|please))?$/)
  if (!match) return null
  const positions: Record<string, number> = { first:0, second:1, third:2, fourth:3, fifth:4,
    '1st':0,'2nd':1,'3rd':2,'4th':3,'5th':4,'1':0,'2':1,'3':2,'4':3,'5':4 }
  return positions[match[1]] ?? null
}

export function refersToCurrentProduct(input: string): boolean {
  const value = normalizeMessage(input)
  return /\b(?:it|this|that|this one|that one|the product|same one)\b/.test(value)

}