'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, useReducedMotion } from 'motion/react'
import { ChevronDown, ChevronLeft, ChevronRight, ImageOff, Package, Pencil, Plus, Search } from 'lucide-react'
import ProductEditor from './ProductEditor'
import styles from './ProductsPage.module.css'

type Product = {
  id: string
  catalog_item_no: number
  name: string
  brand: string
  category: string
  model: string | null
  product_code: string | null
  image_url: string | null
  price_lkr: number | string | null
  price_verified_at: string | null
  availability_status: string
  is_active: boolean
}
type ProductsResponse = {
  items: Product[]; total: number; page: number; pageSize: number; canEdit: boolean
  categories: string[]; brands: string[]; filterCategory: string
}

function validPhoto(url: string | null) {
  if (!url) return null
  try { return new URL(url).protocol === 'https:' ? url : null }
  catch { return null }
}

function ProductPhoto({ product }: { product: Product }) {
  const [failed, setFailed] = useState(false)
  const src = validPhoto(product.image_url)
  return <div className={styles.photo}>
    {src && !failed ? (
      // External catalog URLs are displayed without Next Image domain configuration.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={product.name} loading="lazy" decoding="async" onError={() => setFailed(true)} />
    ) : <div className={styles.photoFallback}><ImageOff size={31} aria-hidden="true" /><span>Photo unavailable</span></div>}
  </div>
}

function stockLabel(value: string) {
  if (value === 'in_stock') return 'In stock · confirm with sales'
  if (value === 'limited') return 'Limited · confirm with sales'
  if (value === 'out_of_stock') return 'Out of stock'
  return 'Availability unverified'
}

function ProductFilter({ label, allLabel, options, value, disabled, onChange }: {
  label: string; allLabel: string; options: string[]; value: string
  disabled?: boolean; onChange: (value: string) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const highlight = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState<number | null>(null)
  const selected = Math.max(0, options.indexOf(value) + 1)

  useLayoutEffect(() => {
    if (!open) return
    const button = trigger.current
    const popup = menu.current
    if (!button || !popup) return
    const viewport = window.visualViewport
    const position = () => {
      const rect = button.getBoundingClientRect()
      const left = (viewport?.offsetLeft ?? 0) + 8
      const top = (viewport?.offsetTop ?? 0) + 8
      const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 16
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight) - 16
      if (rect.bottom <= top || rect.top >= bottom) { setOpen(false); return }
      const width = Math.max(0, Math.min(Math.max(rect.width, 300), right - left))
      const belowTop = Math.max(top, rect.bottom + 6)
      const aboveBottom = Math.min(bottom, rect.top - 6)
      const below = Math.max(0, bottom - belowTop)
      const above = Math.max(0, aboveBottom - top)
      popup.style.width = `${width}px`
      const height = popup.scrollHeight + 2
      const flip = below < height && above > below
      popup.style.maxHeight = `${flip ? above : below}px`
      popup.style.left = `${Math.max(left, Math.min(rect.left, right - width))}px`
      popup.style.top = `${flip ? aboveBottom - popup.offsetHeight : belowTop}px`
    }
    position()
    popup.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
    const dismiss = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !button.contains(event.target) && !popup.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [open, options.length])

  useLayoutEffect(() => {
    const pill = highlight.current
    const row = menu.current?.querySelector<HTMLButtonElement>('[data-highlighted="true"]')
    if (!pill || !row) return
    const align = () => {
      pill.style.height = `${row.offsetHeight}px`
      pill.style.transform = `translateY(${row.offsetTop}px)`
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(row)
    if (row.parentElement) observer.observe(row.parentElement)
    return () => observer.disconnect()
  }, [open, hovered, selected, options.length])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return <div className={styles.filterSelect}>
    <button ref={trigger} type="button" className={styles.filterButton} disabled={disabled}
      aria-label={`${label}: ${value || allLabel}`} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { setHovered(null); setOpen(!open) }}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        setHovered(null)
        setOpen(true)
      }}>
      <span>{value || allLabel}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && createPortal(
      <div ref={menu} id={id} className={styles.filterOptions} role="listbox" aria-label={label}
        onPointerLeave={() => setHovered(null)} onKeyDown={event => {
          if (event.key === 'Escape' || event.key === 'Tab') {
            if (event.key === 'Escape') event.preventDefault()
            close()
            return
          }
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
          const index = buttons.findIndex(button => button === event.target)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
            : event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1 : null
          if (next === null) return
          event.preventDefault()
          setHovered(null)
          buttons[Math.max(0, Math.min(next, buttons.length - 1))]?.focus()
        }}>
        <div className={styles.filterRows} role="presentation">
          <span ref={highlight} className={styles.filterHighlight} aria-hidden="true" />
          {['', ...options].map((option, index) => (
            <button key={option} type="button" role="option" aria-selected={index === selected} tabIndex={-1}
              data-highlighted={index === (hovered ?? selected)}
              onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(index) }}
              onClick={() => { if (option !== value) onChange(option); close() }}>
              {option || allLabel}
            </button>
          ))}
        </div>
      </div>, document.body)}
  </div>
}

export default function ProductsPage({ accessToken, refreshSignal }: {
  accessToken: string
  refreshSignal: number
}) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [brand, setBrand] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ProductsResponse | null>(null)
  const [loadedKey, setLoadedKey] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [editRefresh, setEditRefresh] = useState(0)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const controller = new AbortController()
    const key = JSON.stringify([search, category, brand, page])
    setLoading(true)
    async function load() {
      try {
        const params = new URLSearchParams({ q: search, category, brand, page: String(page) })
        const response = await fetch(`/api/products?${params}`, {
          headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal: controller.signal,
        })
        if (!(response.headers.get('content-type') ?? '').includes('application/json')) throw new Error('Products API is unavailable.')
        const result = await response.json() as ProductsResponse | { error: string }
        if (!response.ok || 'error' in result) throw new Error('error' in result ? result.error : 'Could not load products.')
        if (controller.signal.aborted) return
        setData(result)
        setLoadedKey(key)
        setError('')
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load products.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [accessToken, search, category, brand, page, refreshSignal, editRefresh])

  // An edited product may move the last item out of a brand. Drop that stale filter.
  useEffect(() => {
    if (data?.filterCategory === category && brand && !data.brands.includes(brand)) {
      setBrand('')
      setPage(1)
    }
  }, [data, category, brand])

  const visible = loadedKey === JSON.stringify([search, category, brand, page]) ? data : null
  const availableBrands = data?.filterCategory === category ? data.brands : []
  const pages = Math.max(1, Math.ceil((visible?.total ?? 0) / (visible?.pageSize ?? 12)))
  const money = new Intl.NumberFormat('en-LK', { maximumFractionDigits: 2 })

  return <div className={styles.page}>
    <section className={styles.directory} aria-label="Products catalog">
      <div className={styles.heading}>
        <div><h2><Package size={21} aria-hidden="true" /> Products</h2>
          <p>Catalog items recorded in the database · photos load from their saved URLs</p></div>
        <div className={styles.headingActions}>
          <span className={styles.total}>{visible ? `${visible.total.toLocaleString()} products` : '—'}</span>
          {visible?.canEdit && <button type="button" className={styles.addButton}
            onClick={() => setCreating(true)}><Plus size={18} aria-hidden="true" /> New product</button>}
        </div>
      </div>

      <div className={styles.filterBar} role="group" aria-label="Filter products">
        <label className={styles.search}><Search size={18} aria-hidden="true" />
          <span className={styles.srOnly}>Search products</span>
          <input value={query} maxLength={80} placeholder="Search name, brand, category or model"
            onChange={event => { setQuery(event.target.value); setPage(1) }} />
        </label>
        <ProductFilter label="Filter by category" allLabel="All categories" options={data?.categories ?? []}
          value={category} onChange={value => {
            setCategory(value)
            setBrand('')
            setPage(1)
          }} />
        <ProductFilter label="Filter by brand" allLabel="All brands" options={availableBrands} value={brand}
          disabled={loading && !data} onChange={value => { setBrand(value); setPage(1) }} />
        {(query || category || brand) && <button type="button" className={styles.clearFilters}
          onClick={() => { setQuery(''); setSearch(''); setCategory(''); setBrand(''); setPage(1) }}>
          Clear filters
        </button>}
      </div>

      {error && <p className={styles.error} role="alert">{error}{visible && ' · Showing last loaded products.'}</p>}
      <div className={styles.grid} aria-busy={loading}>
        {(visible?.items ?? []).map((product, index) => <motion.article key={product.id} className={styles.card}
          initial={reducedMotion ? false : { opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: reducedMotion ? 0 : Math.min(index * 0.025, 0.18) }}>
          <ProductPhoto key={product.image_url ?? 'no-image'} product={product} />
          {visible?.canEdit && <button type="button" className={styles.editButton}
            onClick={() => setEditingId(product.id)} aria-label={`Edit ${product.name}`}>
            <Pencil size={17} aria-hidden="true" />
          </button>}
          <div className={styles.cardBody}>
            <div className={styles.eyebrow}><span>{product.category}</span><span>#{product.catalog_item_no}</span></div>
            <h3>{product.name}</h3>
            <p className={styles.details}>{product.brand}{product.model ? ` · ${product.model}` : ''}</p>
            {product.product_code && <p className={styles.code}>Code: {product.product_code}</p>}
            <div className={styles.cardFooter}>
              <div><strong>{product.price_lkr === null ? 'Price unavailable' : `LKR ${money.format(Number(product.price_lkr))}`}</strong>
                {product.price_lkr !== null && !product.price_verified_at && <small>Price to confirm</small>}</div>
              <span className={product.is_active ? styles.active : styles.inactive}>
                {product.is_active ? stockLabel(product.availability_status) : 'Inactive'}
              </span>
            </div>
          </div>
        </motion.article>)}
      </div>
      {!visible && <p className={styles.empty}>{loading ? 'Loading products…' : 'Products unavailable.'}</p>}
      {visible?.items.length === 0 && <p className={styles.empty}>No products match these filters.</p>}
      <footer className={styles.footer}>
        <span>{visible ? `Showing ${visible.items.length} of ${visible.total} matching products` : '—'}</span>
        <div className={styles.pagination}>
          <button type="button" aria-label="Previous page" disabled={page <= 1 || loading}
            onClick={() => setPage(value => value - 1)}><ChevronLeft size={17} /></button>
          <span>Page {page} of {pages}</span>
          <button type="button" aria-label="Next page" disabled={page >= pages || loading}
            onClick={() => setPage(value => value + 1)}><ChevronRight size={17} /></button>
        </div>
      </footer>
    </section>
    {editingId && <ProductEditor id={editingId} categories={data?.categories ?? []} accessToken={accessToken}
      onClose={() => setEditingId(null)} onSaved={() => {
        setEditingId(null)
        setEditRefresh(value => value + 1)
      }} />}
    {creating && <ProductEditor id={null} categories={data?.categories ?? []} accessToken={accessToken}
      onClose={() => setCreating(false)} onSaved={result => {
        setCreating(false)
        setQuery('')
        setSearch('')
        setCategory('')
        setBrand('')
        setPage(result.last_page ?? 1)
        setEditRefresh(value => value + 1)
      }} />}
  </div>
}
