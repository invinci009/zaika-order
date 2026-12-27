import { NextRequest, NextResponse } from 'next/server'
import { getOrder, getOrderEvents } from '@/lib/firebase/ordering'
import { verifyTokenAgainstHash } from '@/lib/ordering/tokens'
import { getCustomerSession } from '@/lib/loyalty/session'
import { maskPhone, isParcelLabel } from '@/lib/ordering/rules.mjs'
import { getRestaurantSettings } from '@/lib/firebase/firestore'
import { getRestaurantConfig } from '@/config/loader'

// GET /api/public/orders/[id]?token=...
// Scoped customer tracking: authorizes via either the per-order access token
// OR an authenticated customer session cookie whose phone matches the order.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token') || ''

    const order = await getOrder(id).catch(() => null)
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

    const hasValidToken = Boolean(token && verifyTokenAgainstHash(token, order.accessTokenHash))
    let hasMatchingSession = false
    if (!hasValidToken) {
      const session = await getCustomerSession(request).catch(() => null)
      const orderPhoneDigits = (order.customerPhone || '').replace(/\D/g, '').slice(-10)
      if (session?.verified && orderPhoneDigits.length === 10 && orderPhoneDigits === session.customerId) {
        hasMatchingSession = true
      }
    }
    if (!hasValidToken && !hasMatchingSession) {
      return NextResponse.json({ error: 'Not authorized to view this order' }, { status: 403 })
    }

    // Fast-path ETag check: return 304 immediately before querying settings or order events (0 extra work/reads)
    const etag = `W/"${order.id}-${order.fulfilment}-${order.paymentStatus}-${order.updatedAt || order.createdAt}"`
    if (request.headers.get('if-none-match') === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'no-cache',
        },
      })
    }

    const config = getRestaurantConfig()
    const settings = await getRestaurantSettings().catch(() => null)

    let cancellationReason: string | null = null
    if (order.fulfilment === 'CANCELLED') {
      const events = await getOrderEvents(order.id).catch(() => [])
      const cancelEv = [...events].reverse().find((e) => e.next === 'CANCELLED' && e.reason)
      cancellationReason = cancelEv?.reason || null
    }

    return NextResponse.json(
      {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderType: order.orderType || (isParcelLabel(order.tableLabel) ? 'PARCEL' : 'DINE_IN'),
        tableLabel: order.tableLabel,
        customerName: order.customerName,
        customerPhoneMasked: maskPhone(order.customerPhone),
        items: order.items,
        subtotalPaise: order.subtotalPaise,
        taxPaise: order.taxPaise,
        chargePaise: order.chargePaise,
        discountPaise: order.discountPaise ?? ((order.coupon?.discountPaise ?? 0) + (order.loyalty?.discountPaise ?? 0)),
        totalPaise: order.totalPaise,
        fulfilment: order.fulfilment,
        cancellationReason,
        paymentStatus: order.paymentStatus,
        paymentInstructions: 'Please pay at the counter. Show this order number to the staff.',
        restaurantPhone: settings?.contact?.phone || config.contact.phone || null,
        createdAt: order.createdAt,
        coupon: order.coupon ?? null,
        // Loyalty context for the confirmation page.
        loyaltyAwarded: order.loyaltyAwarded ?? false,
        loyaltyPointsEarned: order.loyaltyPointsEarned ?? 0,
        loyaltyDiscountPaise: order.loyalty?.discountPaise ?? 0,
        loyaltyRewardName: order.loyalty?.rewardName ?? null,
      },
      {
        status: 200,
        headers: {
          ETag: etag,
          'Cache-Control': 'no-cache',
        },
      }
    )
  } catch (error) {
    console.error('Public order tracking error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
