'use client'

import { useState } from 'react'
import { Download, FileSpreadsheet, Search } from 'lucide-react'
import styles from './HumanInquiryExport.module.css'

type Format = 'csv' | 'xlsx'

export default function HumanInquiryExport({ accessToken }: { accessToken: string }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [downloading, setDownloading] = useState<Format | null>(null)
  const [error, setError] = useState('')

  async function download(format: Format) {
    if (downloading) return
    setDownloading(format)
    setError('')
    try {
      const query = new URLSearchParams({ format, name: name.trim(), phone: phone.trim() })
      const response = await fetch(`/api/sla-analytics/export?${query}`, {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      })
      if (!response.ok) {
        const problem = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(problem?.error || 'Unable to prepare the export.')
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `thi-human-enquiries-${new Date().toISOString().slice(0, 10)}.${format}`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to prepare the export.')
    } finally {
      setDownloading(null)
    }
  }

  return <section className={styles.export} aria-labelledby="human-enquiry-export-heading">
    <div className={styles.heading}>
      <div>
        <h2 id="human-enquiry-export-heading"><Download size={20} aria-hidden="true" /> Download human sales enquiries</h2>
        <p>Includes enquiries sent to sales, including those still waiting. Call round columns are blank for the sales team to fill in the downloaded file.</p>
      </div>
    </div>
    <div className={styles.controls}>
      <label className={styles.filter}><span>WhatsApp username</span>
        <span className={styles.input}><Search size={16} aria-hidden="true" />
          <input value={name} onChange={event => setName(event.target.value)} maxLength={100}
            placeholder="Filter by customer name" /></span>
      </label>
      <label className={styles.filter}><span>Contact number</span>
        <span className={styles.input}><Search size={16} aria-hidden="true" />
          <input value={phone} onChange={event => setPhone(event.target.value)} maxLength={40}
            placeholder="Filter by phone number" inputMode="tel" /></span>
      </label>
      <div className={styles.buttons}>
        <button type="button" disabled={downloading !== null} onClick={() => void download('csv')}>
          <Download size={16} aria-hidden="true" /> {downloading === 'csv' ? 'Preparing…' : 'CSV'}
        </button>
        <button type="button" disabled={downloading !== null} onClick={() => void download('xlsx')}>
          <FileSpreadsheet size={16} aria-hidden="true" /> {downloading === 'xlsx' ? 'Preparing…' : 'Excel (.xlsx)'}
        </button>
      </div>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>
}
