'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  X,
  Search,
  Plus,
  Minus,
  Trash2,
  ChefHat,
  Printer,
  CheckCircle2,
  UtensilsCrossed,
  Package,
  UserCheck,
  PhoneOff,
  Tag,
  Banknote,
  Loader2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  COUPON_CATALOG,
  compareTableLabels,
  computeQuoteWithDiscounts,
  evaluateCoupon,
  formatPaise,
  formatTableDisplay,
} from '@/lib/ordering/rules.mjs'

interface MenuCategory {
  id: string
  name: string
  position?: number
  active?: boolean
}

interface OptionChoice {
  id: string
  name: string
  pricePaise: number
}

interface OptionGroup {
  id: string
  name: string
  type: 'single' | 'multi'
  required: boolean
  min: number
  max: number
  choices: OptionChoice[]
}

interface AdminMenuItem {
  id: string
  categoryId: string | null
  name: string
  pricePaise: number
  available: boolean
  visible: boolean
  veg?: 'veg' | 'nonveg' | 'egg' | 'none'
  options?: OptionGroup[]
}

interface CartEntry {
  key: string
  item: AdminMenuItem
  quantity: number
  selections: Array<{ groupId: string; optionId: string; optionName: string; pricePaise: number }>
}

export interface CreatedReceptionOrder {
  id: string
  orderNumber: string
  orderType?: 'DINE_IN' | 'PARCEL'
  tableId: string | null
  tableLabel: string | null
  customerName: string
  customerPhone: string
  items: Array<{
    itemName: string
    quantity: number
    lineTotalPaise?: number
    options?: Array<{ optionName: string }>
  }>
  subtotalPaise: number
  taxPaise: number
  chargePaise: number
  discountPaise?: number
  coupon?: { code: string; title?: string; discountPaise: number } | null
  loyalty?: { rewardName?: string | null; discountPaise?: number; pointsUsed?: number } | null
  totalPaise: number
  paidPaise: number
  refundedPaise: number
  paymentStatus: string
  fulfilment: string
  notes?: string
  createdAt: string
}

export type ReceptionPrintMode = 'both' | 'kitchen' | 'receipt' | 'none'

interface ReceptionOrderModalProps {
  isOpen: boolean
  onClose: () => void
  tables: Array<{ id: string; label: string }>
  onCreated: (order: CreatedReceptionOrder, printMode: ReceptionPrintMode) => void
}

function VegDot({ veg }: { veg?: string }) {
  if (!veg || veg === 'none') return null
  const isVeg = veg === 'veg'
  const isEgg = veg === 'egg'
  const color = isVeg ? 'border-emerald-400 text-emerald-400' : isEgg ? 'border-amber-400 text-amber-400' : 'border-rose-400 text-rose-400'
  const fill = isVeg ? 'bg-emerald-400' : isEgg ? 'bg-amber-400' : 'bg-rose-400'
  return (
    <span className={`w-3.5 h-3.5 rounded-[3px] border ${color} inline-flex items-center justify-center shrink-0`}>
      <span className={`w-1.5 h-1.5 rounded-full ${fill}`} />
    </span>
  )
}

export default function ReceptionOrderModal({
  isOpen,
  onClose,
  tables,
  onCreated,
}: ReceptionOrderModalProps) {
  const [categories, setCategories] = useState<MenuCategory[]>([])
  const [menuItems, setMenuItems] = useState<AdminMenuItem[]>([])
  const [loadingMenu, setLoadingMenu] = useState(false)
  const [menuLoadedOnce, setMenuLoadedOnce] = useState(false)

  const [search, setSearch] = useState('')
  const [selectedCat, setSelectedCat] = useState('all')
  const [cart, setCart] = useState<CartEntry[]>([])

  // Option picker popup state for customizable items
  const [customItem, setCustomItem] = useState<AdminMenuItem | null>(null)
  const [pickedOptions, setPickedOptions] = useState<Record<string, string[]>>({})

  // Guest / Table / Counter / Parcel fields (no phone needed!)
  const [placement, setPlacement] = useState<'table' | 'counter' | 'parcel'>('table')
  const [selectedTableId, setSelectedTableId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [couponCode, setCouponCode] = useState<string | null>(null)
  const [markPaid, setMarkPaid] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI_COUNTER' | 'CARD_COUNTER'>('CASH')
  const [serviceChargePaise, setServiceChargePaise] = useState(0)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [idemKey, setIdemKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : ''
  )

  const sortedTables = useMemo(
    () => [...tables].sort((a, b) => compareTableLabels(a.label, b.label)),
    [tables]
  )

  const loadCatalog = async (force = false) => {
    if (menuLoadedOnce && !force) return
    setLoadingMenu(true)
    try {
      const [catsRes, itemsRes, cfgRes] = await Promise.all([
        fetch('/api/business/order-menu/categories', { cache: 'no-store' }),
        fetch('/api/business/order-menu/items', { cache: 'no-store' }),
        fetch('/api/business/ordering-config', { cache: 'no-store' }),
      ])
      const catsData = await catsRes.json().catch(() => [])
      const itemsData = await itemsRes.json().catch(() => [])
      const cfgData = await cfgRes.json().catch(() => null)
      if (Array.isArray(catsData)) setCategories(catsData)
      if (Array.isArray(itemsData)) setMenuItems(itemsData.filter((i) => i.visible !== false))
      if (cfgData && typeof cfgData.serviceChargePaise === 'number') {
        setServiceChargePaise(cfgData.serviceChargePaise)
      }
      setMenuLoadedOnce(true)
    } catch {
      setError('Could not load menu items. Please retry.')
    } finally {
      setLoadingMenu(false)
    }
  }

  useEffect(() => {
    if (!isOpen || menuLoadedOnce) return
    const raf = requestAnimationFrame(() => {
      void loadCatalog()
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, menuLoadedOnce])

  const effectiveTableId = selectedTableId || sortedTables[0]?.id || ''

  const filteredDishes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return menuItems.filter((item) => {
      if (selectedCat !== 'all' && (item.categoryId || '') !== selectedCat) return false
      if (q && !item.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [menuItems, selectedCat, search])

  const addDishDirectly = (item: AdminMenuItem) => {
    const groups = item.options || []
    if (groups.length > 0) {
      const defaults: Record<string, string[]> = {}
      for (const g of groups) {
        defaults[g.id] = g.required && g.choices[0] ? [g.choices[0].id] : []
      }
      setPickedOptions(defaults)
      setCustomItem(item)
      return
    }
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === item.id)
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, quantity: Math.min(20, c.quantity + 1) } : c))
      }
      return [...prev, { key: item.id, item, quantity: 1, selections: [] }]
    })
  }

  const confirmCustomItemAdd = () => {
    if (!customItem) return
    const groups = customItem.options || []
    const selections: CartEntry['selections'] = []
    for (const g of groups) {
      const ids = pickedOptions[g.id] || []
      for (const optId of ids) {
        const ch = g.choices.find((c) => c.id === optId)
        if (ch) {
          selections.push({ groupId: g.id, optionId: ch.id, optionName: ch.name, pricePaise: ch.pricePaise })
        }
      }
    }
    const sig = [...selections]
      .sort((a, b) => a.groupId.localeCompare(b.groupId) || a.optionId.localeCompare(b.optionId))
      .map((s) => `${s.groupId}:${s.optionId}`)
      .join('|')
    const key = sig ? `${customItem.id}__${sig}` : customItem.id
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key)
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, quantity: Math.min(20, c.quantity + 1) } : c))
      }
      return [...prev, { key, item: customItem, quantity: 1, selections }]
    })
    setCustomItem(null)
  }

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, quantity: Math.min(20, c.quantity + delta) } : c))
        .filter((c) => c.quantity > 0)
    )
  }

  const getDishTotalQty = (itemId: string) =>
    cart.filter((c) => c.item.id === itemId).reduce((sum, c) => sum + c.quantity, 0)

  const resolvedOrderType: 'DINE_IN' | 'PARCEL' = placement === 'parcel' ? 'PARCEL' : 'DINE_IN'

  const quoteLines = useMemo(
    () =>
      cart.map((c) => ({
        item: { pricePaise: c.item.pricePaise },
        quantity: c.quantity,
        selections: c.selections.map((s) => ({ pricePaise: s.pricePaise })),
      })),
    [cart]
  )

  const rawSubtotalPaise = useMemo(
    () =>
      quoteLines.reduce(
        (s, l) => s + (l.item.pricePaise + l.selections.reduce((o, x) => o + x.pricePaise, 0)) * l.quantity,
        0
      ),
    [quoteLines]
  )

  const couponEval = useMemo(() => {
    if (!couponCode) return { valid: false, discountPaise: 0, message: '', coupon: null }
    return evaluateCoupon(couponCode, { subtotalPaise: rawSubtotalPaise, orderType: resolvedOrderType })
  }, [couponCode, rawSubtotalPaise, resolvedOrderType])

  const quote = useMemo(
    () =>
      computeQuoteWithDiscounts(quoteLines, 0, serviceChargePaise, {
        couponDiscountPaise: couponEval.valid ? couponEval.discountPaise : 0,
        loyaltyDiscountPaise: 0,
      }),
    [quoteLines, serviceChargePaise, couponEval]
  )

  const resetForm = () => {
    setCart([])
    setCustomerName('')
    setCustomerPhone('')
    setNotes('')
    setCouponCode(null)
    setMarkPaid(false)
    setError(null)
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      setIdemKey(crypto.randomUUID())
    }
  }

  const submitOrder = async (printMode: ReceptionPrintMode) => {
    if (cart.length === 0) {
      setError('Add at least one dish before placing the order.')
      return
    }
    if (placement === 'table' && sortedTables.length > 0 && !effectiveTableId) {
      setError('Select a dining table or switch to Counter / Parcel.')
      return
    }

    setSubmitting(true)
    setError(null)

    const currentKey =
      idemKey || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : '')

    try {
      const selectedTableObj = sortedTables.find((t) => t.id === effectiveTableId) || null
      const res = await fetch('/api/business/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderType: resolvedOrderType,
          tableId: placement === 'table' && selectedTableObj ? selectedTableObj.id : null,
          tableLabel:
            placement === 'parcel'
              ? 'Parcel'
              : placement === 'table' && selectedTableObj
              ? selectedTableObj.label
              : 'Counter',
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          notes: notes.trim() || undefined,
          idempotencyKey: currentKey,
          couponCode: couponEval.valid && couponCode ? couponCode : undefined,
          initialStatus: 'ACCEPTED',
          markPaid,
          paymentMethod: markPaid ? paymentMethod : undefined,
          items: cart.map((c) => ({
            itemId: c.item.id,
            quantity: c.quantity,
            selections: c.selections.map((s) => ({ groupId: s.groupId, optionId: s.optionId })),
          })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.order) {
        setError(data?.error || 'Could not create order')
        return
      }
      resetForm()
      onCreated(data.order as CreatedReceptionOrder, printMode)
      onClose()
    } catch {
      setError('Network error while creating reception order')
    } finally {
      setSubmitting(false)
    }
  }

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Bar */}
        <div className="px-4 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center shrink-0">
              <ChefHat className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
                <span>Reception Desk Order (POS)</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  No Phone Needed
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Take walk-in / table / parcel orders on guest&apos;s behalf &amp; print KOT + Bill immediately
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => loadCatalog(true)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
              title="Refresh menu items"
            >
              <RefreshCw className={`w-4 h-4 ${loadingMenu ? 'animate-spin text-amber-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close reception POS"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Two-Pane POS Workspace */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* LEFT PANE: Dish Search & Grid */}
          <div className="lg:col-span-7 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-slate-800">
            {/* Search & Category Pills */}
            <div className="p-3 border-b border-slate-800 space-y-2.5 bg-slate-900/70 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search menu item (e.g. biryani, paneer, naan, roll)…"
                  className="bg-slate-950 border-slate-800 text-white pl-9 h-9 text-xs rounded-xl"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedCat('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer border transition-colors ${
                    selectedCat === 'all'
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  All ({menuItems.length})
                </button>
                {categories
                  .filter((c) => c.active !== false)
                  .map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCat(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer border transition-colors ${
                        selectedCat === cat.id
                          ? 'bg-amber-500 text-slate-950 border-amber-400'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
              </div>
            </div>

            {/* Menu Items List */}
            <div className="flex-1 overflow-y-auto p-3">
              {loadingMenu && menuItems.length === 0 ? (
                <div className="py-16 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                  Loading live menu…
                </div>
              ) : filteredDishes.length === 0 ? (
                <div className="py-16 text-center text-slate-500 text-xs">
                  No menu items match &ldquo;{search}&rdquo;.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredDishes.map((item) => {
                    const qtyInCart = getDishTotalQty(item.id)
                    const soldOut = item.available === false
                    const hasOpts = (item.options || []).length > 0
                    return (
                      <div
                        key={item.id}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                          qtyInCart > 0
                            ? 'bg-amber-500/10 border-amber-500/45'
                            : 'bg-slate-950/75 border-slate-800/90 hover:border-slate-700'
                        } ${soldOut ? 'opacity-50' : ''}`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <VegDot veg={item.veg} />
                            <p className="text-xs font-bold text-slate-100 truncate">{item.name}</p>
                          </div>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs font-extrabold text-amber-300">
                              {formatPaise(item.pricePaise)}
                            </span>
                            {hasOpts && (
                              <span className="text-[9.5px] font-semibold text-slate-400">+ options</span>
                            )}
                            {soldOut && (
                              <span className="text-[9.5px] font-bold text-rose-400 uppercase">Out of stock</span>
                            )}
                          </div>
                        </div>

                        {qtyInCart > 0 && !hasOpts ? (
                          <div className="inline-flex items-center gap-1 bg-slate-900 border border-amber-500/40 rounded-lg px-1 py-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.id, -1)}
                              className="p-1 text-amber-300 hover:text-white cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="text-xs font-black text-white px-1">{qtyInCart}</span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.id, 1)}
                              className="p-1 text-amber-300 hover:text-white cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={soldOut}
                            onClick={() => addDishDirectly(item)}
                            className="h-8 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-black text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{qtyInCart > 0 ? `Add (${qtyInCart})` : 'Add'}</span>
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT PANE: Walk-In Details, Cart, Discounts & Print Actions */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-slate-950/60">
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              {error && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Order Placement: Table / Counter / Parcel */}
              <div className="space-y-2 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPlacement('table')}
                    className={`py-2 px-2 rounded-lg text-[11px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      placement === 'table'
                        ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <UtensilsCrossed className="w-3.5 h-3.5" />
                    <span>Dine-In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlacement('counter')}
                    className={`py-2 px-2 rounded-lg text-[11px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      placement === 'counter'
                        ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Counter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlacement('parcel')}
                    className={`py-2 px-2 rounded-lg text-[11px] font-bold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      placement === 'parcel'
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Parcel</span>
                  </button>
                </div>

                {placement === 'table' && (
                  <select
                    value={effectiveTableId}
                    onChange={(e) => setSelectedTableId(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white px-2.5 cursor-pointer"
                  >
                    {sortedTables.length === 0 ? (
                      <option value="">No tables configured (uses Counter)</option>
                    ) : (
                      sortedTables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {formatTableDisplay(t.label)}
                        </option>
                      ))
                    )}
                  </select>
                )}
              </div>

              {/* Walk-in Guest Details (No Phone Required) */}
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-200 flex items-center gap-1.5">
                    <PhoneOff className="w-3.5 h-3.5 text-emerald-400" />
                    Guest Info (Phone Optional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setCustomerName('Walk-in Guest')}
                    className="text-[10px] font-bold text-amber-400 hover:underline cursor-pointer"
                  >
                    Default: Walk-in
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Guest name (or Walk-in Guest)"
                    className="bg-slate-950 border-slate-800 text-white h-8.5 text-xs rounded-lg"
                  />
                  <Input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    inputMode="numeric"
                    placeholder="Phone (leave blank if none)"
                    className="bg-slate-950 border-slate-800 text-white h-8.5 text-xs rounded-lg"
                  />
                </div>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Kitchen note (optional, e.g. less spicy, pack chutney separate)"
                  className="bg-slate-950 border-slate-800 text-white h-8.5 text-xs rounded-lg"
                />
              </div>

              {/* Cart Items */}
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">
                    Selected Items ({cart.reduce((s, c) => s + c.quantity, 0)})
                  </span>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCart([])}
                      className="text-[10.5px] font-semibold text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Clear
                    </button>
                  )}
                </div>

                {cart.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-3 text-center">
                    Tap dishes on the left to add them to this reception order.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-800/80 max-h-40 overflow-y-auto pr-0.5">
                    {cart.map((c) => {
                      const unitPaise =
                        c.item.pricePaise + c.selections.reduce((s, o) => s + o.pricePaise, 0)
                      return (
                        <div key={c.key} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-100 truncate">{c.item.name}</p>
                            {c.selections.length > 0 && (
                              <p className="text-[10px] text-slate-400 truncate">
                                + {c.selections.map((s) => s.optionName).join(', ')}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="inline-flex items-center gap-1 bg-slate-950 border border-slate-700 rounded-md px-1 py-0.5">
                              <button
                                type="button"
                                onClick={() => updateCartQty(c.key, -1)}
                                className="text-slate-300 hover:text-white cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="text-[11px] font-bold text-white px-1">{c.quantity}</span>
                              <button
                                type="button"
                                onClick={() => updateCartQty(c.key, 1)}
                                className="text-slate-300 hover:text-white cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                            <span className="text-[11px] font-bold text-amber-300 w-14 text-right">
                              {formatPaise(unitPaise * c.quantity)}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Coupon & Counter Payment Status */}
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Tag className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  {COUPON_CATALOG.map((c) => {
                    const active = couponCode === c.code
                    return (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => setCouponCode(active ? null : c.code)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                            : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-amber-500/40'
                        }`}
                      >
                        {c.code}
                      </button>
                    )
                  })}
                  {couponCode && !couponEval.valid && (
                    <span className="text-[10px] text-amber-300 font-semibold">{couponEval.message}</span>
                  )}
                </div>

                <div className="pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={markPaid}
                      onChange={(e) => setMarkPaid(e.target.checked)}
                      className="rounded accent-emerald-500"
                    />
                    <Banknote className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Mark Paid Now</span>
                  </label>
                  {markPaid && (
                    <div className="flex items-center gap-1">
                      {(['CASH', 'UPI_COUNTER', 'CARD_COUNTER'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setPaymentMethod(m)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                            paymentMethod === m
                              ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                              : 'bg-slate-950 text-slate-300 border-slate-800'
                          }`}
                        >
                          {m === 'CASH' ? 'Cash' : m === 'UPI_COUNTER' ? 'UPI' : 'Card'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Summary + Print/Place Action Bar */}
            <div className="p-3.5 bg-slate-950 border-t border-slate-800 space-y-2.5 shrink-0">
              <div className="space-y-1 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Subtotal</span>
                  <span>{formatPaise(quote.subtotalPaise)}</span>
                </div>
                {quote.couponDiscountPaise > 0 && (
                  <div className="flex justify-between text-emerald-400 font-semibold">
                    <span>Coupon ({couponCode})</span>
                    <span>−{formatPaise(quote.couponDiscountPaise)}</span>
                  </div>
                )}
                {quote.chargePaise > 0 && (
                  <div className="flex justify-between text-slate-400">
                    <span>Charges</span>
                    <span>{formatPaise(quote.chargePaise)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-black text-white pt-1 border-t border-slate-800">
                  <span>Grand Total</span>
                  <span className="text-amber-300">{formatPaise(quote.totalPaise)}</span>
                </div>
              </div>

              <Button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => submitOrder('both')}
                className="w-full h-10 bg-gradient-to-r from-amber-500 to-yellow-500 hover:brightness-110 text-slate-950 font-black text-xs rounded-xl cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Printer className="w-4 h-4" />
                )}
                <span>Place Order &amp; Print KOT + Bill</span>
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={() => submitOrder('kitchen')}
                  className="h-9 bg-slate-800 hover:bg-slate-700 border border-amber-500/35 text-amber-300 font-bold text-[11px] rounded-xl cursor-pointer inline-flex items-center justify-center gap-1 disabled:opacity-50"
                >
                  <ChefHat className="w-3.5 h-3.5" />
                  <span>Place &amp; Print KOT</span>
                </Button>
                <Button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={() => submitOrder('none')}
                  className="h-9 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-[11px] rounded-xl cursor-pointer inline-flex items-center justify-center gap-1 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Place Order Only</span>
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* Customization Modal for items with options */}
        {customItem && (
          <div
            className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4"
            onClick={() => setCustomItem(null)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 p-4 space-y-3 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-white">{customItem.name}</h4>
                <button
                  type="button"
                  onClick={() => setCustomItem(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-3 max-h-60 overflow-y-auto">
                {(customItem.options || []).map((g) => {
                  const chosen = pickedOptions[g.id] || []
                  return (
                    <div key={g.id} className="space-y-1.5">
                      <p className="text-xs font-bold text-slate-300">
                        {g.name} {g.required && <span className="text-amber-400">*</span>}
                      </p>
                      <div className="space-y-1">
                        {g.choices.map((ch) => {
                          const isSelected = chosen.includes(ch.id)
                          return (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => {
                                setPickedOptions((prev) => {
                                  const curr = prev[g.id] || []
                                  if (g.type === 'single') return { ...prev, [g.id]: [ch.id] }
                                  const next = curr.includes(ch.id)
                                    ? curr.filter((x) => x !== ch.id)
                                    : [...curr, ch.id]
                                  return { ...prev, [g.id]: next }
                                })
                              }}
                              className={`w-full px-3 py-2 rounded-xl border text-xs flex items-center justify-between cursor-pointer ${
                                isSelected
                                  ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-bold'
                                  : 'bg-slate-950 border-slate-800 text-slate-300'
                              }`}
                            >
                              <span>{ch.name}</span>
                              <span>{ch.pricePaise > 0 ? `+${formatPaise(ch.pricePaise)}` : 'Included'}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
              <Button
                type="button"
                onClick={confirmCustomItemAdd}
                className="w-full h-10 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl cursor-pointer"
              >
                Add to Order
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
