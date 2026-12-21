'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { ImageOff, LoaderCircle, X } from 'lucide-react'
import styles from './ProductsPage.module.css'

type ProductDetails = {
  id: string; updated_at: string; catalog_item_no: number; brand: string; category: string;
  name: string; model: string | null; product_code: string | null;
  specifications: string; tags: string[]; search_text: string; source_page: number | null;
  image_url: string | null; price_lkr: number | null; price_verified_at: string | null;
  availability_status: string; stock_quantity: number | null; is_active: boolean
}
const MAX_IMAGE = 5 * 1024 * 1024
type SavedProduct = { id: string; catalog_item_no: number; last_page?: number }

function newProduct(): ProductDetails {
  return {
    id: '', updated_at: '', catalog_item_no: 0, brand: '', category: '', name: '',
    model: null, product_code: null, specifications: '', tags: [], search_text: '',
    source_page: null, image_url: null, price_lkr: null, price_verified_at: null,
    availability_status: 'unverified', stock_quantity: null, is_active: true,
  }
}

function localDateTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export default function ProductEditor({ id, categories, accessToken, onClose, onSaved }: {
  id: string | null; categories: string[]; accessToken: string;
  onClose: () => void; onSaved: (result: SavedProduct) => void
}) {
  const creating = id === null
  const [product, setProduct] = useState<ProductDetails | null>(null)
  const [draft, setDraft] = useState<ProductDetails | null>(() => id === null ? newProduct() : null)
  const [tags, setTags] = useState('')
  const [verified, setVerified] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [imageMode, setImageMode] = useState<'url' | 'upload'>('url')
  const [loading, setLoading] = useState(id !== null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const closeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeButton.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', onEscape)
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', onEscape) }
  }, [onClose, saving])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(`/api/products/${id}`, {
          headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal: controller.signal,
        })
        const data = await response.json() as ProductDetails & { error?: string }
        if (!response.ok) throw new Error(data.error || 'Could not load product.')
        if (controller.signal.aborted) return
        setProduct(data)
        setDraft(data)
        setTags(data.tags.join(', '))
        setVerified(localDateTime(data.price_verified_at))
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load product.')
      } finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  }, [id, accessToken])

  useEffect(() => {
    if (!file) { setPreview(null); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function change(field: keyof ProductDetails, value: unknown) {
    setDraft(current => current ? { ...current, [field]: value } : null)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || (!creating && !product) || saving) return
    if (imageMode === 'upload' && !file) { setError('Choose an image to upload.'); return }
    setSaving(true)
    setError('')
    const fields = {
      brand: draft.brand.trim(), category: draft.category.trim(),
      name: draft.name.trim(), model: draft.model?.trim() || null, product_code: draft.product_code?.trim() || null,
      specifications: draft.specifications, tags: tags.split(',').map(tag => tag.trim()).filter(Boolean),
      search_text: draft.search_text,
      image_url: imageMode === 'url' ? draft.image_url?.trim() || null : product?.image_url ?? null,
      price_lkr: draft.price_lkr, price_verified_at: verified ? new Date(verified).toISOString() : null,
      availability_status: draft.availability_status, stock_quantity: draft.stock_quantity,
      is_active: draft.is_active,
    }
    const form = new FormData()
    form.set('product', JSON.stringify({
      expectedUpdatedAt: product?.updated_at, fields: creating ? fields : {
        ...fields, catalog_item_no: product?.catalog_item_no, source_page: draft.source_page,
      },
    }))
    if (imageMode === 'upload' && file) form.set('image', file)
    try {
      const response = await fetch(creating ? '/api/products' : `/api/products/${id}`, {
        method: creating ? 'POST' : 'PATCH', headers: { Authorization: `Bearer ${accessToken}` }, body: form,
      })
      const result = await response.json() as SavedProduct & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not save product.')
      onSaved(result)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save product.')
    } finally { setSaving(false) }
  }

  return createPortal(<div className={styles.overlay}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="product-editor-title">
      <header className={styles.dialogHeader}>
        <div><h2 id="product-editor-title">{creating ? 'Add new product' : 'Edit product'}</h2>
          <p>{creating ? 'A catalog number is assigned when you save.' : 'Changes are saved to the product catalog.'}</p></div>
        <button ref={closeButton} type="button" aria-label="Close editor" disabled={saving} onClick={onClose}><X size={20} /></button>
      </header>
      {loading && <p className={styles.editorNote}>Loading product…</p>}
      {!loading && !draft && <p className={styles.editorNote}>Product details unavailable.</p>}
      {draft && <form className={styles.editorForm} onSubmit={save}>
        <div className={styles.editorGrid}>
          <label>Catalog number<input readOnly value={creating ? 'Assigned on save' : `#${draft.catalog_item_no}`} /></label>
          <label>Product name<input required maxLength={200} value={draft.name} onChange={e => change('name', e.target.value)} /></label>
          <label>Brand<input required maxLength={200} value={draft.brand} onChange={e => change('brand', e.target.value)} /></label>
          <label>Category<select required value={draft.category ?? ''} onChange={e => change('category', e.target.value)}>
            <option value="">Select category</option>
            {[...new Set([...categories, draft.category].filter((category): category is string => Boolean(category)))].map(category =>
              <option key={category} value={category}>{category}</option>)}
          </select></label>
          <label>Model<input maxLength={200} value={draft.model ?? ''} onChange={e => change('model', e.target.value)} /></label>
          <label>Product code<input maxLength={200} value={draft.product_code ?? ''} onChange={e => change('product_code', e.target.value)} /></label>
          <label>Price (LKR)<input type="number" min="0" max="9999999999.99" step="0.01" value={draft.price_lkr ?? ''}
            onChange={e => change('price_lkr', e.target.value === '' ? null : Number(e.target.value))} /></label>
          <label>Price verified at<input type="datetime-local" value={verified} onChange={e => setVerified(e.target.value)} /></label>
          <label>Availability<select value={draft.availability_status} onChange={e => change('availability_status', e.target.value)}>
            <option value="unverified">Unverified</option><option value="in_stock">In stock</option>
            <option value="limited">Limited</option><option value="out_of_stock">Out of stock</option>
          </select></label>
          <label>Stock quantity<input type="number" min="0" value={draft.stock_quantity ?? ''}
            onChange={e => change('stock_quantity', e.target.value === '' ? null : Number(e.target.value))} /></label>
          {!creating && <label>Source page<input type="number" min="0" value={draft.source_page ?? ''}
            onChange={e => change('source_page', e.target.value === '' ? null : Number(e.target.value))} /></label>}
          <label className={styles.checkbox}><input type="checkbox" checked={draft.is_active}
            onChange={e => change('is_active', e.target.checked)} /> Active in catalog</label>
          <label className={styles.wide}>Specifications<textarea maxLength={10000} rows={3} value={draft.specifications}
            onChange={e => change('specifications', e.target.value)} /></label>
          <label className={styles.wide}>Tags (comma separated)<input value={tags} onChange={e => setTags(e.target.value)} /></label>
          <label className={styles.wide}>Search text<textarea maxLength={20000} rows={2} value={draft.search_text}
            onChange={e => change('search_text', e.target.value)} /></label>
        </div>
        <fieldset className={styles.imageFields}>
          <legend>Product image</legend>
          <div className={styles.imageModes}>
            <button type="button" className={imageMode === 'url' ? styles.selectedMode : ''}
              onClick={() => { setImageMode('url'); setFile(null) }}>Image URL</button>
            <button type="button" className={imageMode === 'upload' ? styles.selectedMode : ''}
              onClick={() => setImageMode('upload')}>Upload image</button>
          </div>
          {imageMode === 'url' ? <label key="image-url">HTTPS image URL<input type="url" maxLength={2048} value={draft.image_url ?? ''}
            placeholder="https://example.com/product.webp" onChange={e => change('image_url', e.target.value)} /></label>
          : <label key="image-upload">JPEG, PNG, or WebP (maximum 5 MB)<input type="file" accept="image/jpeg,image/png,image/webp"
            onChange={e => {
              const chosen = e.target.files?.[0] ?? null
              if (chosen && (chosen.size > MAX_IMAGE || !['image/jpeg','image/png','image/webp'].includes(chosen.type))) {
                setError('Choose a JPEG, PNG, or WebP image up to 5 MB.'); e.target.value = ''; setFile(null)
              } else { setError(''); setFile(chosen) }
            }} /></label>}
          <div className={styles.editorPreview}>
            {(preview || draft.image_url && /^https:\/\//i.test(draft.image_url)) ?
              // eslint-disable-next-line @next/next/no-img-element
              <img key={preview || draft.image_url || ''} src={preview || draft.image_url || ''}
                alt="Product image preview" onError={e => { e.currentTarget.style.display = 'none' }} />
              : <span><ImageOff size={22} /> No image preview</span>}
          </div>
        </fieldset>
        {error && <p className={styles.editorError} role="alert">{error}</p>}
        <footer className={styles.editorActions}>
          <button type="button" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" disabled={saving || creating && categories.length === 0}>
            {saving && <LoaderCircle size={16} className={styles.spin} />}
            {saving ? 'Saving…' : creating ? 'Create product' : 'Save changes'}</button>
        </footer>
      </form>}
    </section>
  </div>, document.body)
}
