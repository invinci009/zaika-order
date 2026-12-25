'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  ClipboardList,
  Search,
  Loader2,
  X,
  Phone,
  Printer,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Wallet,
  Undo2,
  ChevronRight,
  ChefHat,
  BellRing,
  UtensilsCrossed,
  Edit3,
  Save,
  MessageSquare,
  Clock,
  Sparkles,
  Volume2,
  VolumeX,
  Usb,
  Receipt,
  Zap,
  Copy,
  SlidersHorizontal,
} from 'lucide-react'
import { formatPaise, formatTableDisplay, isParcelLabel } from '@/lib/ordering/rules.mjs'
import { announceOrderInHindi } from '@/lib/client/speechAnnouncer'
import {
  type PrinterPrefs,
  type PrintTicketKind,
  type PrintableOrder,
  type UsbDeviceLike,
  loadPrinterPrefs,
  savePrinterPrefs,
  isWebUsbSupported,
  getPairedUsbPrinter,
  connectUsbPrinter,
  smartPrintTicket,
  createSampleOrder,
} from '@/lib/ordering/thermalPrint'
import { useOrderAnnouncer } from './OrderAnnouncerContext'

interface OrderRow {
  id: string
  orderNumber: string
  tableId: string | null
  tableLabel: string | null
  orderType?: 'DINE_IN' | 'PARCEL'
  customerName: string
  customerPhone: string
  itemCount: number
  subtotalPaise?: number
  taxPaise?: number
  chargePaise?: number
  totalPaise: number
  fulfilment: string
  paymentStatus: string
  paidPaise: number
  refundedPaise: number
  notes?: string
  loyalty?: {
    rewardName?: string | null
    discountPaise?: number
  }
  createdAt: string
  items?: Array<{ itemName: string; quantity: number; lineTotalPaise?: number; options?: Array<{ optionName: string }> }>
}

const STATUS_COLORS: Record<string, string> = {
  RECEIVED: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  ACCEPTED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  PREPARING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  READY: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  SERVED: 'bg-slate-700/60 text-slate-300 border-slate-600',
  CANCELLED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
}

const ALL_STATUSES = ['RECEIVED', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'CANCELLED'] as const

function ageMinutes(createdAt: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(createdAt).getTime()) / 60000))
}

interface DetailOption {
  optionName: string
}

interface DetailItem {
  quantity: number
  itemName: string
  lineTotalPaise: number
  options?: DetailOption[]
}

interface DetailPayment {
  id: string
  kind: string
  amountPaise: number
  method: string
  reference?: string | null
  createdAt: string
}

interface DetailEvent {
  id: string
  type: string
  prev?: string | null
  next?: string | null
  reason?: string | null
  createdAt: string
}

interface OrderDetail {
  order: {
    id: string
    orderNumber: string
    customerName: string
    customerPhone: string
    tableId?: string | null
    tableLabel: string | null
    orderType?: 'DINE_IN' | 'PARCEL'
    fulfilment: string
    notes?: string
    items: DetailItem[]
    subtotalPaise: number
    taxPaise: number
    chargePaise: number
    totalPaise: number
    paidPaise: number
    refundedPaise: number
    paymentStatus: string
    createdAt: string
  }
  events: DetailEvent[]
  payments: DetailPayment[]
}

export default function OrdersTab({
  tables,
  onRefresh,
}: {
  tables: Array<{ id: string; label: string; state?: string }>
  onRefresh: () => void
}) {
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [justArrivedCount, setJustArrivedCount] = useState(0)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [payFilter, setPayFilter] = useState('all')
  const [tableFilter, setTableFilter] = useState('all')
  const [modeFilter, setModeFilter] = useState<'all' | 'DINE_IN' | 'PARCEL'>('all')

  // Detail Modal State
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<OrderDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [inlineBusyId, setInlineBusyId] = useState<string | null>(null)

  // Edit Order Mode
  const [isEditing, setIsEditing] = useState(false)
  const [editTableId, setEditTableId] = useState<string>('')
  const [editCustomerName, setEditCustomerName] = useState('')
  const [editCustomerPhone, setEditCustomerPhone] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editFulfilment, setEditFulfilment] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // Cancellation State
  const [cancelReason, setCancelReason] = useState('')
  const [showCancel, setShowCancel] = useState(false)

  // Payment Recording State
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('CASH')
  const [payRef, setPayRef] = useState('')
  const [payKind, setPayKind] = useState<'collection' | 'refund'>('collection')

  // Thermal Printer State (80mm / 58mm, hidden-iframe + optional WebUSB ESC/POS)
  const [printerPrefs, setPrinterPrefs] = useState<PrinterPrefs>({
    paperWidth: '80mm',
    autoPrintKotOnAccept: false,
    preferWebUsb: false,
  })
  const [usbSupported, setUsbSupported] = useState(false)
  const [usbDevice, setUsbDevice] = useState<UsbDeviceLike | null>(null)
  const [printerPanelOpen, setPrinterPanelOpen] = useState(false)
  const [printStatus, setPrintStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [printingKey, setPrintingKey] = useState<string | null>(null)
  const [kioskCopied, setKioskCopied] = useState(false)

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => {
      if (!active) return
      setPrinterPrefs(loadPrinterPrefs())
      const supported = isWebUsbSupported()
      setUsbSupported(supported)
      if (supported) {
        getPairedUsbPrinter().then((dev) => {
          if (active && dev) setUsbDevice(dev)
        })
      }
    })
    return () => {
      active = false
    }
  }, [])

  const updatePrinterPrefs = useCallback((patch: Partial<PrinterPrefs>) => {
    setPrinterPrefs((prev) => {
      const next = { ...prev, ...patch }
      savePrinterPrefs(next)
      return next
    })
  }, [])

  const showPrintNotice = useCallback((ok: boolean, text: string) => {
    setPrintStatus({ ok, text })
    window.setTimeout(() => {
      setPrintStatus((curr) => (curr?.text === text ? null : curr))
    }, 5500)
  }, [])

  // Notification message & live arrivals
  const { isVoiceEnabled, toggleVoice, announceOrderDirectly, activeOrders, refreshActiveOrders } = useOrderAnnouncer()
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const prevIds = useRef<Set<string>>(new Set())
  const newOrderIdsRef = useRef<Set<string>>(new Set())
  const ordersEtagRef = useRef<string | null>(null)
  const authFailCountRef = useRef(0)

  const fetchOrders = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const params = new URLSearchParams()
        if (statusFilter !== 'all') params.set('status', statusFilter)
        if (tableFilter !== 'all') params.set('tableId', tableFilter)
        if (search.trim()) params.set('q', search.trim())
        params.set('limit', statusFilter === 'active' ? '30' : '60')

        const headers: Record<string, string> = { 'Cache-Control': 'no-cache' }
        if (silent && ordersEtagRef.current) {
          headers['If-None-Match'] = ordersEtagRef.current
        }

        const res = await fetch(`/api/business/orders?${params.toString()}`, {
          headers,
        })
        if (res.status === 304) {
          // Zero changes on server — skip re-rendering and JSON parsing!
          return
        }
        if (res.status === 401) {
          // Protect against accidental logout during temporary network or token transitions
          authFailCountRef.current += 1
          if (authFailCountRef.current >= 12) {
            window.location.href = '/login'
          }
          return
        }
        authFailCountRef.current = 0

        const newEtag = res.headers.get('ETag')
        if (newEtag) ordersEtagRef.current = newEtag

        const data = await res.json()
        if (res.ok && Array.isArray(data)) {
          const ids = new Set(data.map((o: OrderRow) => o.id))
          if (prevIds.current.size > 0) {
            const fresh = data.filter(
              (o: OrderRow) => !prevIds.current.has(o.id) && o.fulfilment === 'RECEIVED'
            )
            if (fresh.length > 0) {
              fresh.forEach((o) => {
                newOrderIdsRef.current.add(o.id)
                announceOrderDirectly({
                  id: o.id,
                  orderNumber: o.orderNumber,
                  tableLabel: o.tableLabel,
                  orderType: o.orderType,
                  totalPaise: o.totalPaise,
                  fulfilment: o.fulfilment,
                  items: o.items,
                })
              })
              setJustArrivedCount(fresh.length)
              setTimeout(() => {
                setJustArrivedCount(0)
              }, 5000)
            }
          }
          prevIds.current = ids
          setOrders(data)
        }
      } catch {
        /* silent refresh failure */
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [search, tableFilter, statusFilter, announceOrderDirectly]
  )

  // Sync active orders directly from centralized OrderAnnouncerContext when on default active view
  useEffect(() => {
    if (statusFilter === 'active' && !search.trim() && tableFilter === 'all') {
      if (activeOrders) {
        setOrders(
          activeOrders.map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            tableId: o.tableId || null,
            tableLabel: o.tableLabel || null,
            orderType: o.orderType,
            customerName: o.customerName || 'Guest',
            customerPhone: o.customerPhone || '',
            itemCount: o.itemCount || (o.items?.reduce((s, i) => s + i.quantity, 0) ?? 0),
            subtotalPaise: o.subtotalPaise,
            taxPaise: o.taxPaise,
            chargePaise: o.chargePaise,
            totalPaise: o.totalPaise || 0,
            paidPaise: o.paidPaise || 0,
            refundedPaise: o.refundedPaise || 0,
            loyalty: o.loyalty,
            fulfilment: o.fulfilment,
            paymentStatus: o.paymentStatus || 'UNPAID',
            notes: o.notes,
            createdAt: o.createdAt || new Date().toISOString(),
            items: o.items,
          }))
        )
        setLoading(false)
      }
    }
  }, [activeOrders, statusFilter, search, tableFilter])

  useEffect(() => {
    // If viewing default active orders, activeOrders from context already maintains live state
    if (statusFilter === 'active' && !search.trim() && tableFilter === 'all') {
      return
    }

    fetchOrders()

    // Poll less aggressively (20s) for historical/custom filters, and pause when tab is hidden
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (typeof navigator !== 'undefined' && !navigator.onLine) return
      fetchOrders(true)
    }, 20000)

    // Immediate sync when tab gains visibility, window focus, or network reconnects
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (typeof navigator !== 'undefined' && !navigator.onLine) return
      fetchOrders(true)
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    window.addEventListener('online', onVis)

    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
      window.removeEventListener('online', onVis)
    }
  }, [fetchOrders, statusFilter, search, tableFilter])

  const filtered = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter === 'active') {
        if (!['RECEIVED', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.fulfilment)) return false
      } else if (statusFilter !== 'all' && o.fulfilment !== statusFilter) return false
      if (payFilter !== 'all' && o.paymentStatus !== payFilter) return false
      const isParcel = o.orderType === 'PARCEL' || isParcelLabel(o.tableLabel)
      if (modeFilter === 'PARCEL' && !isParcel) return false
      if (modeFilter === 'DINE_IN' && isParcel) return false
      return true
    })
  }, [orders, statusFilter, payFilter, modeFilter])

  const openDetail = async (id: string) => {
    setSelectedId(id)
    setDetailLoading(true)
    setDetail(null)
    setMsg(null)
    setIsEditing(false)
    setShowCancel(false)
    setCancelReason('')
    setPayKind('collection')
    setPayMethod('CASH')
    setPayRef('')
    setPayAmount('')
    try {
      const res = await fetch(`/api/business/orders/${id}`)
      const data = await res.json()
      if (res.ok && data?.order) {
        setDetail(data)
        const o = data.order
        const isParcelOrder = o.orderType === 'PARCEL' || isParcelLabel(o.tableLabel)
        setEditTableId(isParcelOrder ? '__PARCEL__' : o.tableId || '')
        setEditCustomerName(o.customerName || '')
        setEditCustomerPhone(o.customerPhone || '')
        setEditNotes(o.notes || '')
        setEditFulfilment(o.fulfilment || 'RECEIVED')
        setPayAmount(o ? String(((o.totalPaise - o.paidPaise) / 100).toFixed(2)) : '')
      } else {
        setMsg({ ok: false, text: data?.error || 'Could not load order details' })
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed to fetch details' })
    } finally {
      setDetailLoading(false)
    }
  }

  const handleUpdateTableState = async (tableId: string, nextState: 'available' | 'occupied' | 'cleaning') => {
    try {
      await fetch('/api/business/tables', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: tableId, state: nextState }),
      })
      onRefresh()
    } catch {}
  }

  const handlePrintOrder = useCallback(
    async (orderObj: PrintableOrder, kind: PrintTicketKind) => {
      const key = `${orderObj.id}:${kind}`
      setPrintingKey(key)
      try {
        const res = await smartPrintTicket(orderObj, kind, printerPrefs, usbDevice)
        if (res.warning) {
          showPrintNotice(false, res.warning)
        } else if (res.mode === 'usb') {
          showPrintNotice(
            true,
            `Printed ${kind === 'kitchen' ? 'KOT' : 'Receipt'} for ${orderObj.orderNumber} directly via USB`
          )
        }
      } finally {
        setPrintingKey((curr) => (curr === key ? null : curr))
      }
    },
    [printerPrefs, usbDevice, showPrintNotice]
  )

  const handleConnectUsbPrinter = async () => {
    try {
      const dev = await connectUsbPrinter()
      setUsbDevice(dev)
      updatePrinterPrefs({ preferWebUsb: true })
      showPrintNotice(
        true,
        `USB printer paired: ${dev.productName || `Device ${dev.vendorId.toString(16)}`}`
      )
    } catch (err) {
      showPrintNotice(
        false,
        err instanceof Error ? err.message : 'Could not pair USB printer'
      )
    }
  }

  // Quick Inline Status Update from the Order Card (Optimistic & Seamless)
  const doQuickTransition = async (orderId: string, to: string) => {
    const targetOrder = orders.find((o) => o.id === orderId)
    setInlineBusyId(orderId)
    // Instant optimistic update
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, fulfilment: to } : o))
    )
    if (detail?.order?.id === orderId) {
      setDetail((prev) =>
        prev ? { ...prev, order: { ...prev.order, fulfilment: to } } : null
      )
    }
    if (to === 'ACCEPTED' && printerPrefs.autoPrintKotOnAccept && targetOrder) {
      void handlePrintOrder(targetOrder, 'kitchen')
    }
    try {
      const res = await fetch(`/api/business/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Transition failed')
      if (data.order && detail?.order?.id === orderId) {
        setDetail((prev) => (prev ? { ...prev, order: data.order } : null))
      }
      fetchOrders(true)
      refreshActiveOrders()
      onRefresh()
    } catch (err) {
      fetchOrders(true)
      alert(err instanceof Error ? err.message : 'Status update failed')
    } finally {
      setInlineBusyId(null)
    }
  }

  // Detail Modal Status Transition (Seamless In-Place Update — No Blanking)
  const doTransition = async (to: string) => {
    if (!selectedId) return
    if (to === 'CANCELLED') {
      setShowCancel(true)
      return
    }
    setActionBusy(true)
    // Instant optimistic update
    const currentDetailOrder = detail?.order?.id === selectedId ? detail.order : null
    setDetail((prev) =>
      prev ? { ...prev, order: { ...prev.order, fulfilment: to } } : null
    )
    setOrders((prev) =>
      prev.map((o) => (o.id === selectedId ? { ...o, fulfilment: to } : o))
    )
    if (to === 'ACCEPTED' && printerPrefs.autoPrintKotOnAccept && currentDetailOrder) {
      void handlePrintOrder(currentDetailOrder, 'kitchen')
    }
    try {
      const res = await fetch(`/api/business/orders/${selectedId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Transition failed')
      setMsg({ ok: true, text: `Order updated to ${to}` })
      if (data?.order) {
        setDetail((prev) => (prev ? { ...prev, order: data.order } : null))
      }
      fetchOrders(true)
      refreshActiveOrders()
      onRefresh()
    } catch (e) {
      fetchOrders(true)
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Transition failed' })
    } finally {
      setActionBusy(false)
    }
  }

  // Save Order Edits (Table, Notes, Customer, Status)
  const saveOrderEdits = async () => {
    if (!selectedId) return
    setSavingEdit(true)
    try {
      const isParcelSelection = editTableId === '__PARCEL__'
      const selectedTable = tables.find((t) => t.id === editTableId)
      const res = await fetch(`/api/business/orders/${selectedId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderType: isParcelSelection ? 'PARCEL' : 'DINE_IN',
          tableId: isParcelSelection ? null : editTableId ? editTableId : null,
          tableLabel: isParcelSelection
            ? 'Parcel'
            : selectedTable
            ? selectedTable.label
            : editTableId
            ? null
            : 'Counter',
          customerName: editCustomerName,
          customerPhone: editCustomerPhone,
          notes: editNotes,
          fulfilment: editFulfilment,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Update failed')
      setMsg({ ok: true, text: 'Order details updated successfully' })
      setIsEditing(false)
      openDetail(selectedId)
      fetchOrders(true)
      onRefresh()
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Save failed' })
    } finally {
      setSavingEdit(false)
    }
  }

  const doCancel = async () => {
    if (!selectedId || !cancelReason.trim()) {
      setMsg({ ok: false, text: 'Cancellation reason is required' })
      return
    }
    setActionBusy(true)
    try {
      const res = await fetch(`/api/business/orders/${selectedId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: 'CANCELLED', reason: cancelReason.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Cancel failed')
      setMsg({ ok: true, text: 'Order cancelled with reason recorded' })
      setShowCancel(false)
      openDetail(selectedId)
      fetchOrders(true)
      onRefresh()
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Cancel failed' })
    } finally {
      setActionBusy(false)
    }
  }

  const doPayment = async () => {
    if (!selectedId || !detail?.order) return
    const o = detail.order
    const paise = Math.round(parseFloat(payAmount || '0') * 100)
    if (!Number.isFinite(paise) || paise <= 0) {
      setMsg({ ok: false, text: 'Enter a valid amount greater than zero' })
      return
    }
    if (o.fulfilment === 'CANCELLED') {
      setMsg({ ok: false, text: 'Cannot record payments on a cancelled order' })
      return
    }
    const outstanding = o.totalPaise - o.paidPaise
    if (payKind === 'collection' && paise > outstanding) {
      setMsg({ ok: false, text: `Amount exceeds outstanding balance of ${formatPaise(outstanding)}` })
      return
    }
    const maxRefund = o.paidPaise - o.refundedPaise
    if (payKind === 'refund' && paise > maxRefund) {
      setMsg({ ok: false, text: `Refund cannot exceed ${formatPaise(maxRefund)}` })
      return
    }
    if (payKind === 'refund' && !payRef.trim()) {
      setMsg({ ok: false, text: 'A reference is required when recording a refund' })
      return
    }
    if (
      !confirm(
        `${payKind === 'collection' ? 'Collect' : 'Refund'} ${formatPaise(
          paise
        )}? This is recorded permanently.`
      )
    )
      return
    setActionBusy(true)
    try {
      const res = await fetch(`/api/business/orders/${selectedId}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: payKind,
          amountPaise: paise,
          method: payMethod,
          reference: payRef.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Payment failed')
      setMsg({ ok: true, text: `${payKind === 'collection' ? 'Collection' : 'Refund'} recorded` })
      setPayRef('')
      openDetail(selectedId)
      fetchOrders(true)
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Payment failed' })
    } finally {
      setActionBusy(false)
    }
  }

  const printDoc = (kind: 'kitchen' | 'receipt') => {
    if (!detail?.order) return
    void handlePrintOrder(detail.order, kind)
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2 flex-wrap">
            <ClipboardList className="w-5 h-5 text-amber-400" /> Orders Management
            {justArrivedCount > 0 ? (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 animate-pulse flex items-center gap-1.5">
                🎉 {justArrivedCount} new order{justArrivedCount > 1 ? 's' : ''} auto-loaded
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
                </span>
                Live Auto-Sync
              </span>
            )}
          </h2>
          <p className="text-xs text-slate-400">
            Real-time orders queue automatically updates — no manual refresh needed
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setPrinterPanelOpen((v) => !v)}
            className={`px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${
              usbDevice && printerPrefs.preferWebUsb
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                : printerPrefs.autoPrintKotOnAccept
                ? 'bg-amber-500/15 border-amber-500/35 text-amber-300 hover:bg-amber-500/25'
                : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
            }`}
            title="Thermal printer settings (80mm/58mm, WebUSB direct print, Auto-KOT)"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="text-[11px]">
              {usbDevice && printerPrefs.preferWebUsb
                ? `USB · ${printerPrefs.paperWidth}`
                : printerPrefs.autoPrintKotOnAccept
                ? `Auto-KOT · ${printerPrefs.paperWidth}`
                : `Printer · ${printerPrefs.paperWidth}`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => toggleVoice()}
            className={`p-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5 ${
              isVoiceEnabled
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-300 hover:bg-amber-500/25'
                : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title={isVoiceEnabled ? 'Order voice announcement enabled (tap to mute)' : 'Order voice muted (tap to enable)'}
          >
            {isVoiceEnabled ? <Volume2 className="w-4 h-4 text-amber-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            <span className="text-[11px] hidden sm:inline">{isVoiceEnabled ? 'Voice ON' : 'Muted'}</span>
          </button>
          <button
            type="button"
            onClick={() => fetchOrders()}
            className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
            title="Manual Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <a
            href="/api/business/order-reports/export?format=csv"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold hover:bg-slate-700 transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" /> CSV
          </a>
        </div>
      </div>

      {/* Print Feedback Notice */}
      {printStatus && (
        <div
          className={`px-3.5 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
            printStatus.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {printStatus.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            )}
            <span>{printStatus.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setPrintStatus(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick Thermal Printer Setup Bar */}
      {printerPanelOpen && (
        <div className="p-4 rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-xl space-y-3 animate-in fade-in duration-150">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <SlidersHorizontal className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  Thermal POS Printer Setup
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      usbDevice && printerPrefs.preferWebUsb
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                    }`}
                  >
                    {usbDevice && printerPrefs.preferWebUsb
                      ? `USB Connected${usbDevice.productName ? ` · ${usbDevice.productName}` : ''}`
                      : 'Instant 80mm Chrome Print Ready'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Tuned for Helett BillQuick Lite 80mm (auto-cut &amp; zero-popup iframe printing).
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void handlePrintOrder(createSampleOrder(), 'receipt')}
                className="h-8 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Printer className="w-3.5 h-3.5 text-emerald-400" />
                Test Print ({printerPrefs.paperWidth})
              </button>
              {usbSupported && (
                <button
                  type="button"
                  onClick={handleConnectUsbPrinter}
                  className="h-8 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Usb className="w-3.5 h-3.5" />
                  {usbDevice ? 'Switch USB Printer' : 'Pair Direct USB'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPrinterPanelOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Close printer settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {/* Paper width selector */}
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5">
              <span className="text-[11px] font-bold text-slate-300 block">Paper Roll Size</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(['80mm', '58mm'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => updatePrinterPrefs({ paperWidth: w })}
                    className={`h-8 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                      printerPrefs.paperWidth === w
                        ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {w === '80mm' ? '80mm (3")' : '58mm (2")'}
                  </button>
                ))}
              </div>
            </div>

            {/* Auto-print KOT toggle */}
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-amber-400" /> Auto-Print KOT on Accept
                </span>
                <p className="text-[10.5px] text-slate-400 mt-0.5">
                  Automatically print kitchen ticket when you click Accept Order.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={printerPrefs.autoPrintKotOnAccept}
                onClick={() =>
                  updatePrinterPrefs({ autoPrintKotOnAccept: !printerPrefs.autoPrintKotOnAccept })
                }
                className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                  printerPrefs.autoPrintKotOnAccept ? 'bg-emerald-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    printerPrefs.autoPrintKotOnAccept ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Print Mode / Chrome Kiosk tip */}
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col justify-between gap-1.5">
              {usbDevice ? (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold text-slate-200 block">Send Jobs Via</span>
                    <span className="text-[10px] text-slate-400">
                      {printerPrefs.preferWebUsb ? 'Direct WebUSB ESC/POS' : 'Chrome 80mm Print Driver'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => updatePrinterPrefs({ preferWebUsb: !printerPrefs.preferWebUsb })}
                    className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-amber-300 cursor-pointer shrink-0"
                  >
                    Switch
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold text-slate-200 block">
                      Zero-Click Chrome Silent Tip
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Use Windows Chrome flag <code className="text-amber-300">--kiosk-printing</code> to skip the dialog.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText('--kiosk-printing')
                      setKioskCopied(true)
                      setTimeout(() => setKioskCopied(false), 2000)
                    }}
                    className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    {kioskCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filter and search controls */}
      <div className="p-3 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col md:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order no, customer name, phone, table…"
            className="bg-slate-950/70 border-slate-800 text-white pl-9 h-10 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white px-3 cursor-pointer"
        >
          <option value="active">Active queue (Received, Accepted, Kitchen, Ready)</option>
          <option value="all">All statuses</option>
          <option value="RECEIVED">Received</option>
          <option value="ACCEPTED">Accepted</option>
          <option value="PREPARING">Preparing (Kitchen)</option>
          <option value="READY">Ready</option>
          <option value="SERVED">Served</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
        <select
          value={payFilter}
          onChange={(e) => setPayFilter(e.target.value)}
          className="h-10 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white px-3 cursor-pointer"
        >
          <option value="all">All payment states</option>
          <option value="UNPAID">Unpaid</option>
          <option value="PARTIALLY_PAID">Partially Paid</option>
          <option value="PAID">Paid</option>
          <option value="REFUNDED">Refunded</option>
          <option value="PARTIALLY_REFUNDED">Part-refund</option>
        </select>
        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value as 'all' | 'DINE_IN' | 'PARCEL')}
          className="h-10 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white px-3 cursor-pointer"
        >
          <option value="all">All order modes</option>
          <option value="DINE_IN">🍽️ Dine-In (Tables)</option>
          <option value="PARCEL">📦 Parcel Orders</option>
        </select>
        <select
          value={tableFilter}
          onChange={(e) => setTableFilter(e.target.value)}
          className="h-10 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white px-3 cursor-pointer"
        >
          <option value="all">All dining tables</option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {formatTableDisplay(t.label)}
            </option>
          ))}
        </select>
      </div>

      {/* Orders List / Cards */}
      {loading ? (
        <div className="py-14 text-center text-slate-400">
          <Loader2 className="w-7 h-7 mx-auto animate-spin text-amber-500" />
          <p className="text-xs text-slate-500 mt-2">Loading live orders…</p>
        </div>
      ) : filtered.length === 0 ? (
        <Card className="border-slate-800 bg-slate-900/40">
          <CardContent className="py-14 text-center text-slate-400 text-sm">
            <ClipboardList className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
            No orders match the selected filters.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map((o) => {
            const isBusy = inlineBusyId === o.id
            return (
              <div
                key={o.id}
                className={`p-4 rounded-2xl bg-slate-900/90 border transition-all flex flex-col justify-between gap-3 shadow-sm hover:shadow-md ${
                  o.orderType === 'PARCEL' || isParcelLabel(o.tableLabel)
                    ? 'border-emerald-500/35 hover:border-emerald-400/60'
                    : 'border-slate-800/90 hover:border-amber-500/30'
                }`}
              >
                {/* Header Row */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-white text-base tracking-wide">
                        {o.orderNumber}
                      </span>
                      <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-500" /> {ageMinutes(o.createdAt)}m ago
                      </span>
                    </div>
                    <div className="text-xs text-slate-300 mt-0.5 flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-200">{o.customerName}</span>
                      <span className="text-slate-500">•</span>
                      {o.orderType === 'PARCEL' || isParcelLabel(o.tableLabel) ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold">
                          📦 Parcel{o.tableLabel && !isParcelLabel(o.tableLabel) ? ` • ${formatTableDisplay(o.tableLabel)}` : ''}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                          🍽️ {o.tableLabel ? formatTableDisplay(o.tableLabel) : 'Counter'}
                        </span>
                      )}
                      <span className="text-slate-500">•</span>
                      <span className="text-slate-400">{o.itemCount} items</span>
                      {newOrderIdsRef.current.has(o.id) && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold border border-emerald-500/40 animate-pulse">
                          NEW
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        announceOrderInHindi({
                          tableLabel: o.tableLabel,
                          orderType: o.orderType,
                          items: o.items || [],
                          playChimeFirst: true,
                        })
                      }
                      title="Play Hindi Voice Announcement"
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-[10px] font-bold cursor-pointer transition-colors"
                    >
                      🔊
                    </button>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold tracking-wider uppercase border shadow-sm ${
                        STATUS_COLORS[o.fulfilment] || 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {o.fulfilment}
                    </span>
                  </div>
                </div>

                {/* Price and Payment row */}
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800/60">
                  <span className="font-black text-amber-300 text-base">
                    {formatPaise(o.totalPaise)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      o.paymentStatus === 'PAID'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {o.paymentStatus} ({formatPaise(o.paidPaise)} paid)
                  </span>
                </div>

                {/* Direct Action Buttons on Card */}
                <div className="flex items-center gap-2 pt-2 border-t border-slate-800/70 flex-wrap">
                  {/* Stage-based primary buttons */}
                  {o.fulfilment === 'RECEIVED' && (
                    <>
                      <Button
                        size="sm"
                        disabled={isBusy}
                        onClick={() => doQuickTransition(o.id, 'ACCEPTED')}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs h-8 px-3 rounded-xl cursor-pointer flex items-center gap-1.5 shadow-sm shadow-emerald-600/30"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        Accept Order
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => {
                          setSelectedId(o.id)
                          openDetail(o.id)
                          setShowCancel(true)
                        }}
                        className="border-rose-500/40 text-rose-300 hover:bg-rose-500/10 font-medium text-xs h-8 px-2.5 rounded-xl cursor-pointer"
                      >
                        Cancel
                      </Button>
                    </>
                  )}

                  {o.fulfilment === 'ACCEPTED' && (
                    <Button
                      size="sm"
                      disabled={isBusy}
                      onClick={() => doQuickTransition(o.id, 'PREPARING')}
                      className="bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs h-8 px-3 rounded-xl cursor-pointer flex items-center gap-1.5 shadow-sm shadow-amber-600/30"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ChefHat className="w-3.5 h-3.5" />
                      )}
                      Start Cooking
                    </Button>
                  )}

                  {o.fulfilment === 'PREPARING' && (
                    <Button
                      size="sm"
                      disabled={isBusy}
                      onClick={() => doQuickTransition(o.id, 'READY')}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs h-8 px-3 rounded-xl cursor-pointer flex items-center gap-1.5 shadow-sm shadow-emerald-600/30"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <BellRing className="w-3.5 h-3.5" />
                      )}
                      Mark Ready
                    </Button>
                  )}

                  {o.fulfilment === 'READY' && (
                    <Button
                      size="sm"
                      disabled={isBusy}
                      onClick={() => doQuickTransition(o.id, 'SERVED')}
                      className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs h-8 px-3 rounded-xl cursor-pointer flex items-center gap-1.5 shadow-sm shadow-indigo-600/30"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <UtensilsCrossed className="w-3.5 h-3.5" />
                      )}
                      Mark Served
                    </Button>
                  )}

                  {o.fulfilment === 'SERVED' && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs text-slate-400 font-medium flex items-center gap-1 py-1 px-2 rounded-lg bg-slate-950">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Served
                      </span>
                      {(() => {
                        const table = tables.find((t) => t.id === o.tableId || t.label === o.tableLabel)
                        if (!table) return null
                        return (
                          <div className="flex items-center gap-1">
                            {table.state === 'cleaning' ? (
                              <button
                                type="button"
                                onClick={() => handleUpdateTableState(table.id, 'available')}
                                className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40 hover:bg-emerald-500/20 hover:text-emerald-300 transition-colors cursor-pointer flex items-center gap-1"
                                title="Table is being cleaned. Click to mark as Available"
                              >
                                <span>🧹 Cleaning</span>
                                <span className="underline ml-0.5 text-white/90">→ Free Table</span>
                              </button>
                            ) : table.state === 'occupied' ? (
                              <button
                                type="button"
                                onClick={() => handleUpdateTableState(table.id, 'cleaning')}
                                className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-sky-500/20 hover:text-sky-300 transition-colors cursor-pointer flex items-center gap-1"
                                title="Mark table for cleaning"
                              >
                                <span>🧹 Set Cleaning</span>
                              </button>
                            ) : (
                              <span className="text-[10px] font-semibold text-emerald-400 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                                🟢 Table Free
                              </span>
                            )}
                          </div>
                        )
                      })()}
                    </div>
                  )}

                  {/* Direct 1-Click Print & Details Actions */}
                  <div className="ml-auto flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={printingKey === `${o.id}:kitchen`}
                      onClick={() => void handlePrintOrder(o, 'kitchen')}
                      title="Print Kitchen KOT (1-click)"
                      className="h-8 px-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      {printingKey === `${o.id}:kitchen` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Printer className="w-3 h-3" />
                      )}
                      <span>KOT</span>
                    </button>
                    <button
                      type="button"
                      disabled={printingKey === `${o.id}:receipt`}
                      onClick={() => void handlePrintOrder(o, 'receipt')}
                      title="Print Customer Bill / Receipt (1-click)"
                      className="h-8 px-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      {printingKey === `${o.id}:receipt` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Receipt className="w-3 h-3" />
                      )}
                      <span>Bill</span>
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => openDetail(o.id)}
                      className="text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 text-xs font-semibold h-8 px-2.5 rounded-xl cursor-pointer flex items-center gap-1"
                    >
                      <span>Details & Edit</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Full Detail & Edit Slide-over Drawer */}
      {selectedId && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex justify-end"
          onClick={() => setSelectedId(null)}
        >
          <div
            className="w-full max-w-lg bg-slate-900 border-l border-slate-800 h-full overflow-y-auto p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <h3 className="font-extrabold text-white text-lg">Order Details</h3>
                {detail?.order && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      STATUS_COLORS[detail.order.fulfilment]
                    }`}
                  >
                    {detail.order.fulfilment}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {detail?.order && !isEditing && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsEditing(true)}
                    className="h-8 text-xs border-amber-500/40 text-amber-400 hover:bg-amber-500/10 cursor-pointer flex items-center gap-1"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Notification alert */}
            {msg && (
              <div
                className={`p-2.5 rounded-xl text-xs flex gap-2 ${
                  msg.ok
                    ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
                }`}
              >
                {msg.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}{' '}
                {msg.text}
              </div>
            )}

            {detailLoading && (
              <div className="py-14 text-center">
                <Loader2 className="w-6 h-6 mx-auto animate-spin text-amber-500" />
                <p className="text-xs text-slate-400 mt-2">Loading details…</p>
              </div>
            )}

            {detail?.order && (
              <>
                {/* Mode 1: Edit Order Form */}
                {isEditing ? (
                  <div className="p-4 rounded-2xl bg-slate-950 border border-amber-500/30 space-y-3">
                    <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                      <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                        <Edit3 className="w-3.5 h-3.5" /> Edit Order #{detail.order.orderNumber}
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsEditing(false)}
                        className="text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                        Order Type / Dining Table
                      </label>
                      <select
                        value={editTableId}
                        onChange={(e) => setEditTableId(e.target.value)}
                        className="w-full h-9 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white px-3 cursor-pointer"
                      >
                        <option value="__PARCEL__">📦 Parcel (Pack & Takeaway)</option>
                        <option value="">Counter / Walk-in</option>
                        {tables.map((t) => (
                          <option key={t.id} value={t.id}>
                            🍽️ {formatTableDisplay(t.label)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                          Customer Name
                        </label>
                        <Input
                          value={editCustomerName}
                          onChange={(e) => setEditCustomerName(e.target.value)}
                          className="bg-slate-900 border-slate-700 text-white text-xs h-9"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                          Phone Number
                        </label>
                        <Input
                          value={editCustomerPhone}
                          onChange={(e) => setEditCustomerPhone(e.target.value)}
                          className="bg-slate-900 border-slate-700 text-white text-xs h-9"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                        Kitchen / Special Notes
                      </label>
                      <Input
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="e.g. Less spicy, extra onions..."
                        className="bg-slate-900 border-slate-700 text-white text-xs h-9"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                        Status Override
                      </label>
                      <select
                        value={editFulfilment}
                        onChange={(e) => setEditFulfilment(e.target.value)}
                        className="w-full h-9 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white px-3 cursor-pointer"
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex gap-2 pt-2">
                      <Button
                        onClick={saveOrderEdits}
                        disabled={savingEdit}
                        className="flex-1 bg-amber-600 hover:bg-amber-500 text-white text-xs h-9 rounded-xl font-bold cursor-pointer"
                      >
                        {savingEdit ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                        ) : (
                          <Save className="w-3.5 h-3.5 mr-1" />
                        )}
                        Save Changes
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setIsEditing(false)}
                        className="text-slate-400 hover:text-white text-xs h-9 px-3 rounded-xl cursor-pointer"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* Mode 2: Standard Overview */
                  <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-sm">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 text-xs">Order Number</span>
                      <span className="font-extrabold text-white text-base">
                        {detail.order.orderNumber}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 text-xs">Guest Name</span>
                      <span className="text-white font-semibold">
                        {detail.order.customerName || 'Walk-in Guest'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 text-xs">Customer Phone</span>
                      <a
                        href={`tel:${detail.order.customerPhone}`}
                        className="text-emerald-400 font-mono text-xs flex items-center gap-1 hover:underline"
                      >
                        <Phone className="w-3 h-3" />
                        {detail.order.customerPhone || 'N/A'}
                      </a>
                    </div>
                    <div className="flex justify-between items-center flex-wrap gap-2 pt-1 border-t border-slate-800/80">
                      <span className="text-slate-400 text-xs">Order Type / Table</span>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {detail.order.orderType === 'PARCEL' || isParcelLabel(detail.order.tableLabel) ? (
                          <span className="text-emerald-300 font-bold px-2.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-xs">
                            📦 Parcel{detail.order.tableLabel && !isParcelLabel(detail.order.tableLabel) ? ` • ${formatTableDisplay(detail.order.tableLabel)}` : ''}
                          </span>
                        ) : (
                          <span className="text-amber-300 font-semibold px-2 py-0.5 rounded bg-slate-900 text-xs">
                            🍽️ {detail.order.tableLabel ? formatTableDisplay(detail.order.tableLabel) : 'Counter'}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            announceOrderInHindi({
                              tableLabel: detail.order.tableLabel,
                              orderType: detail.order.orderType,
                              items: detail.order.items,
                              playChimeFirst: true,
                            })
                          }
                          title="Play Hindi Voice Announcement"
                          className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-[11px] font-bold cursor-pointer"
                        >
                          🔊 Voice
                        </button>
                        {(() => {
                          const table = tables.find(
                            (t) => t.id === detail.order.tableId || t.label === detail.order.tableLabel
                          )
                          if (!table) return null
                          const isCleaning = table.state === 'cleaning'
                          const isOccupied = table.state === 'occupied'
                          return (
                            <div className="flex items-center gap-1">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                                  isOccupied
                                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                                    : isCleaning
                                    ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40'
                                    : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                                }`}
                              >
                                {isOccupied ? 'Occupied' : isCleaning ? 'Cleaning' : 'Available'}
                              </span>
                              <div className="flex items-center gap-1 ml-1">
                                {!isCleaning && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateTableState(table.id, 'cleaning')}
                                    className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 transition-all cursor-pointer"
                                    title="Mark table for cleaning"
                                  >
                                    🧹 Set Cleaning
                                  </button>
                                )}
                                {table.state !== 'available' && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateTableState(table.id, 'available')}
                                    className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30 transition-all cursor-pointer"
                                    title="Mark table as available"
                                  >
                                    🟢 Free Table
                                  </button>
                                )}
                              </div>
                            </div>
                          )
                        })()}
                      </div>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 text-xs">Ordered At</span>
                      <span className="text-slate-300 text-xs">
                        {new Date(detail.order.createdAt).toLocaleTimeString()} (
                        {ageMinutes(detail.order.createdAt)}m ago)
                      </span>
                    </div>
                    {detail.order.notes && (
                      <div className="mt-2 p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 flex items-start gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                        <span>Chef Note: {detail.order.notes}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Items breakdown list */}
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-300 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Ordered Items (
                    {detail.order.items.length})
                  </p>
                  {(detail.order.items || []).map((it, i: number) => (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-0.5"
                    >
                      <div className="flex justify-between text-slate-100 font-medium">
                        <span className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-full bg-slate-800 flex items-center justify-center font-bold text-[11px] text-amber-400">
                            {it.quantity}
                          </span>
                          <span>{it.itemName}</span>
                        </span>
                        <span className={`font-bold ${it.lineTotalPaise === 0 ? 'text-emerald-400' : 'text-slate-200'}`}>
                          {it.lineTotalPaise === 0 ? 'FREE' : formatPaise(it.lineTotalPaise)}
                        </span>
                      </div>
                      {it.options && it.options.length > 0 && (
                        <p className="text-slate-400 text-[11px] pl-6 italic">
                          + {it.options.map((x) => x.optionName).join(', ')}
                        </p>
                      )}
                    </div>
                  ))}

                  {/* Bill calculation details */}
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1">
                    <div className="flex justify-between text-slate-400">
                      <span>Subtotal</span>
                      <span>{formatPaise(detail.order.subtotalPaise)}</span>
                    </div>
                    {detail.order.taxPaise > 0 && (
                      <div className="flex justify-between text-slate-400">
                        <span>GST / Taxes</span>
                        <span>{formatPaise(detail.order.taxPaise)}</span>
                      </div>
                    )}
                    {detail.order.chargePaise > 0 && (
                      <div className="flex justify-between text-slate-400">
                        <span>Service / Packaging</span>
                        <span>{formatPaise(detail.order.chargePaise)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-extrabold text-white pt-1 border-t border-slate-800">
                      <span>Total Amount</span>
                      <span className="text-amber-300 font-black">
                        {formatPaise(detail.order.totalPaise)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-400 pt-0.5">
                      <span>Paid: {formatPaise(detail.order.paidPaise)}</span>
                      <span className="text-amber-400 font-bold">
                        Outstanding:{' '}
                        {formatPaise(
                          Math.max(0, detail.order.totalPaise - detail.order.paidPaise)
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quick Status Action Buttons */}
                <div className="space-y-2 p-3 rounded-2xl bg-slate-950 border border-slate-800">
                  <p className="text-xs font-bold text-slate-300">Update Lifecycle Status</p>
                  <div className="flex flex-wrap gap-2">
                    {detail.order.fulfilment !== 'ACCEPTED' &&
                      detail.order.fulfilment !== 'SERVED' && (
                        <button
                          type="button"
                          onClick={() => doTransition('ACCEPTED')}
                          disabled={actionBusy}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50 flex items-center gap-1 shadow-sm"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Accept Order
                        </button>
                      )}

                    {detail.order.fulfilment !== 'PREPARING' &&
                      detail.order.fulfilment !== 'SERVED' && (
                        <button
                          type="button"
                          onClick={() => doTransition('PREPARING')}
                          disabled={actionBusy}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white cursor-pointer disabled:opacity-50 flex items-center gap-1 shadow-sm"
                        >
                          <ChefHat className="w-3.5 h-3.5" /> Mark Cooking
                        </button>
                      )}

                    {detail.order.fulfilment !== 'READY' &&
                      detail.order.fulfilment !== 'SERVED' && (
                        <button
                          type="button"
                          onClick={() => doTransition('READY')}
                          disabled={actionBusy}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer disabled:opacity-50 flex items-center gap-1 shadow-sm"
                        >
                          <BellRing className="w-3.5 h-3.5" /> Mark Ready
                        </button>
                      )}

                    {detail.order.fulfilment !== 'SERVED' && (
                      <button
                        type="button"
                        onClick={() => doTransition('SERVED')}
                        disabled={actionBusy}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer disabled:opacity-50 flex items-center gap-1 shadow-sm"
                      >
                        <UtensilsCrossed className="w-3.5 h-3.5" /> Mark Served
                      </button>
                    )}

                    {detail.order.fulfilment !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => setShowCancel((s) => !s)}
                        disabled={actionBusy}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600/20 border border-rose-500/40 text-rose-300 hover:bg-rose-600/30 cursor-pointer disabled:opacity-50 flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" /> Cancel Order…
                      </button>
                    )}
                  </div>

                  {showCancel && (
                    <div className="space-y-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 animate-in fade-in">
                      <p className="text-[11px] font-semibold text-rose-300">
                        Please provide reason for order cancellation:
                      </p>
                      <Input
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="e.g. Customer cancelled, out of ingredients…"
                        className="bg-slate-950 border-slate-700 text-white text-xs h-9"
                      />
                      <div className="flex gap-2">
                        <Button
                          onClick={doCancel}
                          disabled={actionBusy}
                          className="bg-rose-600 hover:bg-rose-700 text-white text-xs h-8 rounded-xl cursor-pointer font-bold flex-1"
                        >
                          Confirm Cancellation
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => setShowCancel(false)}
                          className="text-slate-400 hover:text-white text-xs h-8 px-2 rounded-xl cursor-pointer"
                        >
                          Back
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Counter Payment Collection & Refund */}
                {detail.order.fulfilment !== 'CANCELLED' && (
                  <div className="space-y-2 p-3.5 rounded-2xl bg-slate-950 border border-slate-800">
                    <p className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5 text-amber-400" /> Record Counter Payment
                    </p>
                    <div className="flex gap-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setPayKind('collection')}
                        className={`flex-1 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
                          payKind === 'collection'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        Collect Payment
                      </button>
                      <button
                        type="button"
                        onClick={() => setPayKind('refund')}
                        className={`flex-1 py-1.5 rounded-lg font-bold cursor-pointer transition-colors flex items-center justify-center gap-1 ${
                          payKind === 'refund'
                            ? 'bg-rose-600 text-white'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        <Undo2 className="w-3 h-3" /> Refund
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        inputMode="decimal"
                        placeholder="Amount ₹"
                        className="bg-slate-900 border-slate-700 text-white text-xs h-9"
                      />
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value)}
                        className="h-9 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white px-2 cursor-pointer"
                      >
                        <option value="CASH">Cash</option>
                        <option value="UPI_COUNTER">UPI</option>
                        <option value="CARD_COUNTER">Card</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>

                    <Input
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder={
                        payKind === 'refund'
                          ? 'Refund reference (required)'
                          : 'Reference / UPI transaction ID (optional)'
                      }
                      className="bg-slate-900 border-slate-700 text-white text-xs h-9"
                    />

                    <Button
                      onClick={doPayment}
                      disabled={actionBusy}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-9 rounded-xl font-bold cursor-pointer w-full"
                    >
                      {actionBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        `Record ${payKind === 'collection' ? 'Collection' : 'Refund'}`
                      )}
                    </Button>

                    {(detail.payments || []).length > 0 && (
                      <div className="pt-2 border-t border-slate-800/80 space-y-1">
                        <p className="text-[11px] font-semibold text-slate-400">
                          Payment Ledger ({detail.payments.length})
                        </p>
                        {detail.payments.map((p) => (
                          <p key={p.id} className="text-[11px] text-slate-400 font-mono">
                            {p.kind === 'collection' ? '+' : '−'}
                            {formatPaise(p.amountPaise)} {p.method} •{' '}
                            {new Date(p.createdAt).toLocaleTimeString()}
                            {p.reference ? ` • ${p.reference}` : ''}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Print Options */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => printDoc('kitchen')}
                    className="flex-1 h-9 rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer bg-slate-950 transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5 text-amber-400" /> Print KOT (Kitchen)
                  </button>
                  <button
                    type="button"
                    onClick={() => printDoc('receipt')}
                    className="flex-1 h-9 rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer bg-slate-950 transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5 text-emerald-400" /> Print Receipt
                  </button>
                </div>

                {/* Event Audit Trail */}
                {(detail.events || []).length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-800">
                    <p className="text-xs font-bold text-slate-400">Lifecycle Audit History</p>
                    <div className="space-y-1">
                      {detail.events.map((ev) => (
                        <p key={ev.id} className="text-[11px] text-slate-500 font-mono">
                          {new Date(ev.createdAt).toLocaleTimeString()} — {ev.type}
                          {ev.prev || ev.next ? ` (${ev.prev || ''} → ${ev.next || ''})` : ''}
                          {ev.reason ? ` — "${ev.reason}"` : ''}
                        </p>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
