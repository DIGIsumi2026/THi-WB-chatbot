import { NextResponse } from 'next/server'
import { readSupabase, requireStaff, staffRequestResponse } from '../../../lib/staff-access'

type ExportRow = { received_at: string; username: string; contact_number: string; inquiry: string }
const headers = [
  'Received date (SL)', 'WhatsApp username', 'Contact number', 'Inquiry',
  'Second call round date', 'Second call round feedback',
  'Third call round date', 'Third call round feedback',
]
const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' })
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit', hour12: false })
function day(date: Date) {
  const values = Object.fromEntries(dayParts.formatToParts(date).map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function rowsForFile(rows: ExportRow[]) {
  return rows.map(row => [
    `${day(new Date(row.received_at))} ${time.format(new Date(row.received_at))}`,
    row.username, row.contact_number, row.inquiry, '', '', '', '',
  ])
}

function safeCsvCell(value: string) {
  // Keep user-supplied names, phone numbers and messages from becoming formulas
  // when the downloaded CSV is opened in spreadsheet software.
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

function validIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams
  const format = search.get('format')
  if (format !== 'csv' && format !== 'xlsx') {
    return NextResponse.json({ error: 'Choose CSV or Excel (.xlsx).' }, { status: 400 })
  }
  const filterBy = search.get('filterBy') ?? 'all'
  const query = (search.get('q') ?? '').trim()
  const from = search.get('from') ?? ''
  const to = search.get('to') ?? ''
  if (!['all', 'name', 'number'].includes(filterBy) || query.length > 100) {
    return NextResponse.json({ error: 'Invalid customer filter.' }, { status: 400 })
  }
  if (Boolean(from) !== Boolean(to) || (from && (!validIsoDate(from) || !validIsoDate(to) || from > to))) {
    return NextResponse.json({ error: 'Select a valid date period.' }, { status: 400 })
  }

  try {
    const db = await requireStaff(request)
    const all: ExportRow[] = []
    const batch = 500
    const maxRows = 5000
    for (let offset = 0; offset <= maxRows; offset += batch) {
      const result = await readSupabase('human-enquiry-export', () => db.rpc('thi_human_enquiry_export_filtered', {
        p_filter: filterBy, p_query: query, p_from: from || null, p_to: to || null,
        p_offset: offset, p_limit: batch,
      }))
      const page = (result.data ?? []) as ExportRow[]
      all.push(...page)
      if (all.length > maxRows) {
        return NextResponse.json({ error: 'More than 5,000 enquiries match. Narrow the search or date period.' }, { status: 413 })
      }
      if (page.length < batch) break
    }

    const values = rowsForFile(all)
    const filename = `thi-human-enquiries-${day(new Date())}.${format}`
    const commonHeaders = {
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (format === 'csv') {
      const csv = '\uFEFF' + [headers, ...values].map(row => row.map(safeCsvCell).join(',')).join('\r\n') + '\r\n'
      return new Response(csv, { headers: { ...commonHeaders, 'Content-Type': 'text/csv; charset=utf-8' } })
    }

    const ExcelJS = (await import('exceljs')).default
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Human enquiries')
    sheet.columns = headers.map((header, index) => ({
      header, key: `c${index}`, width: [22, 26, 22, 64, 26, 40, 26, 40][index],
    }))
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF087A4C' } }
    sheet.views = [{ state: 'frozen', ySplit: 1 }]
    sheet.autoFilter = 'A1:H1'
    for (const row of values) {
      const added = sheet.addRow(row)
      // All columns, especially +94 phone numbers, remain literal text.
      added.eachCell({ includeEmpty: true }, cell => { cell.numFmt = '@' })
    }
    const bytes = await workbook.xlsx.writeBuffer()
    // ExcelJS types this as its own Buffer, but returns binary bytes at runtime.
    // Pass the byte view directly so an underlying Buffer offset is preserved.
    return new Response(bytes as unknown as Uint8Array<ArrayBuffer>, {
      headers: { ...commonHeaders,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    })
  } catch (error) {
    return staffRequestResponse(error, 'Could not export human sales enquiries.')
  }
}
