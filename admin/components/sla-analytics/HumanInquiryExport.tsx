'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Search } from 'lucide-react'
import styles from './HumanInquiryExport.module.css'

type Format = 'csv' | 'xlsx'
type Filter = 'all' | 'name' | 'number'
type Period = { from: string; to: string }
const labels: Record<Filter, string> = { all: 'All', name: 'Name', number: 'Number' }
const weekdays = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
const monthLabel = new Intl.DateTimeFormat('en-US', { month:'long', year:'numeric', timeZone:'UTC' })
const shortDate = new Intl.DateTimeFormat('en-US', { month:'short', day:'numeric', year:'numeric', timeZone:'UTC' })
const colombo = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Colombo', year:'numeric', month:'2-digit', day:'2-digit' })
const parse = (date: string) => new Date(`${date}T00:00:00Z`)
const iso = (date: Date) => date.toISOString().slice(0,10)
const monthAt = (date: Date, shift=0) => new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+shift,1))
function todaySL() {
  const parts = Object.fromEntries(colombo.formatToParts(new Date()).map(x => [x.type,x.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
function presetPeriod(value: string, today: string): Period {
  if (value === 'all') return {from:'',to:''}
  const date = parse(today)
  if (value === 'month') return {from:iso(monthAt(date)),to:today}
  const days = value === '7d' ? 7 : 28
  return {from:iso(new Date(date.getTime()-(days-1)*86400000)),to:today}
}
function periodText(value: Period) {
  return value.from && value.to ? `${shortDate.format(parse(value.from))} – ${shortDate.format(parse(value.to))}` : 'All dates'
}

function CalendarMonth({month,range,today,onPick}: {month:Date;range:Period;today:string;onPick:(date:string)=>void}) {
  const count = new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0)).getUTCDate()
  const offset = month.getUTCDay()
  return <div className={styles.month}>
    <h3>{monthLabel.format(month)}</h3>
    <div className={styles.calendarGrid}>
      {weekdays.map(d => <span className={styles.weekday} key={d}>{d}</span>)}
      {Array.from({length:offset+count},(_,i) => {
        if (i<offset) return <span key={`blank-${i}`} aria-hidden="true" />
        const number=i-offset+1
        const date=iso(new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth(),number)))
        const edge=date===range.from || date===range.to
        const within=Boolean(range.from && range.to && date>=range.from && date<=range.to)
        return <button key={date} type="button" disabled={date>today} onClick={()=>onPick(date)}
          aria-label={shortDate.format(parse(date))} aria-pressed={edge}
          className={`${styles.day} ${within ? styles.inRange : ''} ${edge ? styles.rangeEdge : ''}`}>{number}</button>
      })}
    </div>
  </div>
}

export default function HumanInquiryExport({accessToken}:{accessToken:string}) {
  const [filter,setFilter]=useState<Filter>('all')
  const [filterOpen,setFilterOpen]=useState(false)
  const [query,setQuery]=useState('')
  const [period,setPeriod]=useState<Period>({from:'',to:''})
  const [draft,setDraft]=useState<Period>({from:'',to:''})
  const [preset,setPreset]=useState('all')
  const [dateOpen,setDateOpen]=useState(false)
  const [today,setToday]=useState('')
  const [leftMonth,setLeftMonth]=useState('')
  const [downloading,setDownloading]=useState<Format|null>(null)
  const [error,setError]=useState('')
  const filterRef=useRef<HTMLButtonElement>(null)
  const dateRef=useRef<HTMLButtonElement>(null)
  const popupRef=useRef<HTMLDivElement>(null)

  useEffect(()=>{
    const current=todaySL()
    setToday(current)
    setLeftMonth(iso(monthAt(parse(current),-1)))
  },[])
  useEffect(()=>{
    if (!filterOpen && !dateOpen) return
    const trigger = filterOpen ? filterRef.current : dateRef.current
    const outside=(event:PointerEvent)=>{
      const target = event.target as Node
      if (trigger?.contains(target) || popupRef.current?.contains(target)) return
      setFilterOpen(false)
      setDateOpen(false)
    }
    const escape=(event:KeyboardEvent)=>{
      if (event.key !== 'Escape') return
      setFilterOpen(false)
      setDateOpen(false)
      trigger?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',escape)
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}
  },[filterOpen,dateOpen])

  useLayoutEffect(() => {
    const trigger = filterOpen ? filterRef.current : dateOpen ? dateRef.current : null
    const popup = popupRef.current
    if (!trigger || !popup) return

    const viewport = window.visualViewport
    const padding = 8
    const gap = 6
    function positionPopup() {
      if (!trigger || !popup) return
      const anchor = trigger.getBoundingClientRect()
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportWidth = viewport?.width ?? document.documentElement.clientWidth
      const viewportHeight = viewport?.height ?? document.documentElement.clientHeight
      const viewportRight = viewportLeft + viewportWidth
      const viewportBottom = viewportTop + viewportHeight
      const leftEdge = viewportLeft + padding
      const topEdge = viewportTop + padding
      const rightEdge = viewportRight - padding
      const bottomEdge = viewportBottom - padding
      if (anchor.bottom <= viewportTop || anchor.top >= viewportBottom) {
        popup.style.visibility = 'hidden'
        return
      }
      popup.style.maxWidth = `${Math.max(0, rightEdge - leftEdge)}px`
      const width = popup.getBoundingClientRect().width
      const height = popup.scrollHeight + popup.offsetHeight - popup.clientHeight
      const belowTop = Math.max(topEdge, anchor.bottom + gap)
      const aboveBottom = Math.min(bottomEdge, anchor.top - gap)
      const below = bottomEdge - belowTop
      const above = aboveBottom - topEdge
      const openAbove = height > below && above > below
      const availableHeight = Math.max(0, openAbove ? above : below)
      const left = dateOpen ? anchor.right - width : anchor.left
      popup.style.left = `${Math.max(leftEdge, Math.min(left, rightEdge - width))}px`
      popup.style.maxHeight = `${availableHeight}px`
      popup.style.top = `${openAbove ? aboveBottom - Math.min(height, availableHeight) : belowTop}px`
      popup.style.visibility = 'visible'
    }

    positionPopup()
    popup.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(positionPopup)
    observer.observe(trigger)
    observer.observe(popup)
    window.addEventListener('resize', positionPopup)
    window.addEventListener('scroll', positionPopup, true)
    viewport?.addEventListener('resize', positionPopup)
    viewport?.addEventListener('scroll', positionPopup)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', positionPopup)
      window.removeEventListener('scroll', positionPopup, true)
      viewport?.removeEventListener('resize', positionPopup)
      viewport?.removeEventListener('scroll', positionPopup)
    }
  }, [filterOpen, dateOpen])

  function openCalendar() {
    const current=todaySL()
    setToday(current)
    setDraft(period)
    setPreset(period.from ? 'custom':'all')
    setLeftMonth(iso(monthAt(parse(period.from || current),period.from ? 0:-1)))
    setFilterOpen(false)
    setDateOpen(value=>!value)
  }
  function pick(date:string) {
    setPreset('custom')
    setDraft(old=>!old.from || old.to || date<old.from ? {from:date,to:''} : {from:old.from,to:date})
  }
  async function download(format:Format) {
    if(downloading) return
    setDownloading(format)
    setError('')
    try {
      const params=new URLSearchParams({format,filterBy:filter,q:query.trim(),from:period.from,to:period.to})
      const response=await fetch(`/api/sla-analytics/export?${params}`,{
        headers:{Authorization:`Bearer ${accessToken}`},cache:'no-store',
      })
      if(!response.ok){
        const problem=await response.json().catch(()=>null) as {error?:string}|null
        throw new Error(problem?.error || 'Unable to prepare the export.')
      }
      const url=URL.createObjectURL(await response.blob())
      const link=document.createElement('a')
      link.href=url
      link.download=`thi-human-enquiries-${todaySL()}.${format}`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(()=>URL.revokeObjectURL(url),60_000)
    }catch(cause){setError(cause instanceof Error ? cause.message:'Unable to prepare the export.')}
    finally{setDownloading(null)}
  }

  const month=leftMonth ? parse(leftMonth):null
  const invalid=Boolean((draft.from && !draft.to) || (!draft.from && draft.to) ||
    (draft.from && draft.to && (draft.from>draft.to || draft.to>today)))
  return <section className={styles.export} aria-labelledby="human-enquiry-export-heading">
    <div className={styles.heading}>
      <h2 id="human-enquiry-export-heading"><Download size={20} aria-hidden="true" /> Download human sales enquiries</h2>
      <p>Includes enquiries sent to sales, including those still waiting. Call round columns are blank for the sales team to fill in the downloaded file.</p>
    </div>
    <div className={styles.controls}>
      <div className={styles.searchControl}>
        <div className={styles.filterMenu}>
          <button ref={filterRef} type="button" className={styles.filterButton} aria-expanded={filterOpen}
            onClick={()=>{setDateOpen(false);setFilterOpen(value=>!value)}}>
            Filter by: {labels[filter]} <ChevronDown size={15} aria-hidden="true" />
          </button>
          {filterOpen && createPortal(<div ref={popupRef} className={styles.filterOptions} aria-label="Customer search field">
            {(['all','name','number'] as const).map(item=><button key={item} type="button"
              aria-pressed={filter===item} className={filter===item ? styles.selectedOption:''}
              onClick={()=>{setFilter(item);setFilterOpen(false);filterRef.current?.focus({ preventScroll: true })}}>{labels[item]}</button>)}
          </div>, document.body)}
        </div>
        <label className={styles.searchBox}><Search size={16} aria-hidden="true" />
          <span className={styles.srOnly}>Search by {labels[filter].toLowerCase()}</span>
          <input value={query} onChange={event=>setQuery(event.target.value)} maxLength={100}
            placeholder={filter==='name' ? 'Search WhatsApp username' : filter==='number' ? 'Search contact number':'Search name or number'} />
        </label>
      </div>
      <div className={styles.dateControl}>
        <button ref={dateRef} type="button" className={styles.dateButton} aria-expanded={dateOpen} onClick={openCalendar}>
          <CalendarDays size={17} aria-hidden="true" /><span>{periodText(period)}</span><ChevronDown size={15} aria-hidden="true" />
        </button>
        {dateOpen && month && createPortal(<div ref={popupRef} className={styles.picker} role="dialog" aria-label="Choose export date period">
          <div className={styles.calendarHeader}>
            <button type="button" aria-label="Previous months" onClick={()=>setLeftMonth(iso(monthAt(month,-1)))}><ChevronLeft size={19}/></button>
            <strong>Select a date period</strong>
            <button type="button" aria-label="Next months" onClick={()=>setLeftMonth(iso(monthAt(month,1)))}><ChevronRight size={19}/></button>
          </div>
          <div className={styles.months}>
            <CalendarMonth month={month} range={draft} today={today} onPick={pick}/>
            <CalendarMonth month={monthAt(month,1)} range={draft} today={today} onPick={pick}/>
          </div>
          <div className={styles.dateFields}>
            <label>Period<select value={preset} onChange={event=>{
              const value=event.target.value
              setPreset(value)
              if(value!=='custom') setDraft(presetPeriod(value,today))
            }}>
              <option value="all">All dates</option><option value="7d">Last 7 days</option>
              <option value="28d">Last 28 days</option><option value="month">This month</option>
              <option value="custom">Custom dates</option>
            </select></label>
            <label>From<input type="date" value={draft.from} max={today} onChange={event=>{
              setPreset('custom');setDraft(old=>({...old,from:event.target.value}))
            }}/></label>
            <label>To<input type="date" value={draft.to} min={draft.from || undefined} max={today} onChange={event=>{
              setPreset('custom');setDraft(old=>({...old,to:event.target.value}))
            }}/></label>
          </div>
          <p className={styles.timezone}>Dates use Sri Lanka time. The end date is included.</p>
          <div className={styles.pickerActions}>
            <button type="button" onClick={()=>{setDateOpen(false);dateRef.current?.focus({ preventScroll: true })}}>Cancel</button>
            <button type="button" disabled={invalid} onClick={()=>{setPeriod(draft);setDateOpen(false);dateRef.current?.focus({ preventScroll: true })}}>Update</button>
          </div>
        </div>, document.body)}
      </div>
      <div className={styles.buttons}>
        <button type="button" disabled={downloading!==null} onClick={()=>void download('csv')}>
          <Download size={16} aria-hidden="true" />{downloading==='csv'?'Preparing…':'CSV'}
        </button>
        <button type="button" disabled={downloading!==null} onClick={()=>void download('xlsx')}>
          <FileSpreadsheet size={16} aria-hidden="true" />{downloading==='xlsx'?'Preparing…':'Excel (.xlsx)'}
        </button>
      </div>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>
}
