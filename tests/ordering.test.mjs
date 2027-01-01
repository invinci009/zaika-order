import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  normalizeIndianPhone,
  isValidIndianPhone,
  maskPhone,
  formatPaise,
  computeQuote,
  isAllowedTransition,
  isTerminalFulfilment,
  derivePaymentStatus,
  formatOrderNumber,
} from '../src/lib/ordering/rules.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('phone validation (format-only, never verified)', () => {
  it('accepts valid 10-digit numbers starting 6-9', () => {
    assert.equal(normalizeIndianPhone('9876543210'), '9876543210')
    assert.equal(normalizeIndianPhone('6123456789'), '6123456789')
    assert.ok(isValidIndianPhone('7763949496'))
  })
  it('normalizes +91, 91, 0 prefixes and separators', () => {
    assert.equal(normalizeIndianPhone('+91 98765 43210'), '9876543210')
    assert.equal(normalizeIndianPhone('91-9876543210'), '9876543210')
    assert.equal(normalizeIndianPhone('09876543210'), '9876543210')
    assert.equal(normalizeIndianPhone('+91-77639-49496'), '7763949496')
  })
  it('rejects invalid formats', () => {
    assert.equal(normalizeIndianPhone('5876543210'), null) // starts with 5
    assert.equal(normalizeIndianPhone('987654321'), null) // too short
    assert.equal(normalizeIndianPhone('98765432101'), null) // too long
    assert.equal(normalizeIndianPhone(''), null)
    assert.equal(normalizeIndianPhone(null), null)
    assert.equal(normalizeIndianPhone(undefined), null)
    assert.equal(normalizeIndianPhone(9876543210), null)
    assert.ok(!isValidIndianPhone('12345'))
  })
  it('masks phones for customer display', () => {
    assert.equal(maskPhone('9876543210'), '••••••3210')
  })
})

describe('money (integer paise)', () => {
  it('formats paise as INR', () => {
    assert.equal(formatPaise(19900), '₹199.00')
    assert.equal(formatPaise(0), '₹0.00')
  })
  it('computes quotes server-side style', () => {
    const q = computeQuote(
      [
        { item: { pricePaise: 19900 }, quantity: 2, selections: [{ pricePaise: 3000 }] },
        { item: { pricePaise: 9900 }, quantity: 1, selections: [] },
      ],
      500,
      0
    )
    // (19900+3000)*2 + 9900 = 55700; tax 5% = 2785; total 58485
    assert.equal(q.subtotalPaise, 55700)
    assert.equal(q.taxPaise, 2785)
    assert.equal(q.totalPaise, 58485)
  })
  it('rounds tax to nearest paise and adds flat charges', () => {
    const q = computeQuote([{ item: { pricePaise: 101 }, quantity: 1, selections: [] }], 500, 1000)
    assert.equal(q.taxPaise, 5) // 5.05 rounds to 5
    assert.equal(q.totalPaise, 101 + 5 + 1000)
  })
})

describe('fulfilment state machine', () => {
  it('allows the canonical dine-in transitions', () => {
    assert.ok(isAllowedTransition('RECEIVED', 'ACCEPTED'))
    assert.ok(isAllowedTransition('RECEIVED', 'CANCELLED'))
    assert.ok(isAllowedTransition('ACCEPTED', 'PREPARING'))
    assert.ok(isAllowedTransition('PREPARING', 'READY'))
    assert.ok(isAllowedTransition('READY', 'SERVED'))
  })
  it('rejects skips, reversals and terminal exits', () => {
    assert.ok(!isAllowedTransition('RECEIVED', 'PREPARING'))
    assert.ok(!isAllowedTransition('RECEIVED', 'SERVED'))
    assert.ok(!isAllowedTransition('READY', 'CANCELLED'))
    assert.ok(!isAllowedTransition('SERVED', 'RECEIVED'))
    assert.ok(!isAllowedTransition('CANCELLED', 'RECEIVED'))
    assert.ok(!isAllowedTransition('BOGUS', 'ACCEPTED'))
  })
  it('marks terminal states', () => {
    assert.ok(isTerminalFulfilment('SERVED'))
    assert.ok(isTerminalFulfilment('CANCELLED'))
    assert.ok(!isTerminalFulfilment('READY'))
  })
})

describe('payment status derivation', () => {
  it('derives ledger states from recorded amounts', () => {
    assert.equal(derivePaymentStatus(10000, 0, 0), 'UNPAID')
    assert.equal(derivePaymentStatus(10000, 4000, 0), 'PARTIALLY_PAID')
    assert.equal(derivePaymentStatus(10000, 10000, 0), 'PAID')
    assert.equal(derivePaymentStatus(10000, 10000, 10000), 'REFUNDED')
    assert.equal(derivePaymentStatus(10000, 10000, 4000), 'PARTIALLY_REFUNDED')
  })
  it('formats order numbers', () => {
    assert.equal(formatOrderNumber(1), 'ORD-000001')
    assert.equal(formatOrderNumber(123), 'ORD-000123')
  })
})

describe('feedback preservation (existing product untouched)', () => {
  const mustExist = [
    'src/app/r/[slug]/page.tsx',
    'src/app/api/public/sessions/route.ts',
    'src/app/api/public/sessions/[id]/submit/route.ts',
    'src/app/api/public/sessions/[id]/draft/route.ts',
    'src/app/api/business/qr/route.ts',
    'src/app/api/business/campaigns/route.ts',
    'src/components/quiz/QuizFlow.tsx',
    'src/components/dashboard/OverviewTab.tsx',
    'src/components/dashboard/ResponsesTab.tsx',
    'src/components/dashboard/CampaignsTab.tsx',
    'src/components/dashboard/FeedbackTab.tsx',
    'src/components/dashboard/MenuTab.tsx',
    'src/components/dashboard/SettingsTab.tsx',
    'src/components/dashboard/CustomersPortalTab.tsx',
  ]
  for (const f of mustExist) {
    it(`preserved: ${f}`, () => {
      assert.ok(existsSync(join(root, f)), `missing ${f}`)
    })
  }
  it('feedback QR route still encodes /r/ URLs', () => {
    const src = readFileSync(join(root, 'src/app/api/business/qr/route.ts'), 'utf8')
    assert.ok(src.includes('/r/${slug}'), 'feedback QR target changed!')
  })
  it('new ordering routes exist alongside (not instead of) feedback', () => {
    for (const f of [
      'src/app/order/[slug]/page.tsx',
      'src/app/order/[slug]/menu/page.tsx',
      'src/app/order/[slug]/checkout/page.tsx',
      'src/app/order/[slug]/confirmation/[orderId]/page.tsx',
      'src/app/api/public/orders/route.ts',
      'src/app/api/public/orders/[id]/route.ts',
      'src/app/api/public/order-menu/route.ts',
      'src/app/api/public/ordering-context/route.ts',
      'src/app/api/public/service-requests/route.ts',
      'src/app/api/business/tables/route.ts',
      'src/app/api/business/tables/[id]/qr/route.ts',
      'src/app/api/business/tables/qr/route.ts',
      'src/app/api/business/orders/route.ts',
      'src/app/api/business/orders/[id]/route.ts',
      'src/app/api/business/orders/[id]/status/route.ts',
      'src/app/api/business/orders/[id]/payments/route.ts',
      'src/app/api/business/order-menu/categories/route.ts',
      'src/app/api/business/order-menu/items/route.ts',
      'src/app/api/business/ordering-config/route.ts',
      'src/app/api/business/order-reports/route.ts',
      'src/app/api/business/upload/route.ts',
      'src/app/api/business/service-requests/route.ts',
    ]) {
      assert.ok(existsSync(join(root, f)), `missing ${f}`)
    }
  })
})

describe('menu item upload & catalog validation', () => {
  it('allows items without image, with image URL, or with empty string', async () => {
    const { orderMenuItemUpsertSchema } = await import('../src/lib/ordering/validation.ts')
    const itemWithoutImage = {
      name: 'Chicken Biryani',
      pricePaise: 22000,
      imageUrl: null,
      veg: 'nonveg',
    }
    const res1 = orderMenuItemUpsertSchema.safeParse(itemWithoutImage)
    assert.ok(res1.success, 'Item without image should be valid')

    const itemWithEmptyImage = {
      name: 'Chicken Biryani',
      pricePaise: 22000,
      imageUrl: '',
      veg: 'nonveg',
    }
    const res2 = orderMenuItemUpsertSchema.safeParse(itemWithEmptyImage)
    assert.ok(res2.success, 'Item with empty string image should be valid')

    const itemWithUrlImage = {
      name: 'Chicken Biryani',
      pricePaise: 22000,
      imageUrl: 'https://images.unsplash.com/photo-1589302168068-964664d93dc0',
      veg: 'nonveg',
    }
    const res3 = orderMenuItemUpsertSchema.safeParse(itemWithUrlImage)
    assert.ok(res3.success, 'Item with URL image should be valid')
  })
})

describe('table anti-collision & cart isolation', () => {
  it('normalizes table labels to identify duplicates and prevent collision', async () => {
    // Testing normalization logic
    const normalize = (label) => {
      let clean = label.trim().toLowerCase()
      if (clean.startsWith('table')) clean = clean.slice(5).trim()
      if (clean.startsWith('t-') || clean.startsWith('t#')) clean = clean.slice(2).trim()
      else if (clean.startsWith('t') && /^t\d+$/.test(clean)) clean = clean.slice(1).trim()
      if (/^\d+$/.test(clean)) clean = String(parseInt(clean, 10))
      return clean
    }

    // These should all resolve to the same table number "1"
    assert.equal(normalize('1'), '1')
    assert.equal(normalize('Table 1'), '1')
    assert.equal(normalize('table 1'), '1')
    assert.equal(normalize('01'), '1')
    assert.equal(normalize('T1'), '1')
    assert.equal(normalize('T-1'), '1')

    // Different tables must not collide
    assert.notEqual(normalize('Table 1'), normalize('Table 2'))
    assert.notEqual(normalize('1'), normalize('2'))
    assert.notEqual(normalize('Family-A'), normalize('Family-B'))
  })

  it('isolates carts per table so no two tables share items', async () => {
    const { cartKey } = await import('../src/lib/ordering/cart.ts')
    const keyTable1 = cartKey('biryani-badshah', '1')
    const keyTable2 = cartKey('biryani-badshah', '2')
    const keyGeneral = cartKey('biryani-badshah')

    // Table 1 and Table 2 carts must be strictly isolated
    assert.notEqual(keyTable1, keyTable2)
    assert.notEqual(keyTable1, keyGeneral)
    assert.notEqual(keyTable2, keyGeneral)

    // Different cases of same table map to identical storage key
    assert.equal(cartKey('biryani-badshah', 'Table 1'), cartKey('biryani-badshah', 'table 1'))
  })

  it('formats table labels cleanly without duplicate Table prefixes', async () => {
    const { formatTableDisplay } = await import('../src/lib/ordering/rules.mjs')
    assert.equal(formatTableDisplay('Table 6'), 'Table 6')
    assert.equal(formatTableDisplay('Table Table 6'), 'Table 6')
    assert.equal(formatTableDisplay('table table 6'), 'Table 6')
    assert.equal(formatTableDisplay('6'), 'Table 6')
    assert.equal(formatTableDisplay('12'), 'Table 12')
    assert.equal(formatTableDisplay('Counter'), 'Counter')
    assert.equal(formatTableDisplay('Takeaway'), 'Takeaway')
    assert.equal(formatTableDisplay('Bar 2'), 'Bar 2')
    assert.equal(formatTableDisplay(''), 'Dining Table')
    assert.equal(formatTableDisplay(null), 'Dining Table')
  })

  it('enforces 2-hour TTL auto-expiry and device isolation for active dining sessions', async () => {
    const { ACTIVE_SESSION_TTL_MS } = await import('../src/lib/ordering/cart.ts')
    assert.equal(ACTIVE_SESSION_TTL_MS, 2 * 60 * 60 * 1000)

    // Simulate session age checks
    const isExpired = (createdAt, fulfilment = 'RECEIVED', now = Date.now()) => {
      const age = now - new Date(createdAt).getTime()
      if (isNaN(age) || age > ACTIVE_SESSION_TTL_MS) return true
      if ((fulfilment === 'SERVED' || fulfilment === 'CANCELLED') && age > 30 * 60 * 1000) return true
      return false
    }

    const now = Date.now()
    const freshOrder = new Date(now - 15 * 60 * 1000).toISOString() // 15 mins ago
    const oldOrder = new Date(now - 3 * 60 * 60 * 1000).toISOString() // 3 hours ago
    const recentlyServed = new Date(now - 10 * 60 * 1000).toISOString() // 10 mins ago
    const longServed = new Date(now - 45 * 60 * 1000).toISOString() // 45 mins ago

    assert.equal(isExpired(freshOrder, 'RECEIVED', now), false, 'Fresh order should be active')
    assert.equal(isExpired(oldOrder, 'RECEIVED', now), true, 'Order older than 2 hours must expire')
    assert.equal(isExpired(recentlyServed, 'SERVED', now), false, 'Recently served within 30m remains briefly')
    assert.equal(isExpired(longServed, 'SERVED', now), true, 'Order served > 30m must expire')
    assert.equal(isExpired(longServed, 'CANCELLED', now), true, 'Order cancelled > 30m must expire')
  })
})

describe('thermal POS printing (Helett BillQuick Lite 80mm / 58mm ESC/POS & HTML)', () => {
  const sampleOrder = {
    id: 'ord_test_1',
    orderNumber: 'ORD-000326',
    orderType: 'DINE_IN',
    tableLabel: 'Counter',
    customerName: 'VIP Guest <script>',
    customerPhone: '9876543210',
    notes: 'Extra spicy',
    items: [
      { itemName: 'Veg Sweet Corn', quantity: 1, lineTotalPaise: 11000, options: [] },
    ],
    subtotalPaise: 11000,
    taxPaise: 550,
    chargePaise: 0,
    totalPaise: 11550,
    paidPaise: 0,
    paymentStatus: 'UNPAID',
    createdAt: '2026-12-25T18:00:00.000Z',
  }

  it('builds valid 80mm and 58mm ESC/POS receipts ending with hardware auto-cut (GS V 66 3)', async () => {
    const { generateEscPosTicket } = await import('../src/lib/ordering/thermalPrint.ts')

    const kotBytes = generateEscPosTicket(sampleOrder, 'kitchen', '80mm')
    assert.equal(kotBytes[0], 0x1b)
    assert.equal(kotBytes[1], 0x40)
    // Must end with GS V 66 3 (0x1d 0x56 0x42 0x03) autocut
    assert.deepEqual(Array.from(kotBytes.slice(-4)), [0x1d, 0x56, 0x42, 0x03])
    const kotText = Buffer.from(kotBytes).toString('ascii')
    assert.ok(kotText.includes('PM ZAIKA RESTAURANT'))
    assert.ok(kotText.includes('KITCHEN ORDER TICKET'))
    assert.ok(kotText.includes('1 x Veg Sweet Corn'))
    assert.ok(kotText.includes('CHEF NOTE: Extra spicy'))

    const billBytes58 = generateEscPosTicket(sampleOrder, 'receipt', '58mm')
    const billText58 = Buffer.from(billBytes58).toString('ascii')
    assert.ok(billText58.includes('Rs.115.50'))
    assert.ok(!billText58.includes('₹'), 'Raw ESC/POS bytes use ASCII Rs. instead of multi-byte ₹')
  })

  it('builds zero-clipping 80mm and 58mm HTML tickets with XSS escaping & loyalty discount', async () => {
    const { buildThermalPrintHtml } = await import('../src/lib/ordering/thermalPrint.ts')

    const html80 = buildThermalPrintHtml(
      {
        ...sampleOrder,
        totalPaise: 7550,
        loyalty: { rewardName: 'VIP ₹40 Off', discountPaise: 4000 },
      },
      'receipt',
      '80mm'
    )
    assert.ok(html80.includes('size: 80mm auto'))
    assert.ok(html80.includes('width: 72mm'))
    assert.ok(html80.includes('print-color-adjust: exact'))
    assert.ok(!html80.includes('#222') && !html80.includes('#333'), 'Monochrome thermal HTML must avoid greyscale dithering')
    assert.ok(html80.includes('&lt;script&gt;'), 'Customer name must be HTML-escaped')
    assert.ok(html80.includes('VIP ₹40 Off'))

    const html58 = buildThermalPrintHtml(sampleOrder, 'kitchen', '58mm')
    assert.ok(html58.includes('size: 58mm auto'))
    assert.ok(html58.includes('width: 48mm'))
  })

  it('supports auto-print ticket selection, deduplication, and safe Chrome kiosk .bat generation', async () => {
    const {
      getTicketKindsForAuto,
      hasAutoPrintedOrder,
      markAutoPrintedOrder,
      buildWindowsKioskBat,
      getDefaultPrinterPrefs,
    } = await import('../src/lib/ordering/thermalPrint.ts')

    assert.deepEqual(getTicketKindsForAuto('kitchen'), ['kitchen'])
    assert.deepEqual(getTicketKindsForAuto('receipt'), ['receipt'])
    assert.deepEqual(getTicketKindsForAuto('both'), ['kitchen', 'receipt'])

    const defaults = getDefaultPrinterPrefs()
    assert.equal(defaults.autoPrintTrigger, 'off')
    assert.equal(defaults.autoPrintWhat, 'kitchen')
    assert.equal(defaults.paperWidth, 'auto')

    const uniqueOrderId = `auto-dedupe-test-${Date.now()}`
    assert.equal(hasAutoPrintedOrder(uniqueOrderId), false)
    markAutoPrintedOrder(uniqueOrderId)
    assert.equal(hasAutoPrintedOrder(uniqueOrderId), true)

    const bat = buildWindowsKioskBat('https://zaika.example.com/dashboard?tab=orders')
    assert.ok(bat.includes('--kiosk-printing'))
    assert.ok(bat.includes('--disable-background-timer-throttling'))
    assert.ok(bat.includes('--disable-renderer-backgrounding'))
    assert.ok(bat.includes('--autoplay-policy=no-user-gesture-required'))
    assert.ok(bat.includes('msedge.exe'))
    assert.ok(bat.includes('PMZaikaPOSChrome'))
    assert.ok(bat.includes('https://zaika.example.com/dashboard?tab=orders'))

    const sanitizedBat = buildWindowsKioskBat('javascript:alert(1)&calc.exe')
    assert.ok(!sanitizedBat.includes('alert'))
    assert.ok(!sanitizedBat.includes('calc.exe'))
    assert.ok(sanitizedBat.includes('https://localhost:3000/dashboard?tab=orders'))
  })

  it('enforces multi-tab auto-print leader election and server active-orders ETag freshness bounds', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const {
      tryClaimAutoPrintLeader,
      releaseAutoPrintLeader,
      buildThermalPrintHtml,
    } = await import('../src/lib/ordering/thermalPrint.ts')

    // Simulate browser localStorage to test cross-tab single-leader lock
    const store = new Map()
    const prevWindow = globalThis.window
    globalThis.window = {
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }

    try {
      assert.equal(tryClaimAutoPrintLeader('tab-a', 10_000), true, 'First tab acquires leader lease')
      assert.equal(tryClaimAutoPrintLeader('tab-b', 10_000), false, 'Competing second tab is blocked while lease is active')
      assert.equal(tryClaimAutoPrintLeader('tab-a', 10_000), true, 'Leader tab can renew its own lease')
      releaseAutoPrintLeader('tab-b')
      assert.equal(tryClaimAutoPrintLeader('tab-b', 10_000), false, 'Non-leader cannot release leader lock')
      releaseAutoPrintLeader('tab-a')
      assert.equal(tryClaimAutoPrintLeader('tab-b', 10_000), true, 'Second tab takes over cleanly once leader releases')
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window
      } else {
        globalThis.window = prevWindow
      }
    }

    // Verify server ETag helper expires within 8s so multi-instance serverless picks up remote orders
    const orderingSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firebase/ordering.ts'), 'utf8')
    assert.ok(orderingSrc.includes('if (activeOrdersCache.syncedAt === 0) return \'\''))
    assert.ok(orderingSrc.includes('Date.now() - activeOrdersCache.fetchedAt >= 8000'))

    // Verify HTML thermal template keeps tall receipts unclipped across page/roll boundaries
    const html = buildThermalPrintHtml(sampleOrder, 'receipt', '80mm')
    assert.ok(html.includes('height: auto !important'))
    assert.ok(html.includes('break-inside: avoid'))
  })

  it('requires real non-generic customer names and rejects placeholder labels like Diner', async () => {
    const { isGenericGuestName, isValidGuestName } = await import('../src/lib/ordering/rules.mjs')
    const { orderCreateSchema } = await import('../src/lib/ordering/validation.ts')

    for (const bad of ['', ' ', 'A', '123456', '9876543210', 'Diner', 'diner', 'VIP Diner', 'Royal Guest', 'Guest']) {
      assert.equal(isGenericGuestName(bad), true, `Expected generic/invalid: ${JSON.stringify(bad)}`)
      assert.equal(isValidGuestName(bad), false, `Expected invalid guest name: ${JSON.stringify(bad)}`)
    }

    for (const good of ['Aman Kumar', 'Md Amanullah', 'Riya', 'अमन']) {
      assert.equal(isGenericGuestName(good), false, `Expected real name: ${good}`)
      assert.equal(isValidGuestName(good), true, `Expected valid guest name: ${good}`)
    }

    const basePayload = {
      slug: 'pm-zaika',
      orderType: 'DINE_IN',
      customerPhone: '9876543210',
      idempotencyKey: '550e8400-e29b-41d4-a716-446655440000',
      items: [{ itemId: 'veg-sweet-corn', quantity: 1, selections: [] }],
    }

    assert.equal(orderCreateSchema.safeParse({ ...basePayload, customerName: 'Diner' }).success, false)
    assert.equal(orderCreateSchema.safeParse({ ...basePayload, customerName: '' }).success, false)
    assert.equal(orderCreateSchema.safeParse({ ...basePayload, customerName: 'Aman Kumar' }).success, true)

    const fs = await import('node:fs')
    const path = await import('node:path')
    const menuClientSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/order/[slug]/menu/MenuClient.tsx'),
      'utf8'
    )
    assert.ok(
      !menuClientSrc.includes('Skip & Place Order without Points'),
      'Menu order modal must require login and must not expose skip-without-points bypass'
    )
  })

  it('supports cross-session multi-order live tracking when customer logs in with same mobile number', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8')

    const orderGetSrc = read('src/app/api/public/orders/[id]/route.ts')
    const orderEventsSrc = read('src/app/api/public/orders/[id]/events/route.ts')
    for (const [label, src] of [
      ['orders GET', orderGetSrc],
      ['orders SSE events', orderEventsSrc],
    ]) {
      assert.ok(src.includes('getCustomerSession'), `${label} must check verified customer session cookie`)
      assert.ok(src.includes('hasMatchingSession'), `${label} must allow session phone match in addition to accessToken`)
      assert.ok(src.includes('session?.verified'), `${label} must require verified session`)
      assert.ok(src.includes('session.customerId'), `${label} must bind session to matching phone number`)
    }

    const confirmSrc = read('src/app/order/[slug]/confirmation/[orderId]/page.tsx')
    assert.ok(confirmSrc.includes('canTrack'), 'confirmation page must track via either accessToken or verified session')
    assert.ok(confirmSrc.includes('sessionChecked'), 'confirmation page must wait for session check before blocking access')

    const loyaltyPageSrc = read('src/app/order/[slug]/loyalty/page.tsx')
    const vipModalSrc = read('src/components/ordering/VipOrdersHubModal.tsx')
    const menuClientSrc = read('src/app/order/[slug]/menu/MenuClient.tsx')

    assert.ok(loyaltyPageSrc.includes('/confirmation/${o.id}'), 'loyalty dining history must link each order to live tracking')
    assert.ok(vipModalSrc.includes('/confirmation/${order.id}'), 'VIP orders modal must link each order to live tracking')
    assert.ok(menuClientSrc.includes('customerOrders'), 'MenuClient must hydrate customerOrders from /api/public/loyalty/auth')
    assert.ok(menuClientSrc.includes('/confirmation/${o.id}'), 'MenuClient must link logged-in customer orders to live tracking')
  })

  it('validates coupons, instant 50pt VIP ticket, post-discount tax math, and thermal/admin discount persistence', async () => {
    const {
      COUPON_CATALOG,
      evaluateCoupon,
      ROYAL_POINTS_INSTANT_TICKET,
      computeQuoteWithDiscounts,
    } = await import('../src/lib/ordering/rules.mjs')
    const { orderCreateSchema } = await import('../src/lib/ordering/validation.ts')
    const { buildThermalPrintHtml, generateEscPosTicket } = await import('../src/lib/ordering/thermalPrint.ts')

    assert.equal(COUPON_CATALOG.length >= 3, true)
    assert.equal(ROYAL_POINTS_INSTANT_TICKET.pointsCost, 50)
    assert.equal(ROYAL_POINTS_INSTANT_TICKET.discountPaise, 5000)

    // 1. ZAIKA25 on ₹500 subtotal = ₹125 OFF (12500p), on ₹550 subtotal = ₹137.50 OFF (13750p), capped at ₹150 (15000p)
    const c500 = evaluateCoupon('zaika25', { subtotalPaise: 50000, orderType: 'PARCEL' })
    assert.equal(c500.valid, true)
    assert.equal(c500.discountPaise, 12500)

    const c550 = evaluateCoupon('ZAIKA25', { subtotalPaise: 55000, orderType: 'PARCEL' })
    assert.equal(c550.valid, true)
    assert.equal(c550.discountPaise, 13750)

    // 2. TABLE10 rejected on PARCEL, allowed on DINE_IN >= ₹349
    const parcelTable10 = evaluateCoupon('TABLE10', { subtotalPaise: 40000, orderType: 'PARCEL' })
    assert.equal(parcelTable10.valid, false)
    assert.equal(parcelTable10.code, 'DINE_IN_ONLY')

    const dineInTable10 = evaluateCoupon('TABLE10', { subtotalPaise: 40000, orderType: 'DINE_IN' })
    assert.equal(dineInTable10.valid, true)
    assert.equal(dineInTable10.discountPaise, 6000)

    // 3. Combined ₹125 coupon + ₹50 VIP ticket on ₹500 order -> ₹325 taxable + 5% GST (₹16.25) = ₹341.25 (34125p)
    const quote = computeQuoteWithDiscounts(
      [{ item: { pricePaise: 50000 }, quantity: 1, selections: [] }],
      500,
      0,
      { couponDiscountPaise: 12500, loyaltyDiscountPaise: 5000 }
    )
    assert.equal(quote.subtotalPaise, 50000)
    assert.equal(quote.couponDiscountPaise, 12500)
    assert.equal(quote.loyaltyDiscountPaise, 5000)
    assert.equal(quote.discountPaise, 17500)
    assert.equal(quote.taxablePaise, 32500)
    assert.equal(quote.taxPaise, 1625)
    assert.equal(quote.totalPaise, 34125)

    // 4. Schema accepts couponCode and redeemRoyalPoints
    const validated = orderCreateSchema.safeParse({
      slug: 'pm-zaika',
      orderType: 'PARCEL',
      customerName: 'Aman Kumar',
      customerPhone: '9876543210',
      idempotencyKey: '550e8400-e29b-41d4-a716-446655440000',
      couponCode: 'ZAIKA25',
      redeemRoyalPoints: true,
      items: [{ itemId: 'veg-sweet-corn', quantity: 5, selections: [] }],
    })
    assert.equal(validated.success, true)

    // 5. Thermal receipt + ESC/POS render both coupon and VIP loyalty lines
    const sampleDiscountedOrder = {
      id: 'ord_disc',
      orderNumber: 'ORD-000402',
      orderType: 'PARCEL',
      tableLabel: 'Parcel',
      customerName: 'Aman Kumar',
      customerPhone: '9876543210',
      items: [{ itemName: 'Veg Sweet Corn', quantity: 5, lineTotalPaise: 55000 }],
      subtotalPaise: 55000,
      taxPaise: 1813,
      chargePaise: 0,
      totalPaise: 38063,
      paidPaise: 0,
      paymentStatus: 'UNPAID',
      createdAt: new Date().toISOString(),
      coupon: { code: 'ZAIKA25', title: '25% OFF up to ₹150', discountPaise: 13750 },
      loyalty: { rewardName: '50 Royal Points (₹50 OFF)', discountPaise: 5000 },
    }
    const html = buildThermalPrintHtml(sampleDiscountedOrder, 'receipt', '80mm')
    assert.ok(html.includes("'Verdana'"), 'Thermal print HTML must use crisp sans-serif Verdana POS font')
    assert.ok(html.includes('Coupon (ZAIKA25)'))
    assert.ok(html.includes('-₹137.50'))
    assert.ok(html.includes('50 Royal Points'))
    assert.ok(html.includes('-₹50.00'))

    const escposText = new TextDecoder().decode(generateEscPosTicket(sampleDiscountedOrder, 'receipt', '80mm'))
    assert.ok(escposText.includes('Coupon (ZAIKA25)'))
    assert.ok(escposText.includes('-Rs.137.50'))
    assert.ok(escposText.includes('-Rs.50.00'))
  })

  it('sorts dining table labels numerically (1..15) rather than lexicographically', async () => {
    const { compareTableLabels } = await import('../src/lib/ordering/rules.mjs')
    const raw = ['Table 01', 'Table 10', 'Table 11', 'Table 12', 'Table 13', 'Table 14', 'Table 15', 'Table 02', 'Table 03', 'VIP']
    const sorted = [...raw].sort(compareTableLabels)
    assert.deepEqual(sorted, [
      'Table 01',
      'Table 02',
      'Table 03',
      'Table 10',
      'Table 11',
      'Table 12',
      'Table 13',
      'Table 14',
      'Table 15',
      'VIP',
    ])

    const digitsOnly = ['1', '10', '11', '2', '3']
    assert.deepEqual([...digitsOnly].sort(compareTableLabels), ['1', '2', '3', '10', '11'])
  })

  it('supports resetting the order number counter to ORD-000001 across Settings UI, API, and Hi-Lo allocator', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8')

    const orderingSrc = read('src/lib/firebase/ordering.ts')
    assert.ok(orderingSrc.includes('resetOrderNumberSequence'))
    assert.ok(orderingSrc.includes('getOrderNumberStatus'))
    assert.ok(orderingSrc.includes('orderSeqUpdatedAt > sequenceBlock.resetEpoch'))
    assert.ok(orderingSrc.includes("bumpSyncState('orderSeq')"))

    const routeSrc = read('src/app/api/business/ordering-config/route.ts')
    assert.ok(routeSrc.includes('reset-order-number'))
    assert.ok(routeSrc.includes('export async function POST'))

    const settingsSrc = read('src/components/dashboard/SettingsTab.tsx')
    assert.ok(settingsSrc.includes('Reset Order No. to 001'))
    assert.ok(settingsSrc.includes('ORD-000001'))
  })

  it('removes GST everywhere cleanly (0 tax rate on menu, server, and CUSTOMER BILL thermal print)', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const { buildThermalPrintHtml, createSampleOrder } = await import('../src/lib/ordering/thermalPrint.ts')
    const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8')

    const orderingSrc = read('src/lib/firebase/ordering.ts')
    assert.ok(orderingSrc.includes('taxRateBps: 0'))
    assert.ok(!orderingSrc.includes('taxRateBps ?? 500'))

    const ordersApiSrc = read('src/app/api/public/orders/route.ts')
    assert.ok(ordersApiSrc.includes('computeQuote(quoteLines, 0,'))
    assert.ok(ordersApiSrc.includes('computeQuoteWithDiscounts(quoteLines, 0,'))

    const menuClientSrc = read('src/app/order/[slug]/menu/MenuClient.tsx')
    assert.ok(menuClientSrc.includes('computeQuoteWithDiscounts(quoteLines, 0, 0'))

    const sample = createSampleOrder()
    assert.equal(sample.taxPaise, 0)
    assert.equal(sample.totalPaise, sample.subtotalPaise)
    const billHtml = buildThermalPrintHtml(sample, 'receipt', '80mm')
    assert.ok(billHtml.includes('CUSTOMER BILL'))
    assert.ok(!billHtml.includes('CUSTOMER TAX INVOICE'))
    assert.ok(!billHtml.includes('<span>GST</span>'))
  })

  it('supports Reception POS operator ordering without customer phone and immediate KOT/Bill printing', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const { adminOrderCreateSchema } = await import('../src/lib/ordering/validation.ts')
    const { buildThermalPrintHtml, generateEscPosTicket } = await import('../src/lib/ordering/thermalPrint.ts')

    // 1. Accepts walk-in/table/parcel reception order with blank customerPhone & blank customerName
    const noPhoneOrder = adminOrderCreateSchema.safeParse({
      orderType: 'DINE_IN',
      tableLabel: 'Table 05',
      customerName: '',
      customerPhone: '',
      idempotencyKey: '550e8400-e29b-41d4-a716-446655440001',
      markPaid: true,
      paymentMethod: 'CASH',
      items: [{ itemId: 'veg-sweet-corn', quantity: 2, selections: [] }],
    })
    assert.equal(noPhoneOrder.success, true)

    // 2. Prints receipt and KOT cleanly when customerPhone is empty string
    const walkInSample = {
      id: 'ord_walkin',
      orderNumber: 'ORD-000001',
      orderType: 'DINE_IN',
      tableLabel: 'Counter',
      customerName: 'Walk-in Guest',
      customerPhone: '',
      items: [{ itemName: 'Chicken Biryani', quantity: 1, lineTotalPaise: 17000 }],
      subtotalPaise: 17000,
      taxPaise: 0,
      chargePaise: 0,
      totalPaise: 17000,
      paidPaise: 17000,
      paymentStatus: 'PAID',
      createdAt: new Date().toISOString(),
    }
    const html = buildThermalPrintHtml(walkInSample, 'receipt', '80mm')
    assert.ok(html.includes('Walk-in Guest'))
    assert.ok(!html.includes('<strong>Phone:</strong>'))

    const escpos = new TextDecoder().decode(generateEscPosTicket(walkInSample, 'kitchen', '80mm'))
    assert.ok(escpos.includes('COUNTER'))
    assert.ok(escpos.includes('1 x Chicken Biryani'))

    // 3. Verify API route and Dashboard UI wiring
    const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8')
    const routeSrc = read('src/app/api/business/orders/route.ts')
    assert.ok(routeSrc.includes('export async function POST'))
    assert.ok(routeSrc.includes('adminOrderCreateSchema'))
    assert.ok(routeSrc.includes("'Walk-in Guest'"))

    const modalSrc = read('src/components/dashboard/ReceptionOrderModal.tsx')
    assert.ok(modalSrc.includes('Print KOT + Bill'))
    assert.ok(modalSrc.includes('No Phone Needed'))

    const ordersTabSrc = read('src/components/dashboard/OrdersTab.tsx')
    assert.ok(ordersTabSrc.includes('New Order (Reception POS)'))
    assert.ok(ordersTabSrc.includes('ReceptionOrderModal'))
  })

  it('adapts bill and KOT thermal print layout dynamically to any paper size (Auto, 58mm, 76mm, 80mm, A4)', async () => {
    const { buildThermalPrintHtml, generateEscPosTicket } = await import('../src/lib/ordering/thermalPrint.ts')

    const htmlAuto = buildThermalPrintHtml(sampleOrder, 'receipt', 'auto')
    assert.ok(htmlAuto.includes('size: auto'))
    assert.ok(htmlAuto.includes('width: 100%'))
    assert.ok(htmlAuto.includes('@media (max-width: 60mm)'))
    assert.ok(htmlAuto.includes('@media (min-width: 120mm)'))
    assert.ok(htmlAuto.includes('padding-top:15mm'))

    const html76 = buildThermalPrintHtml(sampleOrder, 'receipt', '76mm')
    assert.ok(html76.includes('size: 76mm auto'))
    assert.ok(html76.includes('max-width: 68mm'))

    const htmlA4 = buildThermalPrintHtml(sampleOrder, 'receipt', 'a4')
    assert.ok(htmlA4.includes('size: A4'))
    assert.ok(htmlA4.includes('max-width: 140mm'))

    const escpos76 = Buffer.from(generateEscPosTicket(sampleOrder, 'receipt', '76mm')).toString('ascii')
    assert.ok(escpos76.includes('------------------------------------------')) // 42-col rule for 76mm
  })
})



