import { Smile } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import styles from './EmojiPicker.module.css'

const categories = [
  { name: 'Smileys', icon: '😀', entries: '😀 grinning|😃 happy|😄 smiling|😁 beaming|😆 laughing|😂 tears of joy|🤣 rolling on the floor laughing|😊 blush|🙂 slight smile|🙃 upside down|😉 wink|😍 heart eyes|🥰 love|😘 blowing a kiss|😋 yummy|😎 sunglasses|🤩 star struck|🥳 party|🤔 thinking|🤗 hug|😅 sweat smile|😮 surprised|😳 flushed|😢 crying|😭 sobbing|😔 sad|😬 grimacing|🙄 eye roll|😴 sleeping|😇 angel|🤝 handshake' },
  { name: 'People', icon: '👋', entries: '👋 wave hello|👍 thumbs up yes|👎 thumbs down no|🙏 thank you please pray|👏 clapping|🙌 celebration hands|🤞 crossed fingers|👌 OK|✌️ victory peace|🤟 love you|🤙 call me|💪 flex strong|👀 eyes look|🫶 heart hands|✋ raised hand|👈 left|👉 right|👆 up|👇 down|🫡 salute' },
  { name: 'Nature', icon: '🌿', entries: '🐶 dog|🐱 cat|🐝 bee|🦋 butterfly|🌿 herb leaf|🌱 seedling|🌷 tulip|🌹 rose|🌻 sunflower|🌴 palm tree|☀️ sun|🌧️ rain|🌈 rainbow|⭐ star|🌙 moon|🌊 wave ocean|🔥 fire|❄️ snowflake' },
  { name: 'Food', icon: '🍕', entries: '🍕 pizza|🍔 burger|🍟 fries|🍰 cake|🎂 birthday cake|🍦 ice cream|🍫 chocolate|🍎 apple|🍌 banana|🥭 mango|🍓 strawberry|🍇 grapes|☕ coffee tea|🧃 juice|🍵 green tea|🥤 soda drink' },
  { name: 'Objects', icon: '🎁', entries: '🎁 gift present|🎉 party popper|🎊 confetti|🎈 balloon|🏆 trophy|📦 package box|🛒 shopping cart|🛍️ shopping bags|📱 mobile phone|💻 laptop|📺 television TV|📷 camera|📅 calendar|⏰ alarm clock|💡 light bulb|🔔 bell|🚚 delivery truck|🏠 house|💳 credit card|💰 money' },
  { name: 'Symbols', icon: '❤️', entries: '❤️ red heart love|💚 green heart|💙 blue heart|💛 yellow heart|💜 purple heart|🤍 white heart|💔 broken heart|✨ sparkles|💯 hundred|✅ check mark done|❌ cross error|⚠️ warning|❓ question|❗ exclamation|📍 location pin|♻️ recycle|ℹ️ information' },
  { name: 'Flags', icon: '🇱🇰', entries: '🇱🇰 Sri Lanka|🇮🇳 India|🇬🇧 United Kingdom|🇺🇸 United States|🇦🇺 Australia|🇨🇦 Canada|🇦🇪 United Arab Emirates|🇯🇵 Japan|🇫🇷 France|🇩🇪 Germany|🏁 checkered flag' },
].map(({ entries, ...category }) => ({
  ...category,
  emojis: entries.split('|').map(entry => {
    const space = entry.indexOf(' ')
    return { glyph: entry.slice(0, space), label: entry.slice(space + 1) }
  }),
}))

type Props = {
  inputRef: RefObject<HTMLInputElement | null>
  draft: string
  disabled: boolean
  onChange: (draft: string) => void
}

export default function EmojiPicker({ inputRef, draft, disabled, onChange }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState(0)
  const [search, setSearch] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const cursor = useRef<number | null>(null)
  const visible = open && !disabled
  const query = search.trim().toLowerCase()
  const emojis = query
    ? categories.flatMap(group => group.emojis).filter(({ label, glyph }) => label.toLowerCase().includes(query) || glyph.includes(query))
    : categories[category].emojis

  useLayoutEffect(() => {
    if (visible || cursor.current === null) return
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.setSelectionRange(cursor.current, cursor.current)
    cursor.current = null
  }, [inputRef, visible])

  useLayoutEffect(() => {
    if (!visible) return
    const anchor = trigger.current
    const panel = popup.current
    if (!anchor || !panel) return
    const viewport = window.visualViewport
    function position() {
      if (!anchor || !panel) return
      const rect = anchor.getBoundingClientRect()
      const left = (viewport?.offsetLeft ?? 0) + 8
      const top = (viewport?.offsetTop ?? 0) + 8
      const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 16
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight) - 16
      const width = Math.min(320, Math.max(0, right - left))
      const height = Math.min(292, Math.max(0, bottom - top))
      const y = rect.top - 6 - height >= top ? rect.top - 6 - height : rect.bottom + 6
      panel.style.width = `${width}px`
      panel.style.height = `${height}px`
      panel.style.left = `${Math.max(left, Math.min(rect.left, right - width))}px`
      panel.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`
    }
    position()
    // Avoid raising the mobile keyboard until the user chooses to search.
    if (window.matchMedia('(pointer: coarse)').matches) panel.focus({ preventScroll: true })
    else searchInput.current?.focus({ preventScroll: true })
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [visible])

  useEffect(() => {
    if (!visible) return
    function outside(event: PointerEvent | FocusEvent) {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [visible])

  function fits(glyph: string) {
    const input = inputRef.current
    if (!input || input.maxLength < 0) return true
    const selectedLength = (input.selectionEnd ?? draft.length) - (input.selectionStart ?? draft.length)
    return draft.length - selectedLength + glyph.length <= input.maxLength
  }

  function insert(glyph: string) {
    const input = inputRef.current
    if (!input || input.disabled || !fits(glyph)) return
    const start = input.selectionStart ?? draft.length
    const end = input.selectionEnd ?? start
    cursor.current = start + glyph.length
    onChange(draft.slice(0, start) + glyph + draft.slice(end))
    setOpen(false)
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const grid = event.currentTarget
    const buttons = [...grid.querySelectorAll('button')]
    const index = buttons.findIndex(button => button === event.target)
    if (index < 0) return
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }
    if (!(event.key in offsets) && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + offsets[event.key]
    buttons[Math.max(0, Math.min(next, buttons.length - 1))]?.focus()
  }

  return <>
    <button ref={trigger} className={styles.trigger} type="button" aria-label="Choose emoji" title="Choose emoji"
      aria-haspopup="dialog" aria-expanded={visible} aria-controls={visible ? id : undefined} disabled={disabled}
      onClick={() => { if (!visible) setSearch(''); setOpen(!visible) }}>
      <Smile size={20} aria-hidden="true" />
    </button>
    {visible && createPortal(
      <div ref={popup} id={id} className={styles.popup} role="dialog" aria-label="Emoji picker" tabIndex={-1}
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
          trigger.current?.focus({ preventScroll: true })
        }}>
        <input ref={searchInput} className={styles.search} type="search" aria-label="Search emojis" placeholder="Search emojis"
          value={search} onChange={event => setSearch(event.target.value)} />
        <div className={styles.categories} role="group" aria-label="Emoji categories">
          {categories.map(({ name, icon }, index) => (
            <button key={name} type="button" aria-label={name} title={name} aria-pressed={!query && category === index}
              onClick={() => { setCategory(index); setSearch('') }}>{icon}</button>
          ))}
        </div>
        <div className={styles.results}>
          <div className={styles.grid} role="group" aria-label={query ? 'Emoji results' : categories[category].name} onKeyDown={navigate}>
            {emojis.map(({ glyph, label }, index) => (
              <button key={glyph} type="button" tabIndex={index === 0 ? 0 : -1} aria-label={label} title={label}
                aria-disabled={!fits(glyph)} onClick={() => insert(glyph)}>{glyph}</button>
            ))}
          </div>
          {!emojis.length && <p role="status">No matching emojis.</p>}
          {emojis.length > 0 && emojis.every(({ glyph }) => !fits(glyph)) && <p role="status">Message limit reached.</p>}
        </div>
      </div>,
      document.body,
    )}
  </>
}
