'use client'

import { useState } from 'react'
import {
  Printer,
  Usb,
  Zap,
  Copy,
  SlidersHorizontal,
  Download,
  X,
  CheckCircle2,
  Receipt,
  ChefHat,
  Layers,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import {
  type AutoPrintTrigger,
  type AutoPrintWhat,
  createSampleOrder,
  downloadWindowsKioskBat,
  smartPrintOrderAuto,
  smartPrintTicket,
} from '@/lib/ordering/thermalPrint'
import { useOrderAnnouncer } from './OrderAnnouncerContext'

interface ThermalPrinterControlsProps {
  compact?: boolean
  onClose?: () => void
  onNotice?: (ok: boolean, text: string) => void
}

const TRIGGER_OPTIONS: Array<{
  value: AutoPrintTrigger
  label: string
  hint: string
}> = [
  { value: 'off', label: 'Off (Manual)', hint: 'Print via KOT / Bill buttons' },
  { value: 'on_arrive', label: 'Auto on New Order', hint: 'Prints as soon as order lands' },
  { value: 'on_accept', label: 'On Accept Order', hint: 'Prints when you tap Accept' },
]

const WHAT_OPTIONS: Array<{
  value: AutoPrintWhat
  label: string
  icon: 'kot' | 'bill' | 'both'
}> = [
  { value: 'kitchen', label: 'KOT Only', icon: 'kot' },
  { value: 'receipt', label: 'Bill Only', icon: 'bill' },
  { value: 'both', label: 'KOT + Bill', icon: 'both' },
]

/**
 * Shared thermal printer & automatic-printing setup panel for both the dashboard
 * header popover and the Orders tab setup drawer.
 */
export default function ThermalPrinterControls({
  compact = false,
  onClose,
  onNotice,
}: ThermalPrinterControlsProps) {
  const {
    printerPrefs,
    updatePrinterPrefs,
    usbSupported,
    usbDevice,
    connectUsb,
    isAutoPrintLeader,
    wakeLockActive,
    printHistory,
    reprintOrder,
  } = useOrderAnnouncer()
  const [kioskCopied, setKioskCopied] = useState(false)
  const [batDownloaded, setBatDownloaded] = useState(false)
  const [localMsg, setLocalMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const reportNotice = (ok: boolean, text: string) => {
    setLocalMsg({ ok, text })
    window.setTimeout(() => {
      setLocalMsg((curr) => (curr?.text === text ? null : curr))
    }, 5000)
    onNotice?.(ok, text)
  }

  const handleConnectUsb = async () => {
    try {
      const dev = await connectUsb()
      reportNotice(
        true,
        `USB printer paired: ${dev.productName || `Device ${dev.vendorId.toString(16)}`}`
      )
    } catch (err) {
      reportNotice(
        false,
        err instanceof Error ? err.message : 'Could not pair USB printer'
      )
    }
  }

  const paperLabel = (w: string) =>
    w === 'auto' ? 'Auto-Fit' : w === 'a4' ? 'A4' : w

  const handleTestPrint = async () => {
    const sample = createSampleOrder()
    const res =
      printerPrefs.autoPrintTrigger !== 'off'
        ? await smartPrintOrderAuto(sample, printerPrefs, usbDevice)
        : await smartPrintTicket(sample, 'kitchen', printerPrefs, usbDevice)

    if (res.warning) {
      reportNotice(false, res.warning)
    } else if (res.mode === 'usb') {
      reportNotice(true, `Sent test ticket via WebUSB (${paperLabel(printerPrefs.paperWidth)})`)
    } else {
      reportNotice(true, `Sent test ticket (${paperLabel(printerPrefs.paperWidth)})`)
    }
  }

  const handleDownloadBat = () => {
    downloadWindowsKioskBat()
    setBatDownloaded(true)
    reportNotice(
      true,
      'Downloaded Zaika-AutoPrint-Chrome.bat — double-click it to open Chrome with silent auto-printing.'
    )
    window.setTimeout(() => setBatDownloaded(false), 3000)
  }

  return (
    <div className={compact ? 'space-y-3 text-xs' : 'space-y-3.5 text-xs'}>
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2 flex-wrap">
              <span>Auto-Print &amp; Thermal POS Setup</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  printerPrefs.autoPrintTrigger === 'on_arrive'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : usbDevice && printerPrefs.preferWebUsb
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                }`}
              >
                {printerPrefs.autoPrintTrigger === 'on_arrive'
                  ? `Auto-Print LIVE · ${paperLabel(printerPrefs.paperWidth)}`
                  : usbDevice && printerPrefs.preferWebUsb
                  ? `USB · ${paperLabel(printerPrefs.paperWidth)}`
                  : `${paperLabel(printerPrefs.paperWidth)} Ready`}
              </span>
            </h3>
            {!compact && (
              <p className="text-[11px] text-slate-400 mt-0.5">
                Automatically prints &amp; queues incoming orders on your 80mm / 58mm thermal printer.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {printHistory[0] && (
            <button
              type="button"
              onClick={() => void reprintOrder(printHistory[0].order, printHistory[0].kinds)}
              className="h-7 sm:h-8 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              title={`Reprint last ticket (${printHistory[0].order.orderNumber})`}
            >
              <RotateCcw className="w-3 h-3" />
              Reprint Last
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleTestPrint()}
            className="h-7 sm:h-8 px-2.5 sm:px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Printer className="w-3.5 h-3.5 text-emerald-400" />
            Test Print ({paperLabel(printerPrefs.paperWidth)})
          </button>
          {usbSupported && (
            <button
              type="button"
              onClick={handleConnectUsb}
              className="h-7 sm:h-8 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Usb className="w-3.5 h-3.5" />
              {usbDevice ? 'Switch USB' : 'Pair USB'}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Close printer settings"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {compact && localMsg && (
        <div
          className={`px-2.5 py-2 rounded-xl border text-[11px] flex items-center gap-1.5 ${
            localMsg.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{localMsg.text}</span>
        </div>
      )}

      {/* Controls Grid */}
      <div className={compact ? 'space-y-2.5' : 'grid grid-cols-1 lg:grid-cols-3 gap-3'}>
        {/* 1. Trigger Mode */}
        <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-amber-400" /> Automatic Trigger
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {TRIGGER_OPTIONS.map((opt) => {
              const active = printerPrefs.autoPrintTrigger === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updatePrinterPrefs({ autoPrintTrigger: opt.value })}
                  title={opt.hint}
                  className={`px-2 py-2 rounded-lg text-[11px] font-bold border text-center cursor-pointer transition-all leading-tight ${
                    active
                      ? opt.value === 'on_arrive'
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 shadow-sm shadow-emerald-500/20'
                        : 'bg-amber-500/20 border-amber-500 text-amber-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
          <p className="text-[10.5px] text-slate-400 leading-snug">
            {TRIGGER_OPTIONS.find((o) => o.value === printerPrefs.autoPrintTrigger)?.hint}
          </p>
        </div>

        {/* 2. Ticket Content + Paper Width */}
        <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-slate-200">Auto-Print Slip</span>
            <div className="flex items-center gap-1 flex-wrap">
              {([
                { value: 'auto', label: 'Auto' },
                { value: '58mm', label: '58mm' },
                { value: '76mm', label: '76mm' },
                { value: '80mm', label: '80mm' },
                { value: 'a4', label: 'A4' },
              ] as const).map((w) => (
                <button
                  key={w.value}
                  type="button"
                  onClick={() => updatePrinterPrefs({ paperWidth: w.value })}
                  title={
                    w.value === 'auto'
                      ? 'Automatically adapts layout to any printer paper size'
                      : `Format slip for ${w.label} paper`
                  }
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-colors ${
                    printerPrefs.paperWidth === w.value
                      ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {WHAT_OPTIONS.map((opt) => {
              const active = printerPrefs.autoPrintWhat === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updatePrinterPrefs({ autoPrintWhat: opt.value })}
                  className={`h-8 px-1.5 rounded-lg text-[11px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    active
                      ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.icon === 'kot' ? (
                    <ChefHat className="w-3 h-3" />
                  ) : opt.icon === 'bill' ? (
                    <Receipt className="w-3 h-3" />
                  ) : (
                    <Layers className="w-3 h-3" />
                  )}
                  <span>{opt.label}</span>
                </button>
              )
            })}
          </div>

          {usbDevice && (
            <div className="flex items-center justify-between pt-0.5 text-[10.5px]">
              <span className="text-slate-400">
                Transport:{' '}
                <strong className="text-slate-200">
                  {printerPrefs.preferWebUsb ? 'Direct WebUSB' : 'Chrome Print Driver'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => updatePrinterPrefs({ preferWebUsb: !printerPrefs.preferWebUsb })}
                className="text-amber-300 hover:text-amber-200 font-bold cursor-pointer underline"
              >
                Switch
              </button>
            </div>
          )}
        </div>

        {/* 3. Silent Zero-Dialog Chrome Kiosk Launcher */}
        <div className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 flex flex-col justify-between gap-2">
          <div>
            <span className="text-[11px] font-bold text-slate-200 block">
              Zero-Click Silent Printing (Windows Chrome)
            </span>
            <p className="text-[10.5px] text-slate-400 mt-0.5 leading-snug">
              Open POS using our isolated Chrome launcher (<code className="text-amber-300">--kiosk-printing</code>) so prints cut immediately with no popup box.
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={handleDownloadBat}
              className="flex-1 h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-sm"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              {batDownloaded ? 'Downloaded (.bat)!' : 'Download Silent Chrome (.bat)'}
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText('--kiosk-printing')
                setKioskCopied(true)
                window.setTimeout(() => setKioskCopied(false), 2000)
              }}
              className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
              title="Copy --kiosk-printing Chrome flag"
            >
              <Copy className="w-3 h-3" />
              {kioskCopied ? 'Copied' : 'Flag'}
            </button>
          </div>
        </div>
      </div>

      {/* Reliability Status Row + Recent Print Recovery */}
      <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold ${
              isAutoPrintLeader
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            {isAutoPrintLeader
              ? 'Active Print Tab (Multi-tab Lock)'
              : 'Synced (Another Tab Printing)'}
          </span>
          <button
            type="button"
            onClick={() => updatePrinterPrefs({ keepAwake: !printerPrefs.keepAwake })}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer transition-colors ${
              printerPrefs.keepAwake
                ? wakeLockActive
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
            title="Prevent screen sleep while Auto-Print is ON"
          >
            Screen Stay-Awake: {printerPrefs.keepAwake ? (wakeLockActive ? 'ACTIVE' : 'ON') : 'OFF'}
          </button>
        </div>

        {printHistory.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-slate-400 font-semibold">Recent:</span>
            {printHistory.slice(0, compact ? 2 : 4).map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => void reprintOrder(entry.order, entry.kinds)}
                className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                title={`Click to reprint ${entry.order.orderNumber} (${entry.kinds.join('+')})`}
              >
                <RotateCcw className="w-2.5 h-2.5 text-amber-400" />
                <span>{entry.order.orderNumber}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
