/**
 * ReviewPulse Ordering — pure domain rules (dependency-free).
 *
 * Plain JavaScript (no imports) so it can be imported by:
 *  - Next.js TypeScript code (typed via rules.d.ts)
 *  - node:test suites without a build step
 *
 * Money is ALWAYS integer paise. Never use floats for money.
 */

// ---------------------------------------------------------------------------
// Indian phone validation (format-only, NEVER "verified")
// ---------------------------------------------------------------------------

/**
 * Normalize an Indian mobile number.
 * Accepts "98765 43210", "+91-9876543210", "91 9876543210", "09876543210".
 * Returns the 10-digit national number, or null when invalid.
 */
export function normalizeIndianPhone(raw) {
  if (typeof raw !== 'string') return null
  let digits = raw.replace(/\D/g, '')
  // Strip leading 0 trunk prefix
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  // Strip 91 country prefix
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
  if (digits.length === 13 && digits.startsWith('091')) digits = digits.slice(3)
  if (!/^[6-9]\d{9}$/.test(digits)) return null
  return digits
}

export function isValidIndianPhone(raw) {
  return normalizeIndianPhone(raw) !== null
}

const GENERIC_GUEST_NAMES = new Set([
  'diner',
  'vip diner',
  'guest diner',
  'vip guest',
  'royal guest',
  'walk-in guest',
  'walk in guest',
  'guest',
  'customer',
  'unknown',
  'na',
  'n/a',
  'none',
])

/**
 * Returns true if the supplied customer name is missing, too short, numeric-only,
 * or a generic placeholder such as "Diner" / "VIP Guest".
 */
export function isGenericGuestName(raw) {
  if (typeof raw !== 'string') return true
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (trimmed.length < 2) return true
  if (GENERIC_GUEST_NAMES.has(trimmed.toLowerCase())) return true
  // Must contain at least one real letter (supports Latin, Devanagari, etc.)
  if (!/\p{L}/u.test(trimmed)) return true
  return false
}

export function isValidGuestName(raw) {
  return !isGenericGuestName(raw)
}

/** Mask a phone for customer-facing display: "******3210". Never log full numbers. */
export function maskPhone(phone10) {
  if (typeof phone10 !== 'string' || phone10.length !== 10) return '••••••––––'
  return `••••••${phone10.slice(6)}`
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/** Format integer paise as INR, e.g. 19900 -> "₹199.00". */
export function formatPaise(paise) {
  const n = Number(paise) || 0
  return `₹${(n / 100).toFixed(2)}`
}

export function isValidPaise(n) {
  return Number.isInteger(n) && n >= 0
}

/**
 * Compute an order quote from authoritative menu data.
 * @param {Array} lines - [{ item, quantity, selections }]
 *   item: { pricePaise }
 *   selections: [{ pricePaise }] flattened chosen option choices
 * @param {number} taxRateBps - e.g. 500 = 5%
 * @param {number} chargePaise - flat service/packaging charge
 * @returns {{ subtotalPaise, taxPaise, chargePaise, totalPaise }}
 */
export function computeQuote(lines, taxRateBps, chargePaise) {
  let subtotal = 0
  for (const line of lines) {
    const unit = line.item.pricePaise + line.selections.reduce((s, o) => s + o.pricePaise, 0)
    subtotal += unit * line.quantity
  }
  const tax = Math.round((subtotal * taxRateBps) / 10000)
  const total = subtotal + tax + chargePaise
  return { subtotalPaise: subtotal, taxPaise: tax, chargePaise, totalPaise: total }
}

// ---------------------------------------------------------------------------
// Coupons & Royal Points Discount Rules (single source of truth)
// ---------------------------------------------------------------------------

export const ROYAL_POINTS_INSTANT_TICKET = {
  rewardId: 'royal-50-off',
  rewardName: '50 Royal Points (₹50 OFF)',
  pointsCost: 50,
  discountPaise: 5000,
  discountRupees: 50,
}

export const COUPON_CATALOG = [
  {
    code: 'ZAIKA25',
    badge: 'POPULAR',
    title: '25% OFF up to ₹150',
    subtitle: 'Valid on orders above ₹499 • Biryani, Tandoor & Curries',
    type: 'percent',
    value: 25,
    maxDiscount: 150,
    maxDiscountPaise: 15000,
    minOrder: 499,
    minOrderPaise: 49900,
    dineInOnly: false,
  },
  {
    code: 'TABLE10',
    badge: 'DINE-IN',
    title: 'Flat ₹60 OFF on Table Orders',
    subtitle: 'Valid on dine-in orders above ₹349',
    type: 'flat',
    value: 60,
    valuePaise: 6000,
    maxDiscount: 60,
    maxDiscountPaise: 6000,
    minOrder: 349,
    minOrderPaise: 34900,
    dineInOnly: true,
  },
  {
    code: 'ZAIKA40',
    badge: 'PERK',
    title: 'Flat ₹40 OFF on Orders',
    subtitle: 'Valid on orders above ₹249',
    type: 'flat',
    value: 40,
    valuePaise: 4000,
    maxDiscount: 40,
    maxDiscountPaise: 4000,
    minOrder: 249,
    minOrderPaise: 24900,
    dineInOnly: false,
  },
]

export function evaluateCoupon(rawCode, { subtotalPaise = 0, orderType = 'DINE_IN' } = {}) {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : ''
  if (!code) {
    return { valid: false, code: 'INVALID_CODE', message: 'Enter a promo code.', discountPaise: 0, coupon: null }
  }
  const coupon = COUPON_CATALOG.find((c) => c.code === code) || null
  if (!coupon) {
    return {
      valid: false,
      code: 'INVALID_CODE',
      message: `Promo code "${code}" is invalid. Try ZAIKA25, TABLE10, or ZAIKA40.`,
      discountPaise: 0,
      coupon: null,
    }
  }
  if (coupon.dineInOnly && orderType === 'PARCEL') {
    return {
      valid: false,
      code: 'DINE_IN_ONLY',
      message: `${coupon.code} is valid on Dine-In table orders only.`,
      discountPaise: 0,
      coupon,
    }
  }
  const sub = Math.max(0, Math.round(Number(subtotalPaise) || 0))
  if (sub < coupon.minOrderPaise) {
    const needed = Math.ceil((coupon.minOrderPaise - sub) / 100)
    return {
      valid: false,
      code: 'MIN_ORDER',
      message: `Add ₹${needed} more to unlock ${coupon.code} (min order ₹${coupon.minOrder}).`,
      discountPaise: 0,
      coupon,
    }
  }
  let rawDiscount = 0
  if (coupon.type === 'percent') {
    rawDiscount = Math.round((sub * coupon.value) / 100)
    if (coupon.maxDiscountPaise > 0) rawDiscount = Math.min(rawDiscount, coupon.maxDiscountPaise)
  } else {
    rawDiscount = coupon.valuePaise ?? coupon.maxDiscountPaise
  }
  const discountPaise = Math.min(sub, Math.max(0, rawDiscount))
  return { valid: true, code: 'OK', message: `${coupon.code} applied!`, discountPaise, coupon }
}

/**
 * Compute an authoritative quote after applying coupon and/or loyalty discounts.
 * Tax is calculated on the post-discount taxable subtotal (matching cart UI).
 */
export function computeQuoteWithDiscounts(
  lines,
  taxRateBps,
  chargePaise,
  { couponDiscountPaise = 0, loyaltyDiscountPaise = 0 } = {}
) {
  let subtotalPaise = 0
  for (const line of lines) {
    const unit = line.item.pricePaise + line.selections.reduce((s, o) => s + o.pricePaise, 0)
    subtotalPaise += unit * line.quantity
  }
  const appliedCouponPaise = Math.min(subtotalPaise, Math.max(0, Math.round(Number(couponDiscountPaise) || 0)))
  const remainingAfterCoupon = Math.max(0, subtotalPaise - appliedCouponPaise)
  const appliedLoyaltyPaise = Math.min(remainingAfterCoupon, Math.max(0, Math.round(Number(loyaltyDiscountPaise) || 0)))
  const discountPaise = appliedCouponPaise + appliedLoyaltyPaise
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise)
  const taxPaise = Math.round((taxablePaise * taxRateBps) / 10000)
  const totalPaise = taxablePaise + taxPaise + chargePaise
  return {
    subtotalPaise,
    couponDiscountPaise: appliedCouponPaise,
    loyaltyDiscountPaise: appliedLoyaltyPaise,
    discountPaise,
    taxablePaise,
    taxPaise,
    chargePaise,
    totalPaise,
  }
}

// ---------------------------------------------------------------------------
// Fulfilment state machine
// ---------------------------------------------------------------------------

export const FULFILMENT_STATES = ['RECEIVED', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'CANCELLED']

const ALLOWED_TRANSITIONS = {
  RECEIVED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
}

export function isAllowedTransition(from, to) {
  const allowed = ALLOWED_TRANSITIONS[from]
  if (!allowed) return false
  return allowed.includes(to)
}

export function isTerminalFulfilment(state) {
  return state === 'SERVED' || state === 'CANCELLED'
}

// ---------------------------------------------------------------------------
// Payment states (derived, never set directly by clients)
// ---------------------------------------------------------------------------

export const PAYMENT_STATES = ['UNPAID', 'PARTIALLY_PAID', 'PAID', 'REFUNDED', 'PARTIALLY_REFUNDED']

/**
 * Derive payment status from recorded amounts.
 * Cancelled orders keep their payment status; a refund status requires a
 * recorded refund entry (callers must enforce that separately).
 */
export function derivePaymentStatus(totalPaise, paidPaise, refundedPaise) {
  if (refundedPaise >= paidPaise && paidPaise > 0) return 'REFUNDED'
  if (refundedPaise > 0) return 'PARTIALLY_REFUNDED'
  if (paidPaise <= 0) return 'UNPAID'
  if (paidPaise >= totalPaise) return 'PAID'
  return 'PARTIALLY_PAID'
}

export function outstandingPaise(totalPaise, paidPaise) {
  return Math.max(0, totalPaise - paidPaise)
}

// ---------------------------------------------------------------------------
// Order numbers
// ---------------------------------------------------------------------------

/** Format a sequential order number, e.g. seq 123 -> "ORD-000123". */
export function formatOrderNumber(seq) {
  return `ORD-${String(seq).padStart(6, '0')}`
}

/**
 * Identify whether a label or order represents a Parcel / Takeaway order.
 */
export function isParcelLabel(label) {
  if (typeof label !== 'string') return false
  const trimmed = label.trim()
  return /^(?:parcel|takeaway|take-away|take\s*away|पार्सल|टेकअवे)(?:[\s#-].*)?$/i.test(trimmed)
}

/**
 * Format a table label cleanly, eliminating duplicate prefixes (e.g. "Table Table 6" -> "Table 6").
 */
export function formatTableDisplay(label) {
  if (typeof label !== 'string' || !label.trim()) return 'Dining Table'
  const trimmed = label.trim()
  if (/^(?:parcel|पार्सल)$/i.test(trimmed)) return 'Parcel'
  const parcelSuffix = trimmed.match(/^(?:parcel|पार्सल)[-#\s]+(.+)$/i)
  if (parcelSuffix && parcelSuffix[1]) {
    return `Parcel (${parcelSuffix[1].trim()})`
  }
  if (/^table\b/i.test(trimmed)) {
    const cleanNumber = trimmed.replace(/^(table\s*)+/i, '').trim()
    return cleanNumber ? `Table ${cleanNumber}` : 'Dining Table'
  }
  if (/^t[-#]?\s*\d+$/i.test(trimmed)) {
    const num = trimmed.replace(/^t[-#]?\s*/i, '')
    return `Table ${num}`
  }
  if (/^\d+$/.test(trimmed)) {
    return `Table ${trimmed}`
  }
  return trimmed
}

/**
 * Natural numeric comparator for dining table labels so Table 1..Table 15
 * sort numerically (1, 2, ..., 9, 10, ..., 15) rather than 1, 10, 11, 2.
 */
export function compareTableLabels(a, b) {
  const sA = typeof a === 'string' ? a.trim() : ''
  const sB = typeof b === 'string' ? b.trim() : ''
  const mA = sA.match(/^(?:table|t)[-\s#]*(\d+)\b/i) || sA.match(/^(\d+)$/)
  const mB = sB.match(/^(?:table|t)[-\s#]*(\d+)\b/i) || sB.match(/^(\d+)$/)
  if (mA && mB) {
    const diff = Number(mA[1]) - Number(mB[1])
    if (diff !== 0) return diff
  } else if (mA) {
    return -1
  } else if (mB) {
    return 1
  }
  return sA.localeCompare(sB, undefined, { numeric: true, sensitivity: 'base' })
}

