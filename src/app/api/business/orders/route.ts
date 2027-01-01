import { NextRequest, NextResponse } from 'next/server'
import {
  getOrders,
  getActiveOrders,
  getOrdersByFulfilment,
  getTables,
  getOrderMenuItems,
  getOrderingConfig,
  getOrderByIdempotencyKey,
  allocateOrderNumber,
  createOrder,
  recordPaymentEntry,
  normalizeTableLabel,
  getActiveOrdersEtag,
  computeOrdersEtag,
  type FulfilmentStatus,
  type Order,
  type OrderItemSnapshot,
} from '@/lib/firebase/ordering'
import { computeQuote, computeQuoteWithDiscounts, evaluateCoupon, isParcelLabel } from '@/lib/ordering/rules.mjs'
import { generateOrderAccessToken, hashToken } from '@/lib/ordering/tokens'
import { adminOrderCreateSchema, normalizePhoneServerSide } from '@/lib/ordering/validation'
import { getSessionFromRequest } from '@/lib/firebase/auth'
import { getAdminFirestore } from '@/lib/firebase/admin'
import { emitOrderStatusChange } from '@/lib/server/orderEvents'

export const dynamic = 'force-dynamic'
export const revalidate = 0

// GET /api/business/orders?status=&payment=&tableId=&q=&limit=
// Server-side filtered list (no phone leakage concern — admin only).
export async function GET(request: NextRequest) {
  const user = await getSessionFromRequest(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const payment = searchParams.get('payment')
    const tableId = searchParams.get('tableId')
    const q = (searchParams.get('q') || '').toLowerCase().trim()
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '60', 10) || 60))

    // Fast path: if requesting default active orders without custom filters, check cached ETag
    if ((!status || status === 'active') && (!payment || payment === 'all') && (!tableId || tableId === 'all') && !q) {
      const cachedEtag = getActiveOrdersEtag()
      const ifNoneMatch = request.headers.get('if-none-match')
      if (cachedEtag && ifNoneMatch === cachedEtag) {
        return new NextResponse(null, {
          status: 304,
          headers: {
            ETag: cachedEtag,
            'Cache-Control': 'no-cache',
          },
        })
      }
    }

    let orders: Order[] = []
    if (status === 'active') {
      orders = await getActiveOrders(limit)
    } else if (status && status !== 'all') {
      orders = await getOrdersByFulfilment(status as FulfilmentStatus, limit)
    } else {
      orders = await getOrders(limit)
    }
    if (payment && payment !== 'all') orders = orders.filter((o) => o.paymentStatus === payment)
    if (tableId && tableId !== 'all') {
      const allTables = await getTables(true).catch(() => [])
      const selectedTable = allTables.find((t) => t.id === tableId)
      orders = orders.filter((o) => {
        if (o.tableId === tableId) return true
        if (selectedTable && o.tableLabel && normalizeTableLabel(o.tableLabel) === normalizeTableLabel(selectedTable.label)) {
          return true
        }
        return false
      })
    }
    if (q) {
      orders = orders.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.includes(q) ||
          (o.tableLabel || '').toLowerCase().includes(q)
      )
    }

    // Compute composite ETag so ANY status change across any order invalidates the cache immediately
    const etag = computeOrdersEtag(orders)

    const ifNoneMatch = request.headers.get('if-none-match')
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'no-cache',
        },
      })
    }

    // Return order rows including items to avoid N+1 fetches from kitchen and detail views
    return NextResponse.json(
      orders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        orderType: o.orderType || (isParcelLabel(o.tableLabel) ? 'PARCEL' : 'DINE_IN'),
        tableId: o.tableId,
        tableLabel: o.tableLabel,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        items: o.items,
        itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
        totalPaise: o.totalPaise,
        subtotalPaise: o.subtotalPaise,
        taxPaise: o.taxPaise,
        chargePaise: o.chargePaise,
        discountPaise: o.discountPaise ?? ((o.coupon?.discountPaise ?? 0) + (o.loyalty?.discountPaise ?? 0)),
        coupon: o.coupon ? { code: o.coupon.code, title: o.coupon.title, discountPaise: o.coupon.discountPaise } : undefined,
        loyalty: o.loyalty
          ? { rewardName: o.loyalty.rewardName, discountPaise: o.loyalty.discountPaise, pointsUsed: o.loyalty.pointsUsed }
          : undefined,
        fulfilment: o.fulfilment,
        paymentStatus: o.paymentStatus,
        paidPaise: o.paidPaise,
        refundedPaise: o.refundedPaise,
        notes: o.notes,
        createdAt: o.createdAt,
      })),
      {
        status: 200,
        headers: {
          ETag: etag,
          'Cache-Control': 'no-cache',
        },
      }
    )
  } catch (error) {
    console.error('Business orders GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST /api/business/orders — Reception Desk / Operator order creation.
// Allows placing walk-in, dine-in, or parcel orders on behalf of guests WITHOUT
// requiring a guest mobile phone number.
export async function POST(request: NextRequest) {
  const user = await getSessionFromRequest(request)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const body = await request.json().catch(() => ({}))
    const parsed = adminOrderCreateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid order payload', details: parsed.error.flatten() }, { status: 400 })
    }
    const input = parsed.data

    // Idempotency guard against double-clicks at reception
    const existing = await getOrderByIdempotencyKey(input.idempotencyKey).catch(() => null)
    if (existing) {
      return NextResponse.json(
        {
          success: true,
          duplicate: true,
          order: existing,
        },
        { status: 200 }
      )
    }

    // Optional phone: blank allowed for walk-in guests without a phone
    let normalizedPhone = ''
    if (input.customerPhone && input.customerPhone.trim()) {
      const checked = normalizePhoneServerSide(input.customerPhone.trim())
      if (!checked) {
        return NextResponse.json(
          { error: 'Enter a valid 10-digit Indian mobile number or leave phone blank for walk-in guests.' },
          { status: 400 }
        )
      }
      normalizedPhone = checked
    }

    const customerName = (input.customerName || '').trim().slice(0, 100) || 'Walk-in Guest'

    // Resolve Dine-In Table / Counter / Parcel
    const isParcel =
      input.orderType === 'PARCEL' || (Boolean(input.tableLabel) && isParcelLabel(input.tableLabel))
    const resolvedOrderType: 'DINE_IN' | 'PARCEL' = isParcel ? 'PARCEL' : 'DINE_IN'

    let tableId: string | null = null
    let tableLabel: string | null = null

    if (isParcel) {
      tableId = null
      tableLabel = 'Parcel'
    } else {
      const tables = await getTables(true).catch(() => [])
      if (input.tableId) {
        const matched = tables.find((t) => t.id === input.tableId)
        if (matched) {
          tableId = matched.id
          tableLabel = matched.label
        }
      } else if (input.tableLabel && input.tableLabel.trim() && !/^counter$/i.test(input.tableLabel.trim())) {
        const matched = tables.find((t) => normalizeTableLabel(t.label) === normalizeTableLabel(input.tableLabel!))
        if (matched) {
          tableId = matched.id
          tableLabel = matched.label
        } else {
          tableLabel = input.tableLabel.trim()
        }
      } else {
        tableLabel = 'Counter'
      }
    }

    // Resolve authoritative menu prices & options
    const [menuItems, ordering] = await Promise.all([
      getOrderMenuItems(),
      getOrderingConfig().catch(() => ({ taxRateBps: 0, serviceChargePaise: 0 })),
    ])
    const menuById = new Map(menuItems.map((m) => [m.id, m]))
    const toSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const menuBySlug = new Map(menuItems.map((m) => [toSlug(m.name), m]))

    const snapshots: OrderItemSnapshot[] = []
    const quoteLines: Array<{ item: { pricePaise: number }; quantity: number; selections: Array<{ pricePaise: number }> }> = []

    for (const line of input.items) {
      const menuItem = menuById.get(line.itemId) || menuBySlug.get(toSlug(line.itemId))
      if (!menuItem || !menuItem.visible) {
        return NextResponse.json({ error: `Item not found: ${line.itemId}` }, { status: 409 })
      }
      const chosenOptions: OrderItemSnapshot['options'] = []
      const flatSelections: Array<{ pricePaise: number }> = []
      const groups = menuItem.options || []
      const byGroup = new Map<string, string[]>()
      for (const s of line.selections) {
        const arr = byGroup.get(s.groupId) || []
        arr.push(s.optionId)
        byGroup.set(s.groupId, arr)
      }
      for (const g of groups) {
        const picked = byGroup.get(g.id) || []
        if (g.required && picked.length === 0) {
          return NextResponse.json({ error: `"${menuItem.name}" requires: ${g.name}` }, { status: 400 })
        }
        for (const optId of picked) {
          const choice = g.choices.find((c) => c.id === optId)
          if (!choice) {
            return NextResponse.json({ error: `Invalid option for ${g.name}` }, { status: 400 })
          }
          chosenOptions.push({
            groupId: g.id,
            groupName: g.name,
            optionId: choice.id,
            optionName: choice.name,
            pricePaise: choice.pricePaise,
          })
          flatSelections.push({ pricePaise: choice.pricePaise })
        }
      }
      const unit = menuItem.pricePaise + flatSelections.reduce((s, o) => s + o.pricePaise, 0)
      snapshots.push({
        itemId: menuItem.id,
        itemName: menuItem.name,
        unitPricePaise: menuItem.pricePaise,
        quantity: line.quantity,
        options: chosenOptions,
        lineTotalPaise: unit * line.quantity,
      })
      quoteLines.push({ item: { pricePaise: menuItem.pricePaise }, quantity: line.quantity, selections: flatSelections })
    }

    const baseQuote = computeQuote(quoteLines, 0, ordering.serviceChargePaise)

    let appliedCoupon: { code: string; title: string; discountPaise: number } | null = null
    if (input.couponCode && input.couponCode.trim()) {
      const couponCheck = evaluateCoupon(input.couponCode, {
        subtotalPaise: baseQuote.subtotalPaise,
        orderType: resolvedOrderType,
      })
      if (!couponCheck.valid || !couponCheck.coupon) {
        return NextResponse.json(
          { error: couponCheck.message || 'Promo coupon could not be applied' },
          { status: 409 }
        )
      }
      appliedCoupon = {
        code: couponCheck.coupon.code,
        title: couponCheck.coupon.title,
        discountPaise: couponCheck.discountPaise,
      }
    }

    const quote = computeQuoteWithDiscounts(quoteLines, 0, ordering.serviceChargePaise, {
      couponDiscountPaise: appliedCoupon?.discountPaise ?? 0,
      loyaltyDiscountPaise: 0,
    })

    const { orderNumber } = await allocateOrderNumber()
    const accessToken = generateOrderAccessToken()
    const now = new Date().toISOString()

    let order = await createOrder({
      restaurantId: 'default',
      orderNumber,
      orderType: resolvedOrderType,
      tableId,
      tableLabel,
      customerName,
      customerPhone: normalizedPhone,
      items: snapshots,
      subtotalPaise: quote.subtotalPaise,
      taxPaise: quote.taxPaise,
      chargePaise: quote.chargePaise,
      discountPaise: quote.discountPaise,
      coupon: appliedCoupon
        ? {
            code: appliedCoupon.code,
            title: appliedCoupon.title,
            discountPaise: quote.couponDiscountPaise,
          }
        : null,
      totalPaise: quote.totalPaise,
      fulfilment: input.initialStatus,
      paymentStatus: 'UNPAID',
      paymentMethod: 'COUNTER',
      paidPaise: 0,
      refundedPaise: 0,
      notes: input.notes?.trim().slice(0, 280) || undefined,
      idempotencyKey: input.idempotencyKey,
      accessTokenHash: hashToken(accessToken),
      itemIds: snapshots.map((s) => s.itemId),
      loyalty: null,
      createdAt: now,
      updatedAt: now,
    })

    // Record immediate counter payment if operator marked order Paid
    if (input.markPaid && quote.totalPaise > 0) {
      order = await recordPaymentEntry({
        orderId: order.id,
        kind: 'collection',
        amountPaise: quote.totalPaise,
        method: input.paymentMethod || 'CASH',
        staffUid: user.uid,
        staffEmail: user.email,
        reference: input.paymentReference?.trim() || 'Collected at Reception Desk',
      })
    }

    await getAdminFirestore()
      .collection('orderEvents')
      .doc()
      .set({
        orderId: order.id,
        restaurantId: 'default',
        type: 'CREATED',
        actorUid: user.uid,
        actorEmail: user.email || null,
        prev: null,
        next: order.fulfilment,
        reason: normalizedPhone
          ? 'Created at Reception Desk'
          : 'Created at Reception Desk (Walk-in without phone)',
        createdAt: now,
      })
      .catch(() => {})

    emitOrderStatusChange(order.id, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      fulfilment: order.fulfilment,
      paymentStatus: order.paymentStatus,
      tableLabel: order.tableLabel,
      updatedAt: now,
    })

    return NextResponse.json(
      {
        success: true,
        order,
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('Business orders POST error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
