import { formatPaise, formatTableDisplay, isParcelLabel } from './rules.mjs'

export type ThermalPaperWidth = '80mm' | '58mm'
export type PrintTicketKind = 'kitchen' | 'receipt'

export interface PrintableOrderItem {
  itemName: string
  quantity: number
  lineTotalPaise?: number
  options?: Array<{ optionName: string }>
}

export interface PrintableOrder {
  id: string
  orderNumber: string
  orderType?: 'DINE_IN' | 'PARCEL'
  tableLabel?: string | null
  customerName?: string
  customerPhone?: string
  notes?: string
  items?: PrintableOrderItem[]
  subtotalPaise?: number
  taxPaise?: number
  chargePaise?: number
  totalPaise: number
  paidPaise: number
  refundedPaise?: number
  paymentStatus: string
  createdAt: string
  loyalty?: {
    rewardName?: string | null
    discountPaise?: number
  }
}

export interface PrinterPrefs {
  paperWidth: ThermalPaperWidth
  autoPrintKotOnAccept: boolean
  preferWebUsb: boolean
}

export interface UsbDeviceLike {
  productName?: string
  manufacturerName?: string
  serialNumber?: string
  vendorId: number
  productId: number
  opened: boolean
  configuration: {
    configurationValue: number
    interfaces: Array<{
      interfaceNumber: number
      alternates: Array<{
        interfaceClass: number
        endpoints: Array<{
          endpointNumber: number
          direction: 'in' | 'out'
          type: 'bulk' | 'interrupt' | 'isochronous'
        }>
      }>
    }>
  } | null
  open(): Promise<void>
  close(): Promise<void>
  selectConfiguration(configurationValue: number): Promise<void>
  claimInterface(interfaceNumber: number): Promise<void>
  releaseInterface?(interfaceNumber: number): Promise<void>
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ status: string }>
}

interface UsbManagerLike {
  getDevices(): Promise<UsbDeviceLike[]>
  requestDevice(options: { filters: Array<{ classCode?: number; vendorId?: number }> }): Promise<UsbDeviceLike>
}

const PREFS_KEY = 'pmz_thermal_printer_prefs_v1'
const DEFAULT_PREFS: PrinterPrefs = {
  paperWidth: '80mm',
  autoPrintKotOnAccept: false,
  preferWebUsb: false,
}

export function loadPrinterPrefs(): PrinterPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw)
    return {
      paperWidth: parsed?.paperWidth === '58mm' ? '58mm' : '80mm',
      autoPrintKotOnAccept: Boolean(parsed?.autoPrintKotOnAccept),
      preferWebUsb: Boolean(parsed?.preferWebUsb),
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrinterPrefs(prefs: PrinterPrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* ignore storage quota failures */
  }
}

function getUsbManager(): UsbManagerLike | null {
  if (typeof navigator === 'undefined') return null
  const nav = navigator as unknown as { usb?: UsbManagerLike }
  return nav.usb ?? null
}

export function isWebUsbSupported(): boolean {
  return Boolean(getUsbManager())
}

export async function getPairedUsbPrinter(): Promise<UsbDeviceLike | null> {
  const usb = getUsbManager()
  if (!usb) return null
  try {
    const devices = await usb.getDevices()
    return (
      devices.find((d) =>
        d.configuration?.interfaces.some((iface) =>
          iface.alternates.some((alt) => alt.interfaceClass === 7)
        )
      ) ||
      devices[0] ||
      null
    )
  } catch {
    return null
  }
}

export async function connectUsbPrinter(): Promise<UsbDeviceLike> {
  const usb = getUsbManager()
  if (!usb) {
    throw new Error('WebUSB is not available in this browser. Use Chrome or Edge over HTTPS.')
  }
  // Filter first by standard USB Printer Class (0x07); allow all USB devices as second option
  // in case an OEM bridge chip uses Vendor Specific class (0xFF).
  let device: UsbDeviceLike
  try {
    device = await usb.requestDevice({
      filters: [{ classCode: 7 }, { classCode: 255 }],
    })
  } catch (err) {
    if (err instanceof Error && err.name === 'NotFoundError') {
      throw new Error('No printer selected')
    }
    throw err
  }
  return device
}

function findOutEndpoint(device: UsbDeviceLike): { interfaceNumber: number; endpointNumber: number } {
  const interfaces = device.configuration?.interfaces || []
  // Prefer class 7 (Printer) bulk-out endpoint, then any bulk-out endpoint
  const ordered = [
    ...interfaces.filter((i) => i.alternates.some((a) => a.interfaceClass === 7)),
    ...interfaces.filter((i) => !i.alternates.some((a) => a.interfaceClass === 7)),
  ]
  for (const iface of ordered) {
    for (const alt of iface.alternates) {
      const ep = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk')
        || alt.endpoints.find((e) => e.direction === 'out')
      if (ep) {
        return { interfaceNumber: iface.interfaceNumber, endpointNumber: ep.endpointNumber }
      }
    }
  }
  throw new Error('Could not find a USB output endpoint on this printer')
}

export async function sendEscPosToUsb(device: UsbDeviceLike, payload: Uint8Array): Promise<void> {
  if (!device.opened) {
    await device.open()
  }
  if (!device.configuration) {
    await device.selectConfiguration(1)
  }
  const { interfaceNumber, endpointNumber } = findOutEndpoint(device)
  try {
    await device.claimInterface(interfaceNumber)
  } catch {
    throw new Error(
      'Windows/OS printer driver already holds this USB port. Use Chrome 80mm Print (works natively with your Helett driver) or switch to WinUSB for raw WebUSB.'
    )
  }

  // Send in 512-byte chunks for broad USB controller compatibility
  const CHUNK_SIZE = 512
  for (let offset = 0; offset < payload.length; offset += CHUNK_SIZE) {
    const slice = new Uint8Array(payload.subarray(offset, offset + CHUNK_SIZE))
    const res = await device.transferOut(endpointNumber, slice)
    if (res.status !== 'ok') {
      throw new Error(`USB transfer failed (${res.status})`)
    }
  }
}

function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatLocationBadge(o: PrintableOrder): string {
  if (o.orderType === 'PARCEL' || isParcelLabel(o.tableLabel)) {
    const suffix =
      o.tableLabel && !isParcelLabel(o.tableLabel) ? ` (${o.tableLabel})` : ''
    return `PARCEL / TAKEAWAY${suffix}`
  }
  return o.tableLabel
    ? formatTableDisplay(o.tableLabel).toUpperCase()
    : 'COUNTER / DINE-IN'
}

function resolveTotals(o: PrintableOrder) {
  const items = o.items || []
  const itemsSum = items.reduce((s, it) => s + (it.lineTotalPaise || 0), 0)
  const subtotalPaise =
    typeof o.subtotalPaise === 'number'
      ? o.subtotalPaise
      : itemsSum > 0
      ? itemsSum
      : o.totalPaise
  const discountPaise = o.loyalty?.discountPaise || 0
  const taxPaise = typeof o.taxPaise === 'number' ? o.taxPaise : 0
  const chargePaise = typeof o.chargePaise === 'number' ? o.chargePaise : 0
  return { subtotalPaise, discountPaise, taxPaise, chargePaise }
}

/**
 * Generates raw ESC/POS bytes compatible with 80mm / 58mm thermal printers
 * including the Helett BillQuick Lite (auto-cut command GS V 66 3 included).
 */
export function generateEscPosTicket(
  o: PrintableOrder,
  kind: PrintTicketKind,
  paperWidth: ThermalPaperWidth = '80mm'
): Uint8Array {
  const cols = paperWidth === '58mm' ? 32 : 48
  const isKitchen = kind === 'kitchen'
  const out: number[] = []
  const pushStr = (s: string) => {
    // Strip non-ASCII glyphs so thermal ROM character tables stay crisp
    const ascii = s.replace(/₹/g, 'Rs.').replace(/[^\x20-\x7E\n]/g, ' ')
    for (let i = 0; i < ascii.length; i++) {
      out.push(ascii.charCodeAt(i))
    }
  }
  const line = (s = '') => pushStr(`${s}\n`)
  const rule = (ch = '-') => line(ch.repeat(cols))
  const row = (left: string, right: string) => {
    const cleanLeft = left.replace(/₹/g, 'Rs.').replace(/[^\x20-\x7E]/g, ' ')
    const cleanRight = right.replace(/₹/g, 'Rs.').replace(/[^\x20-\x7E]/g, ' ')
    const maxLeft = Math.max(8, cols - cleanRight.length - 1)
    const truncLeft =
      cleanLeft.length > maxLeft ? `${cleanLeft.slice(0, maxLeft - 1)}.` : cleanLeft
    const spaces = Math.max(1, cols - truncLeft.length - cleanRight.length)
    line(`${truncLeft}${' '.repeat(spaces)}${cleanRight}`)
  }
  const moneyAscii = (paise: number) => `Rs.${(paise / 100).toFixed(2)}`

  // ESC @ (Reset printer)
  out.push(0x1b, 0x40)
  // Center align + bold double height store name
  out.push(0x1b, 0x61, 0x01)
  out.push(0x1b, 0x45, 0x01)
  out.push(0x1d, 0x21, 0x11)
  line('PM ZAIKA RESTAURANT')
  out.push(0x1d, 0x21, 0x00)
  out.push(0x1b, 0x45, 0x00)

  if (!isKitchen) {
    line('Shersha Road, Gur Ki Mandi, Patna')
  }
  out.push(0x1b, 0x45, 0x01)
  line(isKitchen ? '** KITCHEN ORDER TICKET (KOT) **' : '** CUSTOMER RECEIPT **')
  line(o.orderNumber)
  out.push(0x1b, 0x45, 0x00)
  line(
    new Date(o.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
  )

  // Inverted black/white highlight bar for Table / Parcel
  out.push(0x1d, 0x42, 0x01)
  out.push(0x1b, 0x45, 0x01)
  line(`  ${formatLocationBadge(o)}  `)
  out.push(0x1b, 0x45, 0x00)
  out.push(0x1d, 0x42, 0x00)

  // Left align details
  out.push(0x1b, 0x61, 0x00)
  if (o.customerName) line(`Guest: ${o.customerName}`)
  if (!isKitchen && o.customerPhone) line(`Phone: ${o.customerPhone}`)
  rule('-')

  for (const it of o.items || []) {
    const label = `${Number(it.quantity) || 0} x ${it.itemName}`
    if (isKitchen) {
      out.push(0x1b, 0x45, 0x01)
      line(label)
      out.push(0x1b, 0x45, 0x00)
    } else {
      const priceText =
        it.lineTotalPaise === 0
          ? 'FREE'
          : typeof it.lineTotalPaise === 'number'
          ? moneyAscii(it.lineTotalPaise)
          : ''
      row(label, priceText)
    }
    if (it.options && it.options.length > 0) {
      line(`  + ${it.options.map((x) => x.optionName).join(', ')}`)
    }
  }

  rule('-')

  if (o.notes) {
    out.push(0x1b, 0x45, 0x01)
    line(`CHEF NOTE: ${o.notes}`)
    out.push(0x1b, 0x45, 0x00)
    rule('-')
  }

  if (!isKitchen) {
    const { subtotalPaise, discountPaise, taxPaise, chargePaise } = resolveTotals(o)
    row('Subtotal', moneyAscii(subtotalPaise))
    if (discountPaise > 0) {
      row(o.loyalty?.rewardName ? `Reward (${o.loyalty.rewardName})` : 'Discount', `-${moneyAscii(discountPaise)}`)
    }
    if (taxPaise > 0) row('GST', moneyAscii(taxPaise))
    if (chargePaise > 0) row('Charges', moneyAscii(chargePaise))
    rule('=')
    out.push(0x1b, 0x45, 0x01)
    out.push(0x1d, 0x21, 0x01)
    row('GRAND TOTAL', moneyAscii(o.totalPaise))
    out.push(0x1d, 0x21, 0x00)
    out.push(0x1b, 0x45, 0x00)
    row(
      'Payment',
      o.paymentStatus === 'PAID'
        ? 'PAID'
        : `DUE ${moneyAscii(Math.max(0, o.totalPaise - (o.paidPaise || 0)))}`
    )
    rule('-')
    out.push(0x1b, 0x61, 0x01)
    line('Thank you for dining at PM Zaika!')
  } else {
    out.push(0x1b, 0x61, 0x01)
    out.push(0x1b, 0x45, 0x01)
    line('[ END OF KITCHEN TICKET ]')
    out.push(0x1b, 0x45, 0x00)
  }

  // Feed 4 lines before triggering autocut
  line('')
  line('')
  line('')
  line('')
  // GS V 66 3 — feed & partial auto-cut (standard across Helett / POS-80 printers)
  out.push(0x1d, 0x56, 0x42, 0x03)

  return new Uint8Array(out)
}

export function buildThermalPrintHtml(
  o: PrintableOrder,
  kind: PrintTicketKind,
  paperWidth: ThermalPaperWidth = '80mm'
): string {
  const isKitchen = kind === 'kitchen'
  const is58 = paperWidth === '58mm'
  const pageSize = is58 ? '58mm auto' : '80mm auto'
  const printableWidth = is58 ? '48mm' : '72mm'
  const { subtotalPaise, discountPaise, taxPaise, chargePaise } = resolveTotals(o)

  const itemsHtml = (o.items || [])
    .map((it) => {
      const opts =
        it.options && it.options.length
          ? `<div style="font-size:10.5px;color:#333;padding-left:10px;font-style:italic;">+ ${it.options
              .map((x) => escapeHtml(x.optionName))
              .join(', ')}</div>`
          : ''
      const priceCol =
        !isKitchen && typeof it.lineTotalPaise === 'number'
          ? `<span style="white-space:nowrap;">${
              it.lineTotalPaise === 0 ? 'FREE' : formatPaise(it.lineTotalPaise)
            }</span>`
          : ''
      return `
        <div style="margin-bottom:5px;">
          <div style="display:flex;justify-content:space-between;gap:8px;font-weight:bold;font-size:${
            isKitchen ? '13.5px' : '11.5px'
          };">
            <span style="flex:1;word-break:break-word;">${Number(it.quantity) || 0} &times; ${escapeHtml(
              it.itemName
            )}</span>
            ${priceCol}
          </div>
          ${opts}
        </div>
      `
    })
    .join('')

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${isKitchen ? 'KOT' : 'Receipt'} - ${escapeHtml(o.orderNumber)}</title>
    <style>
      @page { margin: 0; size: ${pageSize}; }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        background: #fff;
        color: #000;
        width: ${printableWidth};
        font-family: 'Courier New', Courier, monospace, system-ui;
        font-size: 11.5px;
        line-height: 1.32;
      }
      body { padding: 3mm 2mm 6mm; }
      .center { text-align: center; }
      .divider { border-top: 1px dashed #000; margin: 6px 0; }
      .bold { font-weight: bold; }
      .table-badge {
        border: 2px solid #000;
        padding: 4px 6px;
        margin: 6px 0;
        font-size: ${isKitchen ? '15px' : '13px'};
        font-weight: 900;
        text-align: center;
        letter-spacing: 0.6px;
      }
      .row { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; }
    </style>
  </head>
  <body>
    <div class="center">
      <h2 style="margin:0;font-size:15px;letter-spacing:0.6px;font-weight:900;">PM ZAIKA RESTAURANT</h2>
      ${
        !isKitchen
          ? `<div style="font-size:9px;color:#222;margin-top:2px;">Shersha Road, Gur Ki Mandi, Infront of Bank of India, Patna - 800007</div>`
          : ''
      }
      <div style="font-size:10px;font-weight:bold;text-transform:uppercase;margin-top:3px;">
        ${isKitchen ? '★ KITCHEN ORDER TICKET (KOT) ★' : '★ CUSTOMER TAX INVOICE ★'}
      </div>
      <div style="font-size:13px;font-weight:bold;margin-top:3px;">${escapeHtml(o.orderNumber)}</div>
      <div style="font-size:9.5px;color:#222;">${escapeHtml(
        new Date(o.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
      )}</div>
    </div>

    <div class="table-badge">${escapeHtml(formatLocationBadge(o))}</div>

    <div style="font-size:11px;">
      <div><strong>Guest:</strong> ${escapeHtml(o.customerName || 'Walk-in Guest')}</div>
      ${
        !isKitchen && o.customerPhone
          ? `<div><strong>Phone:</strong> ${escapeHtml(o.customerPhone)}</div>`
          : ''
      }
    </div>

    <div class="divider"></div>
    <div style="margin: 4px 0;">${itemsHtml}</div>
    <div class="divider"></div>

    ${
      o.notes
        ? `<div style="border:1px solid #000;padding:4px 5px;margin:5px 0;font-size:11px;"><strong>CHEF NOTE:</strong> ${escapeHtml(
            o.notes
          )}</div>`
        : ''
    }

    ${
      !isKitchen
        ? `
      <div style="font-size:11px;margin-top:4px;">
        <div class="row"><span>Subtotal</span><span>${formatPaise(subtotalPaise)}</span></div>
        ${
          discountPaise > 0
            ? `<div class="row"><span>${escapeHtml(
                o.loyalty?.rewardName || 'Loyalty Discount'
              )}</span><span>-${formatPaise(discountPaise)}</span></div>`
            : ''
        }
        ${taxPaise > 0 ? `<div class="row"><span>GST</span><span>${formatPaise(taxPaise)}</span></div>` : ''}
        ${
          chargePaise > 0
            ? `<div class="row"><span>Charges</span><span>${formatPaise(chargePaise)}</span></div>`
            : ''
        }
        <div class="divider"></div>
        <div class="row bold" style="font-size:13.5px;"><span>GRAND TOTAL</span><span>${formatPaise(
          o.totalPaise
        )}</span></div>
        <div class="row" style="font-size:10px;margin-top:3px;">
          <span>Payment:</span>
          <span class="bold">${
            o.paymentStatus === 'PAID'
              ? 'PAID'
              : `DUE (${formatPaise(Math.max(0, o.totalPaise - (o.paidPaise || 0)))})`
          }</span>
        </div>
      </div>
      <div class="divider"></div>
      <div class="center" style="font-size:9.5px;margin-top:6px;">
        Thank you for dining with PM Zaika Restaurant!<br/>
        Scan table QR to leave feedback.
      </div>
    `
        : `<div class="center" style="font-size:10px;margin-top:6px;font-weight:bold;">[ END OF KITCHEN TICKET ]</div>`
    }
  </body>
</html>`
}

/**
 * Zero-popup hidden-iframe thermal print. Never blocked by browser popup blockers
 * and keeps the cashier right in the Orders queue.
 */
export function printHtmlThermal(html: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return

  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  iframe.style.opacity = '0'
  iframe.style.pointerEvents = 'none'
  iframe.setAttribute('aria-hidden', 'true')
  document.body.appendChild(iframe)

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    try {
      iframe.parentNode?.removeChild(iframe)
    } catch {
      /* ignore */
    }
  }

  const safetyTimer = window.setTimeout(cleanup, 60_000)

  const doc = iframe.contentDocument || iframe.contentWindow?.document
  const win = iframe.contentWindow
  if (!doc || !win) {
    cleanup()
    window.clearTimeout(safetyTimer)
    return
  }

  doc.open()
  doc.write(html)
  doc.close()

  let printed = false
  const triggerPrint = () => {
    if (printed) return
    printed = true
    try {
      win.addEventListener('afterprint', () => {
        window.clearTimeout(safetyTimer)
        cleanup()
      })
      win.focus()
      win.print()
    } catch {
      window.clearTimeout(safetyTimer)
      cleanup()
    }
  }

  window.setTimeout(triggerPrint, 80)
}

export async function smartPrintTicket(
  order: PrintableOrder,
  kind: PrintTicketKind,
  prefs: PrinterPrefs,
  usbDevice?: UsbDeviceLike | null
): Promise<{ mode: 'usb' | 'browser'; warning?: string }> {
  if (prefs.preferWebUsb && usbDevice) {
    try {
      const bytes = generateEscPosTicket(order, kind, prefs.paperWidth)
      await sendEscPosToUsb(usbDevice, bytes)
      return { mode: 'usb' }
    } catch (err) {
      const html = buildThermalPrintHtml(order, kind, prefs.paperWidth)
      printHtmlThermal(html)
      return {
        mode: 'browser',
        warning:
          err instanceof Error
            ? `${err.message} Opened browser print instead.`
            : 'USB print unavailable — opened browser print instead.',
      }
    }
  }

  const html = buildThermalPrintHtml(order, kind, prefs.paperWidth)
  printHtmlThermal(html)
  return { mode: 'browser' }
}

export function createSampleOrder(): PrintableOrder {
  return {
    id: 'test-print',
    orderNumber: 'TEST-0001',
    orderType: 'DINE_IN',
    tableLabel: 'Table 04',
    customerName: 'Counter Test',
    customerPhone: '7488260572',
    notes: '80mm printer alignment check',
    items: [
      { itemName: 'Chicken Biryani', quantity: 2, lineTotalPaise: 34000 },
      { itemName: 'Butter Naan', quantity: 4, lineTotalPaise: 16000 },
    ],
    subtotalPaise: 50000,
    taxPaise: 2500,
    chargePaise: 0,
    totalPaise: 52500,
    paidPaise: 52500,
    paymentStatus: 'PAID',
    createdAt: new Date().toISOString(),
  }
}
