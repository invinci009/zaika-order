import { formatPaise, formatTableDisplay, isParcelLabel } from './rules.mjs'

export type ThermalPaperWidth = 'auto' | '58mm' | '76mm' | '80mm' | 'a4'
export type PrintTicketKind = 'kitchen' | 'receipt'
export type AutoPrintTrigger = 'off' | 'on_arrive' | 'on_accept'
export type AutoPrintWhat = 'kitchen' | 'receipt' | 'both'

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
  coupon?: {
    code: string
    title?: string
    discountPaise: number
  } | null
  loyalty?: {
    rewardName?: string | null
    discountPaise?: number
  } | null
}

export interface PrinterPrefs {
  paperWidth: ThermalPaperWidth
  autoPrintTrigger: AutoPrintTrigger
  autoPrintWhat: AutoPrintWhat
  /** Epoch ms when 'on_arrive' was activated (used to catch up recent orders across quick reloads) */
  autoPrintEnabledAt: number
  /** Acquire Screen Wake Lock while Auto-Print is active */
  keepAwake: boolean
  /** Backwards-compatible flag kept synced with autoPrintTrigger === 'on_accept' */
  autoPrintKotOnAccept: boolean
  preferWebUsb: boolean
}

export interface PrintHistoryEntry {
  id: string
  order: PrintableOrder
  kinds: PrintTicketKind[]
  mode: 'usb' | 'browser'
  status: 'ok' | 'warning' | 'error'
  message: string
  at: number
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
const PREFS_AUTO_MIGRATE_KEY = 'pmz_paper_auto_v2'
const AUTOPRINTED_KEY = 'pmz_autoprinted_ids_v1'
const LEADER_KEY = 'pmz_autoprint_leader_v1'
export const PRINTER_PREFS_EVENT = 'pmz-printer-prefs-change'

const DEFAULT_PREFS: PrinterPrefs = {
  paperWidth: 'auto',
  autoPrintTrigger: 'off',
  autoPrintWhat: 'kitchen',
  autoPrintEnabledAt: 0,
  keepAwake: true,
  autoPrintKotOnAccept: false,
  preferWebUsb: false,
}

const memoryAutoPrintedIds = new Set<string>()
let cachedPrefsRaw: string | null = null
let cachedPrefsSnapshot: PrinterPrefs = DEFAULT_PREFS

function normalizePrinterPrefs(parsed: unknown): PrinterPrefs {
  const rec = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>
  const rawTrigger = rec.autoPrintTrigger
  let autoPrintTrigger: AutoPrintTrigger = 'off'
  if (rawTrigger === 'on_arrive' || rawTrigger === 'on_accept' || rawTrigger === 'off') {
    autoPrintTrigger = rawTrigger
  } else if (rec.autoPrintKotOnAccept === true) {
    autoPrintTrigger = 'on_accept'
  }
  const rawWhat = rec.autoPrintWhat
  const autoPrintWhat: AutoPrintWhat =
    rawWhat === 'receipt' || rawWhat === 'both' || rawWhat === 'kitchen' ? rawWhat : 'kitchen'
  const rawEnabledAt = typeof rec.autoPrintEnabledAt === 'number' && Number.isFinite(rec.autoPrintEnabledAt)
    ? rec.autoPrintEnabledAt
    : 0
  const rawWidth = rec.paperWidth
  const paperWidth: ThermalPaperWidth =
    rawWidth === 'auto' || rawWidth === '58mm' || rawWidth === '76mm' || rawWidth === '80mm' || rawWidth === 'a4'
      ? rawWidth
      : 'auto'
  return {
    paperWidth,
    autoPrintTrigger,
    autoPrintWhat,
    autoPrintEnabledAt:
      autoPrintTrigger === 'on_arrive' ? rawEnabledAt || Date.now() : 0,
    keepAwake: rec.keepAwake === false ? false : true,
    autoPrintKotOnAccept: autoPrintTrigger === 'on_accept',
    preferWebUsb: Boolean(rec.preferWebUsb),
  }
}

export function loadPrinterPrefs(): PrinterPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    let parsed = JSON.parse(raw)
    if (!window.localStorage.getItem(PREFS_AUTO_MIGRATE_KEY)) {
      window.localStorage.setItem(PREFS_AUTO_MIGRATE_KEY, '1')
      if (parsed && typeof parsed === 'object' && parsed.paperWidth === '80mm') {
        parsed = { ...parsed, paperWidth: 'auto' }
        const migratedJson = JSON.stringify(normalizePrinterPrefs(parsed))
        window.localStorage.setItem(PREFS_KEY, migratedJson)
        cachedPrefsRaw = migratedJson
        cachedPrefsSnapshot = normalizePrinterPrefs(parsed)
        return cachedPrefsSnapshot
      }
    }
    if (raw === cachedPrefsRaw) return cachedPrefsSnapshot
    cachedPrefsRaw = raw
    cachedPrefsSnapshot = normalizePrinterPrefs(parsed)
    return cachedPrefsSnapshot
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrinterPrefs(prefs: PrinterPrefs): void {
  if (typeof window === 'undefined') return
  const normalized = normalizePrinterPrefs({
    ...prefs,
    autoPrintEnabledAt:
      prefs.autoPrintTrigger === 'on_arrive'
        ? prefs.autoPrintEnabledAt || Date.now()
        : 0,
    autoPrintKotOnAccept: prefs.autoPrintTrigger === 'on_accept',
  })
  try {
    const json = JSON.stringify(normalized)
    cachedPrefsRaw = json
    cachedPrefsSnapshot = normalized
    window.localStorage.setItem(PREFS_KEY, json)
  } catch {
    /* ignore storage quota failures */
  }
  window.dispatchEvent(new Event(PRINTER_PREFS_EVENT))
}

let tabInstanceId: string | null = null
export function getAutoPrintTabId(): string {
  if (tabInstanceId) return tabInstanceId
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    tabInstanceId = crypto.randomUUID()
  } else {
    tabInstanceId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
  return tabInstanceId
}

/**
 * Coordinates multi-tab auto-printing on the same browser profile so only ONE open
 * dashboard tab acts as the print leader while handing off smoothly if closed.
 */
export function tryClaimAutoPrintLeader(tabId: string, leaseMs = 12_000): boolean {
  if (typeof window === 'undefined') return true
  try {
    const now = Date.now()
    const raw = window.localStorage.getItem(LEADER_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { tabId?: string; expiresAt?: number }
      if (parsed.tabId && parsed.tabId !== tabId && (parsed.expiresAt || 0) > now) {
        return false
      }
    }
    window.localStorage.setItem(LEADER_KEY, JSON.stringify({ tabId, expiresAt: now + leaseMs }))
    const verify = window.localStorage.getItem(LEADER_KEY)
    if (!verify) return true
    const verified = JSON.parse(verify) as { tabId?: string }
    return verified.tabId === tabId
  } catch {
    return true
  }
}

export function releaseAutoPrintLeader(tabId: string): void {
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(LEADER_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as { tabId?: string }
    if (parsed.tabId === tabId) {
      window.localStorage.removeItem(LEADER_KEY)
    }
  } catch {
    /* ignore */
  }
}

export function subscribeUsbDeviceChanges(onChange: () => void): () => void {
  if (typeof navigator === 'undefined') return () => {}
  const usb = (navigator as unknown as {
    usb?: {
      addEventListener?: (t: string, cb: () => void) => void
      removeEventListener?: (t: string, cb: () => void) => void
    }
  }).usb
  if (!usb?.addEventListener || !usb?.removeEventListener) return () => {}
  usb.addEventListener('connect', onChange)
  usb.addEventListener('disconnect', onChange)
  return () => {
    usb.removeEventListener?.('connect', onChange)
    usb.removeEventListener?.('disconnect', onChange)
  }
}

export function subscribePrinterPrefs(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (ev: StorageEvent) => {
    if (!ev.key || ev.key === PREFS_KEY) callback()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(PRINTER_PREFS_EVENT, callback)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(PRINTER_PREFS_EVENT, callback)
  }
}

export function hasAutoPrintedOrder(orderId: string): boolean {
  if (!orderId) return true
  if (memoryAutoPrintedIds.has(orderId)) return true
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(AUTOPRINTED_KEY)
    if (!raw) return false
    const list = JSON.parse(raw)
    if (Array.isArray(list) && list.includes(orderId)) {
      memoryAutoPrintedIds.add(orderId)
      return true
    }
  } catch {
    /* ignore storage read errors */
  }
  return false
}

export function markAutoPrintedOrder(orderId: string): void {
  if (!orderId) return
  memoryAutoPrintedIds.add(orderId)
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(AUTOPRINTED_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    const next = Array.isArray(parsed)
      ? [...parsed.filter((id): id is string => typeof id === 'string' && id !== orderId), orderId].slice(-250)
      : [orderId]
    window.localStorage.setItem(AUTOPRINTED_KEY, JSON.stringify(next))
  } catch {
    /* ignore storage write errors */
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
  const couponDiscountPaise = o.coupon?.discountPaise || 0
  const discountPaise = o.loyalty?.discountPaise || 0
  const taxPaise = typeof o.taxPaise === 'number' ? o.taxPaise : 0
  const chargePaise = typeof o.chargePaise === 'number' ? o.chargePaise : 0
  return { subtotalPaise, couponDiscountPaise, discountPaise, taxPaise, chargePaise }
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
  const cols = paperWidth === '58mm' ? 32 : paperWidth === '76mm' ? 42 : 48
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
    const { subtotalPaise, couponDiscountPaise, discountPaise, taxPaise, chargePaise } = resolveTotals(o)
    row('Subtotal', moneyAscii(subtotalPaise))
    if (couponDiscountPaise > 0) {
      row(`Coupon (${o.coupon?.code || 'PROMO'})`, `-${moneyAscii(couponDiscountPaise)}`)
    }
    if (discountPaise > 0) {
      row(o.loyalty?.rewardName ? `Reward (${o.loyalty.rewardName})` : 'Loyalty Credit', `-${moneyAscii(discountPaise)}`)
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

function resolvePageLayout(paperWidth: ThermalPaperWidth) {
  if (paperWidth === '58mm') {
    return { pageSize: '58mm auto', pageMargin: '0', maxWidth: '48mm', is58: true, isA4: false }
  }
  if (paperWidth === '76mm') {
    return { pageSize: '76mm auto', pageMargin: '0', maxWidth: '68mm', is58: false, isA4: false }
  }
  if (paperWidth === 'a4') {
    return { pageSize: 'A4', pageMargin: '12mm', maxWidth: '140mm', is58: false, isA4: true }
  }
  if (paperWidth === 'auto') {
    return { pageSize: 'auto', pageMargin: '0', maxWidth: '72mm', is58: false, isA4: false }
  }
  return { pageSize: '80mm auto', pageMargin: '0', maxWidth: '72mm', is58: false, isA4: false }
}

export function buildThermalPrintHtml(
  o: PrintableOrder,
  kind: PrintTicketKind,
  paperWidth: ThermalPaperWidth = '80mm'
): string {
  const isKitchen = kind === 'kitchen'
  const { pageSize, pageMargin, maxWidth, is58, isA4 } = resolvePageLayout(paperWidth)
  const { subtotalPaise, couponDiscountPaise, discountPaise, taxPaise, chargePaise } = resolveTotals(o)

  const itemsHtml = (o.items || [])
    .map((it) => {
      const opts =
        it.options && it.options.length
          ? `<div style="font-size:${is58 ? '10.5px' : '11px'};color:#000;font-weight:700;padding-left:10px;">+ ${it.options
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
        <div class="item-row" style="margin-bottom:5px;">
          <div style="display:flex;justify-content:space-between;gap:8px;font-weight:700;font-size:${
            isKitchen ? (is58 ? '13px' : '14.5px') : (is58 ? '11.5px' : '12px')
          };">
            <span style="flex:1;min-width:0;word-break:break-word;">${Number(it.quantity) || 0} &times; ${escapeHtml(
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
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${isKitchen ? 'KOT' : 'Receipt'} - ${escapeHtml(o.orderNumber)}</title>
    <style>
      @page { margin: ${pageMargin}; size: ${pageSize}; }
      @media print {
        html, body {
          height: auto !important;
          min-height: 0 !important;
          overflow: visible !important;
        }
      }
      * {
        box-sizing: border-box;
        color: #000;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      html {
        margin: 0;
        padding: 0;
        background: #fff;
        width: 100%;
      }
      body {
        margin: 0 auto;
        padding: ${isA4 ? '8mm 10mm' : '1.5mm 3mm 2mm 1.5mm'};
        background: #fff;
        color: #000;
        width: 100%;
        max-width: ${maxWidth};
        font-family: 'Verdana', 'Tahoma', 'Segoe UI', Arial, sans-serif;
        font-variant-numeric: tabular-nums;
        font-size: ${is58 ? '11px' : isA4 ? '13px' : '11.5px'};
        font-weight: 600;
        line-height: 1.35;
        ${isA4 ? 'border: 1.5px solid #000;' : ''}
      }
      .center { text-align: center; }
      .divider { border-top: 2px dashed #000; margin: 5px 0; }
      .bold { font-weight: 900; }
      .item-row, .totals-block { break-inside: avoid; page-break-inside: avoid; }
      .table-badge {
        border: 2px solid #000;
        padding: 4px 5px;
        margin: 5px 0;
        width: 100%;
        font-size: ${isKitchen ? (is58 ? '12.5px' : '14px') : (is58 ? '11.5px' : '13px')};
        font-weight: 900;
        text-align: center;
        letter-spacing: 0.4px;
        word-break: break-word;
      }
      .row { display: flex; justify-content: space-between; gap: 5px; margin: 2px 0; }
      .row > span:first-child { min-width: 0; word-break: break-word; }
      .row > span:last-child { white-space: nowrap; flex-shrink: 0; }
      @media (max-width: 60mm) {
        body { font-size: 10px; padding: 1.5mm 2.5mm 2mm 1mm; }
        .table-badge { font-size: 11.5px; padding: 3px 4px; letter-spacing: 0.2px; }
        h2 { font-size: 12px !important; letter-spacing: 0.2px !important; }
      }
      @media (min-width: 120mm) {
        body { max-width: 140mm; font-size: 13px; padding: 8mm 10mm; border: 1.5px solid #000; }
      }
    </style>
  </head>
  <body>
    <div class="center">
      <h2 style="margin:0;font-size:${is58 ? '12.5px' : '14px'};letter-spacing:0.3px;font-weight:900;">PM ZAIKA RESTAURANT</h2>
      ${
        !isKitchen
          ? `<div style="font-size:${is58 ? '10px' : '10.5px'};color:#000;font-weight:700;margin-top:2px;">Shersha Road, Gur Ki Mandi, Infront of Bank of India, Patna - 800007</div>`
          : ''
      }
      <div style="font-size:${is58 ? '10px' : '11px'};font-weight:900;text-transform:uppercase;margin-top:3px;">
        ${isKitchen ? '★ KITCHEN ORDER TICKET (KOT) ★' : taxPaise > 0 ? '★ CUSTOMER TAX INVOICE ★' : '★ CUSTOMER BILL ★'}
      </div>
      <div style="font-size:${is58 ? '13px' : '14px'};font-weight:900;margin-top:3px;">${escapeHtml(o.orderNumber)}</div>
      <div style="font-size:${is58 ? '10px' : '10.5px'};color:#000;font-weight:700;">${escapeHtml(
        new Date(o.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
      )}</div>
    </div>

    <div class="table-badge">${escapeHtml(formatLocationBadge(o))}</div>

    <div style="font-size:${is58 ? '11.5px' : '12px'};font-weight:700;">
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
        ? `<div class="totals-block" style="border:2px solid #000;padding:4px 5px;margin:5px 0;font-size:${is58 ? '11.5px' : '12px'};font-weight:700;white-space:pre-wrap;word-break:break-word;"><strong>CHEF NOTE:</strong> ${escapeHtml(
            o.notes
          )}</div>`
        : ''
    }

    ${
      !isKitchen
        ? `
      <div class="totals-block" style="font-size:${is58 ? '11px' : '11.5px'};font-weight:700;margin-top:4px;">
        <div class="row"><span>Subtotal</span><span>${formatPaise(subtotalPaise)}</span></div>
        ${
          couponDiscountPaise > 0
            ? `<div class="row"><span>Coupon (${escapeHtml(o.coupon?.code || 'PROMO')})</span><span>-${formatPaise(
                couponDiscountPaise
              )}</span></div>`
            : ''
        }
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
        <div class="row bold" style="font-size:${is58 ? '12px' : '13px'};"><span style="white-space:nowrap;">GRAND TOTAL</span><span>${formatPaise(
          o.totalPaise
        )}</span></div>
        <div class="row" style="font-size:${is58 ? '10px' : '11px'};margin-top:3px;">
          <span>Payment:</span>
          <span class="bold">${
            o.paymentStatus === 'PAID'
              ? 'PAID'
              : `DUE (${formatPaise(Math.max(0, o.totalPaise - (o.paidPaise || 0)))})`
          }</span>
        </div>
      </div>
      <div class="divider"></div>
      <div class="center" style="font-size:${is58 ? '9.5px' : '10.5px'};font-weight:700;margin-top:6px;">
        Thank you for dining with PM Zaika Restaurant!<br/>
        Scan table QR to leave feedback.
      </div>
    `
        : `<div class="center" style="font-size:${is58 ? '9.5px' : '10.5px'};margin-top:6px;font-weight:900;">[ END OF KITCHEN TICKET ]</div>`
    }
    ${isA4 ? '' : '<div style="padding-top:15mm;text-align:center;font-size:7px;line-height:1;">. . .</div>'}
  </body>
</html>`
}

/**
 * Zero-popup hidden-iframe thermal print. Never blocked by browser popup blockers
 * and keeps the cashier right in the Orders queue.
 */
export function getDefaultPrinterPrefs(): PrinterPrefs {
  return DEFAULT_PREFS
}

let printQueueChain: Promise<void> = Promise.resolve()

function enqueuePrintTask<T>(task: () => Promise<T>): Promise<T> {
  const next = printQueueChain.then(task, task)
  printQueueChain = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

/**
 * Zero-popup hidden-iframe thermal print. Never blocked by browser popup blockers
 * and keeps the cashier right in the Orders queue. Returns a Promise that settles
 * after the print job finishes so queued tickets never collide in Chrome.
 */
export function printHtmlThermal(html: string): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.resolve()
  }

  return new Promise<void>((resolve) => {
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

    let settled = false
    let mql: MediaQueryList | null = null
    let mqlHandler: ((e: MediaQueryListEvent) => void) | null = null

    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(safetyTimer)
      window.clearTimeout(fallbackTriggerTimer)
      if (mql && mqlHandler) {
        try {
          mql.removeEventListener('change', mqlHandler)
        } catch {
          /* ignore */
        }
      }
      window.setTimeout(() => {
        try {
          iframe.parentNode?.removeChild(iframe)
        } catch {
          /* ignore */
        }
        resolve()
      }, 240)
    }

    const safetyTimer = window.setTimeout(finish, 15_000)
    let fallbackTriggerTimer = 0

    const doc = iframe.contentDocument || iframe.contentWindow?.document
    const win = iframe.contentWindow
    if (!doc || !win) {
      finish()
      return
    }

    let printed = false
    const triggerPrint = () => {
      if (printed || settled) return
      printed = true
      window.clearTimeout(fallbackTriggerTimer)
      try {
        win.addEventListener('afterprint', finish, { once: true })
        if (typeof win.matchMedia === 'function') {
          mql = win.matchMedia('print')
          mqlHandler = (e: MediaQueryListEvent) => {
            if (!e.matches) finish()
          }
          mql.addEventListener('change', mqlHandler)
        }
        win.focus()
        win.print()
      } catch {
        finish()
      }
    }

    iframe.onload = () => {
      win.requestAnimationFrame(() => triggerPrint())
    }

    doc.open()
    doc.write(html)
    doc.close()

    // Fallback in case document.close() completed synchronously without firing onload
    fallbackTriggerTimer = window.setTimeout(triggerPrint, 200)
  })
}

async function executeSinglePrint(
  order: PrintableOrder,
  kind: PrintTicketKind,
  prefs: PrinterPrefs,
  usbDevice?: UsbDeviceLike | null
): Promise<{ mode: 'usb' | 'browser'; warning?: string }> {
  const activeUsb =
    usbDevice !== undefined
      ? usbDevice
      : prefs.preferWebUsb
      ? await getPairedUsbPrinter()
      : null

  if (prefs.preferWebUsb && activeUsb) {
    try {
      const bytes = generateEscPosTicket(order, kind, prefs.paperWidth)
      await sendEscPosToUsb(activeUsb, bytes)
      // Brief pause after hardware auto-cut before the next queued ticket starts
      await new Promise((r) => setTimeout(r, 220))
      return { mode: 'usb' }
    } catch (err) {
      const html = buildThermalPrintHtml(order, kind, prefs.paperWidth)
      await printHtmlThermal(html)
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
  await printHtmlThermal(html)
  return { mode: 'browser' }
}

export function smartPrintTicket(
  order: PrintableOrder,
  kind: PrintTicketKind,
  prefs: PrinterPrefs,
  usbDevice?: UsbDeviceLike | null
): Promise<{ mode: 'usb' | 'browser'; warning?: string }> {
  return enqueuePrintTask(() => executeSinglePrint(order, kind, prefs, usbDevice))
}

export function getTicketKindsForAuto(what: AutoPrintWhat): PrintTicketKind[] {
  if (what === 'both') return ['kitchen', 'receipt']
  if (what === 'receipt') return ['receipt']
  return ['kitchen']
}

export async function smartPrintOrderAuto(
  order: PrintableOrder,
  prefs: PrinterPrefs,
  usbDevice?: UsbDeviceLike | null
): Promise<{ printedKinds: PrintTicketKind[]; mode: 'usb' | 'browser'; warning?: string }> {
  const kinds = getTicketKindsForAuto(prefs.autoPrintWhat)
  let finalMode: 'usb' | 'browser' = 'browser'
  let warning: string | undefined

  for (const kind of kinds) {
    const res = await smartPrintTicket(order, kind, prefs, usbDevice)
    finalMode = res.mode
    if (res.warning && !warning) {
      warning = res.warning
    }
  }

  return { printedKinds: kinds, mode: finalMode, warning }
}

/**
 * Generates a hardened Windows .bat launcher that opens an isolated Chrome (or Edge fallback)
 * POS window with `--kiosk-printing`, background-throttling disabled, and autoplay unlocked
 * so incoming orders announce & print automatically even when minimized.
 */
export function buildWindowsKioskBat(dashboardUrl: string): string {
  let safeUrl = 'https://localhost:3000/dashboard?tab=orders'
  try {
    const parsed = new URL(dashboardUrl)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      safeUrl = `${parsed.origin}/dashboard?tab=orders`
    }
  } catch {
    /* keep safe fallback */
  }
  const cleanUrl = safeUrl.replace(/[^a-zA-Z0-9:/?&=._-]/g, '')
  const posFlags =
    '--kiosk-printing --user-data-dir="%POS_PROFILE%" --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion --autoplay-policy=no-user-gesture-required --no-first-run --new-window "%POS_URL%"'

  return [
    '@echo off',
    'title PM Zaika POS Auto-Print Launcher',
    `set "POS_URL=${cleanUrl}"`,
    'set "POS_PROFILE=%LOCALAPPDATA%\\PMZaikaPOSChrome"',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
    `  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" ${posFlags}`,
    ') else if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" (',
    `  start "" "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" ${posFlags}`,
    ') else if exist "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe" (',
    `  start "" "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe" ${posFlags}`,
    ') else if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    `  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" ${posFlags}`,
    ') else if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (',
    `  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" ${posFlags}`,
    ') else (',
    '  echo Google Chrome or Microsoft Edge was not found in standard folders.',
    '  pause',
    ')',
    '',
  ].join('\r\n')
}

export function downloadWindowsKioskBat(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const script = buildWindowsKioskBat(window.location.href)
  const blob = new Blob([script], { type: 'application/x-bat;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'Zaika-AutoPrint-Chrome.bat'
  document.body.appendChild(a)
  a.click()
  window.setTimeout(() => {
    a.parentNode?.removeChild(a)
    URL.revokeObjectURL(url)
  }, 1000)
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
    taxPaise: 0,
    chargePaise: 0,
    totalPaise: 50000,
    paidPaise: 50000,
    paymentStatus: 'PAID',
    createdAt: new Date().toISOString(),
  }
}
