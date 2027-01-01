'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  announceOrderInHindi,
  announceServiceRequestInHindi,
  getVoiceEngineStatus,
  requestNotificationPermission,
  showOrderNotification,
  showServiceNotification,
  unlockAudio,
  getIsAudioUnlocked,
  playRestaurantChime,
  type VoiceEngineStatus,
} from '@/lib/client/speechAnnouncer'
import { formatPaise, formatTableDisplay, isParcelLabel } from '@/lib/ordering/rules.mjs'
import {
  getHindiTableAnnouncement,
  getHindiServiceAnnouncement,
  SERVICE_REQUEST_ENGLISH_LABELS,
} from '@/lib/ordering/hindiAnnouncement.mjs'
import {
  type PrinterPrefs,
  type PrintableOrder,
  type PrintHistoryEntry,
  type PrintTicketKind,
  type UsbDeviceLike,
  loadPrinterPrefs,
  savePrinterPrefs,
  subscribePrinterPrefs,
  getDefaultPrinterPrefs,
  isWebUsbSupported,
  getPairedUsbPrinter,
  connectUsbPrinter,
  subscribeUsbDeviceChanges,
  getAutoPrintTabId,
  tryClaimAutoPrintLeader,
  releaseAutoPrintLeader,
  hasAutoPrintedOrder,
  markAutoPrintedOrder,
  getTicketKindsForAuto,
  smartPrintTicket,
  smartPrintOrderAuto,
} from '@/lib/ordering/thermalPrint'
import { Volume2, Bell } from 'lucide-react'

export interface IncomingOrderInfo {
  id: string
  orderNumber: string
  orderType?: 'DINE_IN' | 'PARCEL'
  tableId?: string | null
  tableLabel?: string | null
  customerName?: string
  customerPhone?: string
  notes?: string
  subtotalPaise?: number
  taxPaise?: number
  chargePaise?: number
  totalPaise?: number
  paidPaise?: number
  refundedPaise?: number
  loyalty?: {
    rewardName?: string | null
    discountPaise?: number
  }
  coupon?: {
    code: string
    title?: string
    discountPaise: number
  } | null
  paymentStatus?: string
  fulfilment: string
  createdAt?: string
  items?: Array<{
    itemId?: string
    itemName: string
    quantity: number
    lineTotalPaise?: number
    options?: Array<{ optionName: string }>
  }>
  itemCount?: number
}

export interface IncomingServiceRequestInfo {
  id: string
  tableId: string
  tableLabel: string
  type: string
  note?: string
  status: string
  createdAt?: string
}

export type AnnouncementQueueItem =
  | { kind: 'order'; payload: IncomingOrderInfo }
  | { kind: 'service'; payload: IncomingServiceRequestInfo }

export interface PollHealthState {
  status: 'ok' | 'offline' | 'auth_error' | 'server_error'
  consecutiveFailures: number
  lastSuccessAt: number | null
  message?: string
}

interface OrderAnnouncerContextType {
  isVoiceEnabled: boolean
  toggleVoice: (enabled?: boolean) => void
  engineStatus: VoiceEngineStatus
  isAnnouncing: boolean
  lastAnnouncement: string | null
  activeArrival: IncomingOrderInfo | null
  activeServiceCall: IncomingServiceRequestInfo | null
  dismissServiceCall: () => void
  testVoice: (
    tableLabel?: string,
    items?: Array<{ itemName: string; quantity: number } | string>,
    orderType?: 'DINE_IN' | 'PARCEL'
  ) => Promise<void>
  requestNotifications: () => Promise<void>
  announceOrderDirectly: (order: IncomingOrderInfo) => Promise<void>
  announceServiceDirectly: (service: IncomingServiceRequestInfo) => Promise<void>
  activeOrders: IncomingOrderInfo[]
  serviceRequests: IncomingServiceRequestInfo[]
  refreshActiveOrders: () => Promise<void>
  isSyncing: boolean
  audioUnlocked: boolean
  printerPrefs: PrinterPrefs
  updatePrinterPrefs: (patch: Partial<PrinterPrefs>) => void
  usbSupported: boolean
  usbDevice: UsbDeviceLike | null
  connectUsb: () => Promise<UsbDeviceLike>
  lastAutoPrintNotice: { ok: boolean; text: string; at: number } | null
  dismissAutoPrintNotice: () => void
  isAutoPrintLeader: boolean
  wakeLockActive: boolean
  pollHealth: PollHealthState
  printHistory: PrintHistoryEntry[]
  reprintOrder: (order: PrintableOrder, explicitKinds?: PrintTicketKind[]) => Promise<void>
}

const OrderAnnouncerContext = createContext<OrderAnnouncerContextType | null>(null)

const STORAGE_KEY = 'rp_voice_announcements_enabled'

function subscribeToVoiceStorage(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('storage', callback)
  window.addEventListener('rp-voice-toggle', callback)
  return () => {
    window.removeEventListener('storage', callback)
    window.removeEventListener('rp-voice-toggle', callback)
  }
}

function getVoiceSnapshot(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const val = localStorage.getItem(STORAGE_KEY)
    if (val !== null) return val === 'true'
  } catch {}
  return true
}

function getVoiceServerSnapshot(): boolean {
  return true
}

const DEFAULT_ENGINE_STATUS: VoiceEngineStatus = {
  supported: false,
  hasHindiVoice: false,
  activeVoiceName: null,
  activeVoiceLang: null,
  isFallback: false,
  audioUnlocked: false,
  notificationPermission: 'unsupported',
}

const noopSubscribe = () => () => {}

export function OrderAnnouncerProvider({ children }: { children: React.ReactNode }) {
  const isVoiceEnabled = useSyncExternalStore(
    subscribeToVoiceStorage,
    getVoiceSnapshot,
    getVoiceServerSnapshot
  )

  const isMounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  )
  const [activeOrders, setActiveOrders] = useState<IncomingOrderInfo[]>([])
  const [serviceRequests, setServiceRequests] = useState<IncomingServiceRequestInfo[]>([])
  const [isSyncing, setIsSyncing] = useState<boolean>(false)

  // Start with default status to prevent SSR vs client hydration mismatch
  const [engineStatus, setEngineStatus] = useState<VoiceEngineStatus>(DEFAULT_ENGINE_STATUS)
  const [isAnnouncing, setIsAnnouncing] = useState(false)
  const [lastAnnouncement, setLastAnnouncement] = useState<string | null>(null)
  const [activeArrival, setActiveArrival] = useState<IncomingOrderInfo | null>(null)
  const [activeServiceCall, setActiveServiceCall] = useState<IncomingServiceRequestInfo | null>(null)
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(true)

  const knownOrderIds = useRef<Set<string>>(new Set())
  const announcedOrderIds = useRef<Set<string>>(new Set())
  const isInitialFetch = useRef<boolean>(true)
  const dismissTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const dismissServiceTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const etagRef = useRef<string | null>(null)

  const knownServiceIds = useRef<Set<string>>(new Set())
  const announcedServiceIds = useRef<Set<string>>(new Set())
  const isInitialServiceFetch = useRef<boolean>(true)
  const serviceEtagRef = useRef<string | null>(null)

  // Sequential Announcement Queue to prevent speech collisions between orders and service calls
  const queueRef = useRef<AnnouncementQueueItem[]>([])
  const isDrainingRef = useRef<boolean>(false)
  const pendingBlockedAnnouncementRef = useRef<AnnouncementQueueItem | null>(null)

  const dismissServiceCall = useCallback(() => {
    if (dismissServiceTimeoutRef.current) {
      clearTimeout(dismissServiceTimeoutRef.current)
    }
    setActiveServiceCall(null)
  }, [])

  // Process announcements sequentially through the FIFO queue
  const drainAnnouncementQueue = useCallback(async () => {
    if (isDrainingRef.current) return
    isDrainingRef.current = true

    while (queueRef.current.length > 0) {
      const item = queueRef.current.shift()
      if (!item) break

      unlockAudio()
      setAudioUnlocked(true)

      if (item.kind === 'order') {
        const order = item.payload
        setActiveArrival(order)

        if (dismissTimeoutRef.current) {
          clearTimeout(dismissTimeoutRef.current)
        }
        dismissTimeoutRef.current = setTimeout(() => {
          setActiveArrival(null)
        }, 7000)

        const speechText = getHindiTableAnnouncement({
          tableLabel: order.tableLabel,
          orderType: order.orderType,
          items: order.items,
        })

        // 1. Android / Browser Notification with Item Dictation
        showOrderNotification({
          orderNumber: order.orderNumber,
          tableLabel: order.tableLabel,
          orderType: order.orderType,
          totalFormatted: order.totalPaise !== undefined ? formatPaise(order.totalPaise) : undefined,
          items: order.items,
          speechAnnouncement: speechText,
          onClick: () => {
            if (typeof window !== 'undefined') {
              window.location.hash = 'orders'
            }
          },
        })

        // 2. Play Hindi voice announcement
        if (isVoiceEnabled && !(typeof window !== 'undefined' && window.AndroidTTS)) {
          const orderIsParcel = order.orderType === 'PARCEL' || isParcelLabel(order.tableLabel)
          setIsAnnouncing(true)
          setLastAnnouncement(
            orderIsParcel
              ? '📦 पार्सल ऑर्डर'
              : order.tableLabel
              ? formatTableDisplay(order.tableLabel)
              : 'काउंटर'
          )
          try {
            const played = await announceOrderInHindi({
              tableLabel: order.tableLabel,
              orderType: order.orderType,
              items: order.items,
              playChimeFirst: true,
              rate: 0.95,
              onStart: () => setIsAnnouncing(true),
              onEnd: () => setIsAnnouncing(false),
            })

            if (!played) {
              pendingBlockedAnnouncementRef.current = item
              announcedOrderIds.current.delete(order.id)
            } else {
              if (
                pendingBlockedAnnouncementRef.current?.kind === 'order' &&
                pendingBlockedAnnouncementRef.current.payload.id === order.id
              ) {
                pendingBlockedAnnouncementRef.current = null
              }
            }
          } catch {
            pendingBlockedAnnouncementRef.current = item
            announcedOrderIds.current.delete(order.id)
            setIsAnnouncing(false)
          }
          await new Promise((r) => setTimeout(r, 400))
        }
      } else {
        // Service Call / Waiter Assistance
        const service = item.payload
        setActiveServiceCall(service)

        if (dismissServiceTimeoutRef.current) {
          clearTimeout(dismissServiceTimeoutRef.current)
        }
        dismissServiceTimeoutRef.current = setTimeout(() => {
          setActiveServiceCall(null)
        }, 8000)

        const speechText = getHindiServiceAnnouncement({
          tableLabel: service.tableLabel,
          type: service.type,
          note: service.note,
        })

        // 1. Android / Browser Notification
        showServiceNotification({
          id: service.id,
          tableLabel: service.tableLabel,
          type: service.type,
          note: service.note,
          speechAnnouncement: speechText,
          onClick: () => {
            if (typeof window !== 'undefined') {
              window.location.hash = 'kitchen'
            }
          },
        })

        // 2. Play Hindi voice announcement for staff
        if (isVoiceEnabled && !(typeof window !== 'undefined' && window.AndroidTTS)) {
          setIsAnnouncing(true)
          setLastAnnouncement(`स्टाफ कॉल: टेबल ${service.tableLabel}`)
          try {
            const played = await announceServiceRequestInHindi({
              tableLabel: service.tableLabel,
              type: service.type,
              note: service.note,
              playChimeFirst: true,
              onStart: () => setIsAnnouncing(true),
              onEnd: () => setIsAnnouncing(false),
            })

            if (!played) {
              pendingBlockedAnnouncementRef.current = item
              announcedServiceIds.current.delete(service.id)
            } else {
              if (
                pendingBlockedAnnouncementRef.current?.kind === 'service' &&
                pendingBlockedAnnouncementRef.current.payload.id === service.id
              ) {
                pendingBlockedAnnouncementRef.current = null
              }
            }
          } catch {
            pendingBlockedAnnouncementRef.current = item
            announcedServiceIds.current.delete(service.id)
            setIsAnnouncing(false)
          }
          await new Promise((r) => setTimeout(r, 400))
        }
      }
    }

    isDrainingRef.current = false
    setIsAnnouncing(false)
  }, [isVoiceEnabled])

  const printerPrefs = useSyncExternalStore(
    subscribePrinterPrefs,
    loadPrinterPrefs,
    getDefaultPrinterPrefs
  )
  const [usbSupported, setUsbSupported] = useState<boolean>(false)
  const [usbDevice, setUsbDevice] = useState<UsbDeviceLike | null>(null)
  const [isAutoPrintLeader, setIsAutoPrintLeader] = useState<boolean>(true)
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false)
  const [printHistory, setPrintHistory] = useState<PrintHistoryEntry[]>([])
  const [pollHealth, setPollHealth] = useState<PollHealthState>({
    status: 'ok',
    consecutiveFailures: 0,
    lastSuccessAt: null,
  })
  const [lastAutoPrintNotice, setLastAutoPrintNotice] = useState<{
    ok: boolean
    text: string
    at: number
  } | null>(null)

  const printerPrefsRef = useRef<PrinterPrefs>(printerPrefs)
  const usbDeviceRef = useRef<UsbDeviceLike | null>(null)
  const broadcastRef = useRef<BroadcastChannel | null>(null)

  useEffect(() => {
    printerPrefsRef.current = printerPrefs
  }, [printerPrefs])

  // WebUSB initial discovery + automatic plug/unplug self-healing
  useEffect(() => {
    let active = true
    const refreshUsb = async () => {
      const supported = isWebUsbSupported()
      if (!active) return
      setUsbSupported(supported)
      if (!supported) {
        usbDeviceRef.current = null
        setUsbDevice(null)
        return
      }
      const dev = await getPairedUsbPrinter()
      if (!active) return
      usbDeviceRef.current = dev
      setUsbDevice(dev)
    }

    Promise.resolve().then(() => {
      if (active) void refreshUsb()
    })
    const unsubscribeUsb = subscribeUsbDeviceChanges(() => {
      if (active) void refreshUsb()
    })
    return () => {
      active = false
      unsubscribeUsb()
    }
  }, [])

  // Cross-tab leader election & BroadcastChannel sync so multiple dashboard tabs never double-print
  useEffect(() => {
    if (typeof window === 'undefined') return
    const tabId = getAutoPrintTabId()
    let active = true

    const syncLeader = () => {
      if (!active) return
      setIsAutoPrintLeader(tryClaimAutoPrintLeader(tabId))
    }

    Promise.resolve().then(syncLeader)
    const timer = window.setInterval(syncLeader, 4000)

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('pmz_autoprint_bus')
        broadcastRef.current = ch
        ch.onmessage = (ev: MessageEvent<{ type?: string; id?: string; entry?: PrintHistoryEntry }>) => {
          if (ev.data?.type === 'printed' && ev.data.id) {
            markAutoPrintedOrder(ev.data.id)
          } else if (ev.data?.type === 'history' && ev.data.entry) {
            const incomingEntry = ev.data.entry
            setPrintHistory((prev) =>
              [incomingEntry, ...prev.filter((x) => x.id !== incomingEntry.id)].slice(0, 10)
            )
          }
        }
      } catch {
        /* BroadcastChannel unavailable */
      }
    }

    const onUnload = () => {
      releaseAutoPrintLeader(tabId)
    }
    window.addEventListener('storage', syncLeader)
    window.addEventListener('beforeunload', onUnload)
    window.addEventListener('pagehide', onUnload)

    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('storage', syncLeader)
      window.removeEventListener('beforeunload', onUnload)
      window.removeEventListener('pagehide', onUnload)
      releaseAutoPrintLeader(tabId)
      try {
        broadcastRef.current?.close()
      } catch {
        /* ignore */
      }
      broadcastRef.current = null
    }
  }, [])

  // Keep counter PC / Android screen awake while Auto-Print is active
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof document === 'undefined') return
    const wakeLockApi = (navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ released: boolean; release: () => Promise<void> }> }
    }).wakeLock
    if (!wakeLockApi) return

    let active = true
    let sentinel: { released: boolean; release: () => Promise<void> } | null = null

    const acquire = async () => {
      const p = printerPrefsRef.current
      if (!active || p.autoPrintTrigger !== 'on_arrive' || !p.keepAwake) {
        if (sentinel && !sentinel.released) {
          await sentinel.release().catch(() => {})
          sentinel = null
        }
        if (active) setWakeLockActive(false)
        return
      }
      if (document.visibilityState !== 'visible') return
      try {
        sentinel = await wakeLockApi.request('screen')
        if (active) setWakeLockActive(true)
      } catch {
        if (active) setWakeLockActive(false)
      }
    }

    Promise.resolve().then(acquire)
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void acquire()
      }
    }
    document.addEventListener('visibilitychange', onVis)

    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVis)
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {})
      }
    }
  }, [printerPrefs.autoPrintTrigger, printerPrefs.keepAwake])

  const updatePrinterPrefs = useCallback((patch: Partial<PrinterPrefs>) => {
    const curr = loadPrinterPrefs()
    const nextTrigger = patch.autoPrintTrigger ?? curr.autoPrintTrigger
    const nextEnabledAt =
      nextTrigger === 'on_arrive'
        ? curr.autoPrintTrigger === 'on_arrive' && curr.autoPrintEnabledAt > 0
          ? curr.autoPrintEnabledAt
          : Date.now()
        : 0
    const next: PrinterPrefs = {
      ...curr,
      ...patch,
      autoPrintEnabledAt: patch.autoPrintEnabledAt ?? nextEnabledAt,
    }
    savePrinterPrefs(next)
  }, [])

  const connectUsb = useCallback(async () => {
    const dev = await connectUsbPrinter()
    usbDeviceRef.current = dev
    setUsbDevice(dev)
    updatePrinterPrefs({ preferWebUsb: true })
    return dev
  }, [updatePrinterPrefs])

  const dismissAutoPrintNotice = useCallback(() => {
    setLastAutoPrintNotice(null)
  }, [])

  const toPrintableOrder = useCallback((order: IncomingOrderInfo): PrintableOrder => {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      tableLabel: order.tableLabel,
      customerName: order.customerName || 'Walk-in Guest',
      customerPhone: order.customerPhone || '',
      notes: order.notes,
      items: order.items || [],
      subtotalPaise: order.subtotalPaise,
      taxPaise: order.taxPaise,
      chargePaise: order.chargePaise,
      totalPaise: order.totalPaise ?? 0,
      paidPaise: order.paidPaise ?? 0,
      refundedPaise: order.refundedPaise ?? 0,
      paymentStatus: order.paymentStatus || 'UNPAID',
      createdAt: order.createdAt || new Date().toISOString(),
      coupon: order.coupon,
      loyalty: order.loyalty,
    }
  }, [])

  const pushHistoryAndNotice = useCallback(
    (entry: PrintHistoryEntry) => {
      setPrintHistory((prev) =>
        [entry, ...prev.filter((x) => x.id !== entry.id)].slice(0, 10)
      )
      try {
        broadcastRef.current?.postMessage({ type: 'history', entry })
      } catch {
        /* ignore */
      }
      setLastAutoPrintNotice({
        ok: entry.status === 'ok',
        text: entry.message,
        at: entry.at,
      })
      window.setTimeout(() => {
        setLastAutoPrintNotice((curr) => (curr?.text === entry.message ? null : curr))
      }, 6500)
    },
    []
  )

  const reprintOrder = useCallback(
    async (order: PrintableOrder, explicitKinds?: PrintTicketKind[]) => {
      const prefs = loadPrinterPrefs()
      const kinds = explicitKinds && explicitKinds.length > 0
        ? explicitKinds
        : getTicketKindsForAuto(prefs.autoPrintWhat)
      let mode: 'usb' | 'browser' = 'browser'
      let warning: string | undefined

      try {
        for (const kind of kinds) {
          const res = await smartPrintTicket(order, kind, prefs, usbDeviceRef.current)
          mode = res.mode
          if (res.warning && !warning) warning = res.warning
        }
        const whatLabel =
          kinds.length === 2 ? 'KOT + Bill' : kinds[0] === 'receipt' ? 'Bill' : 'KOT'
        pushHistoryAndNotice({
          id: `${order.id}:reprint:${Date.now()}`,
          order,
          kinds,
          mode,
          status: warning ? 'warning' : 'ok',
          message: warning
            ? `${order.orderNumber}: ${warning}`
            : `Reprinted ${whatLabel} for ${order.orderNumber}`,
          at: Date.now(),
        })
      } catch (err) {
        pushHistoryAndNotice({
          id: `${order.id}:err:${Date.now()}`,
          order,
          kinds,
          mode,
          status: 'error',
          message:
            err instanceof Error
              ? `Reprint failed for ${order.orderNumber}: ${err.message}`
              : `Reprint failed for ${order.orderNumber}`,
          at: Date.now(),
        })
      }
    },
    [pushHistoryAndNotice]
  )

  const triggerAutoPrintOnArrival = useCallback(
    async (order: IncomingOrderInfo) => {
      const prefs = loadPrinterPrefs()
      if (prefs.autoPrintTrigger !== 'on_arrive') return
      if (order.fulfilment !== 'RECEIVED') return

      // Ensure only ONE tab in this browser profile executes the print
      const isLeader = tryClaimAutoPrintLeader(getAutoPrintTabId())
      setIsAutoPrintLeader(isLeader)
      if (!isLeader) return

      if (hasAutoPrintedOrder(order.id)) return
      if (order.createdAt) {
        const ageMs = Date.now() - new Date(order.createdAt).getTime()
        if (Number.isFinite(ageMs) && ageMs > 15 * 60 * 1000) return
      }

      markAutoPrintedOrder(order.id)
      try {
        broadcastRef.current?.postMessage({ type: 'printed', id: order.id })
      } catch {
        /* ignore */
      }

      const printable = toPrintableOrder(order)

      try {
        const res = await smartPrintOrderAuto(printable, prefs, usbDeviceRef.current)
        const whatLabel =
          res.printedKinds.length === 2
            ? 'KOT + Bill'
            : res.printedKinds[0] === 'receipt'
            ? 'Bill'
            : 'KOT'
        const msgText = res.warning
          ? `${order.orderNumber}: ${res.warning}`
          : `Auto-printed ${whatLabel} for ${order.orderNumber} (${
              res.mode === 'usb' ? 'USB' : prefs.paperWidth
            })`
        pushHistoryAndNotice({
          id: `${order.id}:${Date.now()}`,
          order: printable,
          kinds: res.printedKinds,
          mode: res.mode,
          status: res.warning ? 'warning' : 'ok',
          message: msgText,
          at: Date.now(),
        })
      } catch (err) {
        pushHistoryAndNotice({
          id: `${order.id}:err:${Date.now()}`,
          order: printable,
          kinds: getTicketKindsForAuto(prefs.autoPrintWhat),
          mode: prefs.preferWebUsb && usbDeviceRef.current ? 'usb' : 'browser',
          status: 'error',
          message:
            err instanceof Error
              ? `Auto-print failed for ${order.orderNumber}: ${err.message}`
              : `Auto-print failed for ${order.orderNumber}`,
          at: Date.now(),
        })
      }
    },
    [pushHistoryAndNotice, toPrintableOrder]
  )

  // Core trigger to announce an order
  const announceOrderDirectly = useCallback(
    async (order: IncomingOrderInfo) => {
      if (announcedOrderIds.current.has(order.id)) return
      announcedOrderIds.current.add(order.id)
      knownOrderIds.current.add(order.id)

      void triggerAutoPrintOnArrival(order)
      queueRef.current.push({ kind: 'order', payload: order })
      drainAnnouncementQueue()
    },
    [drainAnnouncementQueue, triggerAutoPrintOnArrival]
  )

  // Core trigger to announce a service request / waiter call
  const announceServiceDirectly = useCallback(
    async (service: IncomingServiceRequestInfo) => {
      if (announcedServiceIds.current.has(service.id)) return
      announcedServiceIds.current.add(service.id)
      knownServiceIds.current.add(service.id)

      queueRef.current.push({ kind: 'service', payload: service })
      drainAnnouncementQueue()
    },
    [drainAnnouncementQueue]
  )

  // Track and react to AudioContext / browser autoplay policy unlock
  useEffect(() => {
    if (typeof window === 'undefined') return

    const handleUnlock = () => {
      unlockAudio()
      setAudioUnlocked(true)
      if (pendingBlockedAnnouncementRef.current) {
        const blocked = pendingBlockedAnnouncementRef.current
        pendingBlockedAnnouncementRef.current = null
        if (blocked.kind === 'order') {
          announceOrderDirectly(blocked.payload)
        } else {
          announceServiceDirectly(blocked.payload)
        }
      }
    }

    window.addEventListener('rp-audio-unlocked', handleUnlock)
    window.addEventListener('pointerdown', handleUnlock, { passive: true })
    window.addEventListener('keydown', handleUnlock, { passive: true })
    window.addEventListener('touchstart', handleUnlock, { passive: true })

    return () => {
      window.removeEventListener('rp-audio-unlocked', handleUnlock)
      window.removeEventListener('pointerdown', handleUnlock)
      window.removeEventListener('keydown', handleUnlock)
      window.removeEventListener('touchstart', handleUnlock)
    }
  }, [announceOrderDirectly, announceServiceDirectly])

  // Keep-alive heartbeat: ping /api/auth/session every 10 minutes to keep restaurant session active indefinitely
  useEffect(() => {
    if (typeof window === 'undefined') return
    const pingSession = async () => {
      try {
        const res = await fetch('/api/auth/session', { cache: 'no-store' })
        if (res.status === 401) {
          setPollHealth({
            status: 'auth_error',
            consecutiveFailures: 1,
            lastSuccessAt: null,
            message: 'Admin login session expired — please sign in again so Auto-Print stays active.',
          })
        }
        if (window.AndroidTTS && typeof window.AndroidTTS.syncCookies === 'function') {
          window.AndroidTTS.syncCookies()
        }
      } catch {}
    }
    pingSession()
    const timer = setInterval(pingSession, 10 * 60 * 1000)
    return () => clearInterval(timer)
  }, [])

  // Listen for speech synthesis voices, audio unlock, and Android native TTS bridge
  useEffect(() => {
    if (typeof window === 'undefined') return

    const updateEngine = () => {
      setEngineStatus(getVoiceEngineStatus())
      setAudioUnlocked(getIsAudioUnlocked())
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', updateEngine)
    }
    window.addEventListener('rp-audio-unlocked', updateEngine)

    const initialTimer = setTimeout(updateEngine, 0)
    const timer = setTimeout(updateEngine, 500)

    return () => {
      clearTimeout(initialTimer)
      clearTimeout(timer)
      if ('speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener('voiceschanged', updateEngine)
      }
      window.removeEventListener('rp-audio-unlocked', updateEngine)
    }
  }, [])

  const toggleVoice = useCallback((forced?: boolean) => {
    unlockAudio()
    setAudioUnlocked(true)
    const current = getVoiceSnapshot()
    const next = forced !== undefined ? forced : !current
    try {
      localStorage.setItem(STORAGE_KEY, String(next))
    } catch {
      /* storage full or private mode */
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('rp-voice-toggle'))
    }
  }, [])

  const requestNotifications = useCallback(async () => {
    unlockAudio()
    setAudioUnlocked(true)
    if (typeof window !== 'undefined' && window.AndroidTTS) {
      try {
        if (typeof window.AndroidTTS.requestNotificationPermission === 'function') {
          window.AndroidTTS.requestNotificationPermission()
        }
      } catch (err) {
        console.warn('[AndroidTTS] permission request error:', err)
      }
    }
    const result = await requestNotificationPermission()
    setEngineStatus((prev) => ({ ...prev, notificationPermission: result }))
  }, [])

  // Test button action
  const testVoice = useCallback(
    async (
      tableLabel = '5',
      items?: Array<{ itemName: string; quantity: number } | string>,
      orderType?: 'DINE_IN' | 'PARCEL'
    ) => {
      unlockAudio()
      setAudioUnlocked(true)
      setIsAnnouncing(true)
      const testIsParcel = orderType === 'PARCEL' || isParcelLabel(tableLabel)
      setLastAnnouncement(testIsParcel ? '📦 पार्सल ऑर्डर' : formatTableDisplay(tableLabel))

      const testOrderNum = String(Math.floor(100 + Math.random() * 900))
      const speechText = getHindiTableAnnouncement({ tableLabel, orderType, items })

      showOrderNotification({
        orderNumber: testOrderNum,
        tableLabel,
        orderType,
        items,
        speechAnnouncement: speechText,
      })

      if (typeof window !== 'undefined' && window.AndroidTTS) {
        setTimeout(() => setIsAnnouncing(false), 3000)
        return
      }

      try {
        await announceOrderInHindi({
          tableLabel,
          orderType,
          items,
          playChimeFirst: true,
          rate: 0.95,
          onStart: () => setIsAnnouncing(true),
          onEnd: () => setIsAnnouncing(false),
        })
      } finally {
        setIsAnnouncing(false)
      }
    },
    []
  )

  // Real-time Background Order Poller (ETag 304, zero Firestore reads)
  const pollActiveOrders = useCallback(async () => {
    try {
      setIsSyncing(true)
      const headers: Record<string, string> = { 'Cache-Control': 'no-cache' }
      if (etagRef.current) {
        headers['If-None-Match'] = etagRef.current
      }

      const res = await fetch(`/api/business/orders?status=active&limit=30`, {
        headers,
      })

      if (res.status === 304) {
        setPollHealth((prev) =>
          prev.status === 'ok' && prev.consecutiveFailures === 0
            ? prev
            : { status: 'ok', consecutiveFailures: 0, lastSuccessAt: Date.now() }
        )
        setIsSyncing(false)
        return
      }

      if (res.status === 401) {
        setPollHealth({
          status: 'auth_error',
          consecutiveFailures: 1,
          lastSuccessAt: null,
          message: 'Session expired — sign in again to keep receiving & auto-printing orders.',
        })
        setIsSyncing(false)
        return
      }

      if (!res.ok) {
        setPollHealth((prev) => {
          const nextFail = prev.consecutiveFailures + 1
          return {
            status: 'server_error',
            consecutiveFailures: nextFail,
            lastSuccessAt: prev.lastSuccessAt,
            message:
              nextFail >= 2
                ? `Temporary sync error (HTTP ${res.status}) — retrying automatically…`
                : prev.message,
          }
        })
        setIsSyncing(false)
        return
      }

      const newEtag = res.headers.get('ETag')
      if (newEtag) etagRef.current = newEtag

      const data = await res.json()
      if (!Array.isArray(data)) {
        setIsSyncing(false)
        return
      }

      setPollHealth({
        status: 'ok',
        consecutiveFailures: 0,
        lastSuccessAt: Date.now(),
      })
      setActiveOrders(data)

      const currentIds = new Set<string>(data.map((o) => o.id))

      if (isInitialFetch.current) {
        knownOrderIds.current = currentIds
        isInitialFetch.current = false
        currentIds.forEach((id) => announcedOrderIds.current.add(id))

        // Catch up any unprinted RECEIVED order that arrived in the last 3 minutes after Auto-Print was turned ON
        // (protects against page refreshes / network reconnects dropping an incoming print).
        const prefs = loadPrinterPrefs()
        if (prefs.autoPrintTrigger === 'on_arrive' && prefs.autoPrintEnabledAt > 0) {
          const cutoffMs = Math.max(prefs.autoPrintEnabledAt, Date.now() - 3 * 60 * 1000)
          const missedRecent = data
            .filter((o) => {
              if (o.fulfilment !== 'RECEIVED') return false
              if (hasAutoPrintedOrder(o.id)) return false
              const createdMs = o.createdAt ? new Date(o.createdAt).getTime() : 0
              return Number.isFinite(createdMs) && createdMs >= cutoffMs
            })
            .reverse()
          for (const recent of missedRecent) {
            void triggerAutoPrintOnArrival(recent)
          }
        }

        setIsSyncing(false)
        return
      }

      const freshOrders: IncomingOrderInfo[] = data.filter(
        (o) => !knownOrderIds.current.has(o.id) && o.fulfilment === 'RECEIVED'
      )

      currentIds.forEach((id) => knownOrderIds.current.add(id))

      if (freshOrders.length > 0) {
        // Print oldest-first if multiple orders arrived together
        for (const fresh of [...freshOrders].reverse()) {
          announceOrderDirectly(fresh)
        }
      }
    } catch {
      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine
      setPollHealth((prev) => {
        const nextFail = prev.consecutiveFailures + 1
        return {
          status: isOnline ? 'server_error' : 'offline',
          consecutiveFailures: nextFail,
          lastSuccessAt: prev.lastSuccessAt,
          message: !isOnline
            ? 'Counter PC is offline — waiting for internet to resume Auto-Print.'
            : nextFail >= 2
            ? 'Network unreachable — retrying live order sync automatically…'
            : prev.message,
        }
      })
    } finally {
      setIsSyncing(false)
    }
  }, [announceOrderDirectly, triggerAutoPrintOnArrival])

  // Real-time Service Requests Poller (Waiter Calls, Drinking Water, Bill)
  const pollServiceRequests = useCallback(async () => {
    try {
      const headers: Record<string, string> = { 'Cache-Control': 'no-cache' }
      if (serviceEtagRef.current) {
        headers['If-None-Match'] = serviceEtagRef.current
      }

      const res = await fetch(`/api/business/service-requests?status=OPEN`, {
        headers,
      })

      if (res.status === 304 || !res.ok) return

      const newEtag = res.headers.get('ETag')
      if (newEtag) serviceEtagRef.current = newEtag

      const data = await res.json()
      if (!Array.isArray(data)) return

      const currentIds = new Set<string>(data.map((r) => r.id))
      setServiceRequests(data)

      if (isInitialServiceFetch.current) {
        knownServiceIds.current = currentIds
        currentIds.forEach((id) => announcedServiceIds.current.add(id))
        isInitialServiceFetch.current = false
        return
      }

      const freshRequests: IncomingServiceRequestInfo[] = data.filter(
        (r) => !knownServiceIds.current.has(r.id) && r.status === 'OPEN'
      )

      currentIds.forEach((id) => knownServiceIds.current.add(id))

      if (freshRequests.length > 0) {
        for (const fresh of freshRequests) {
          announceServiceDirectly(fresh)
        }
      }
    } catch {
      // network retry on next tick
    }
  }, [announceServiceDirectly])

  const refreshActiveOrders = useCallback(async () => {
    await Promise.allSettled([pollActiveOrders(), pollServiceRequests()])
  }, [pollActiveOrders, pollServiceRequests])

  useEffect(() => {
    let timer: NodeJS.Timeout
    let active = true

    Promise.resolve().then(() => {
      if (!active) return
      pollActiveOrders()
      pollServiceRequests()
    })

    const scheduleNext = () => {
      if (!active) return
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      // 6s when active; if auto-print on arrival is enabled, keep hidden poll at 10s so incoming orders still print promptly
      const hiddenDelayMs = printerPrefsRef.current.autoPrintTrigger === 'on_arrive' ? 10000 : 25000
      const delayMs = isHidden ? hiddenDelayMs : 6000
      timer = setTimeout(async () => {
        await Promise.allSettled([pollActiveOrders(), pollServiceRequests()])
        scheduleNext()
      }, delayMs)
    }

    scheduleNext()

    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (typeof navigator !== 'undefined' && !navigator.onLine) return
      pollActiveOrders()
      pollServiceRequests()
    }
    const onOffline = () => {
      setPollHealth((prev) => ({
        status: 'offline',
        consecutiveFailures: Math.max(1, prev.consecutiveFailures),
        lastSuccessAt: prev.lastSuccessAt,
        message: 'Counter PC is offline — Auto-Print will resume automatically on reconnect.',
      }))
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    window.addEventListener('online', onVisible)
    window.addEventListener('offline', onOffline)

    return () => {
      active = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener('online', onVisible)
      window.removeEventListener('offline', onOffline)
    }
  }, [pollActiveOrders, pollServiceRequests])

  const hasAndroid = isMounted && typeof window !== 'undefined' && !!window.AndroidTTS

  return (
    <OrderAnnouncerContext.Provider
      value={{
        isVoiceEnabled,
        toggleVoice,
        engineStatus,
        isAnnouncing,
        lastAnnouncement,
        activeArrival,
        activeServiceCall,
        dismissServiceCall,
        testVoice,
        requestNotifications,
        announceOrderDirectly,
        announceServiceDirectly,
        activeOrders,
        serviceRequests,
        refreshActiveOrders,
        isSyncing,
        audioUnlocked,
        printerPrefs,
        updatePrinterPrefs,
        usbSupported,
        usbDevice,
        connectUsb,
        lastAutoPrintNotice,
        dismissAutoPrintNotice,
        isAutoPrintLeader,
        wakeLockActive,
        pollHealth,
        printHistory,
        reprintOrder,
      }}
    >
      {/* 1. Main Dashboard Content (Guaranteed to be Child 0 on both Server and Client) */}
      {children}

      {/* 2. Floating Audio Unlock Banner: Strictly mounted client-side to eliminate hydration mismatch */}
      {isMounted && !audioUnlocked && !hasAndroid && isVoiceEnabled && (
        <div
          onClick={() => {
            unlockAudio()
            setAudioUnlocked(true)
            playRestaurantChime(0.2)
            if (pendingBlockedAnnouncementRef.current) {
              const blocked = pendingBlockedAnnouncementRef.current
              pendingBlockedAnnouncementRef.current = null
              if (blocked.kind === 'order') {
                announceOrderDirectly(blocked.payload)
              } else {
                announceServiceDirectly(blocked.payload)
              }
            }
          }}
          className="fixed top-3 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] bg-gradient-to-r from-amber-950/95 via-slate-900/95 to-amber-950/95 border border-amber-500/50 shadow-2xl shadow-black/80 rounded-2xl p-3 text-white flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-3 duration-300 cursor-pointer backdrop-blur"
          role="alert"
          title="Click to enable voice alerts"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0 animate-pulse">
              <Volume2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-100 truncate">Audio is paused by browser</p>
              <p className="text-[10px] text-amber-300/80">Tap anywhere to enable live Hindi voice alerts</p>
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              unlockAudio()
              setAudioUnlocked(true)
              playRestaurantChime(0.2)
              if (pendingBlockedAnnouncementRef.current) {
                const blocked = pendingBlockedAnnouncementRef.current
                pendingBlockedAnnouncementRef.current = null
                if (blocked.kind === 'order') {
                  announceOrderDirectly(blocked.payload)
                } else {
                  announceServiceDirectly(blocked.payload)
                }
              }
            }}
            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black shrink-0 transition-transform active:scale-95 cursor-pointer shadow-md"
          >
            Enable Sound
          </button>
        </div>
      )}

      {/* 3. Floating Active Service Call Heads-Up Alert on Admin Dashboard */}
      {isMounted && activeServiceCall && (
        <div
          onClick={dismissServiceCall}
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 border-2 border-amber-300 shadow-2xl shadow-black/80 rounded-2xl p-3.5 text-white flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-4 duration-300 cursor-pointer backdrop-blur ring-4 ring-amber-500/30"
          role="alert"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/20 text-white flex items-center justify-center shrink-0 animate-bounce">
              <Bell className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-wider text-amber-100 flex items-center gap-1.5">
                <span>🔔 स्टाफ सहायता कॉल</span>
                <span className="bg-white/30 px-1.5 py-0.5 rounded text-[10px]">
                  टेबल {activeServiceCall.tableLabel}
                </span>
              </p>
              <p className="text-sm font-bold truncate">
                {activeServiceCall.type === 'water'
                  ? '💧 Drinking Water (पीने का पानी)'
                  : activeServiceCall.type === 'bill'
                  ? '🧾 Request Bill (बिल)'
                  : activeServiceCall.type === 'assistance'
                  ? '🙋 Waiter Call (वेटर)'
                  : activeServiceCall.type === 'cleaning'
                  ? '🧹 Clean Table (सफाई)'
                  : (SERVICE_REQUEST_ENGLISH_LABELS as Record<string, string>)[activeServiceCall.type] ||
                    '🍴 Cutlery / Plates'}
              </p>
              {activeServiceCall.note && (
                <p className="text-xs text-amber-100/90 italic truncate">
                  &ldquo;{activeServiceCall.note}&rdquo;
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              dismissServiceCall()
            }}
            className="px-2.5 py-1 rounded-xl bg-white text-stone-900 text-xs font-black shrink-0 hover:bg-amber-100 cursor-pointer"
          >
            Acknowledge
          </button>
        </div>
      )}
    </OrderAnnouncerContext.Provider>
  )
}

export function useOrderAnnouncer() {
  const context = useContext(OrderAnnouncerContext)
  if (!context) {
    throw new Error('useOrderAnnouncer must be used within an OrderAnnouncerProvider')
  }
  return context
}
