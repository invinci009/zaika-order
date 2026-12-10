import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

test('Official Menu Catalog & Brand Integrity', async (t) => {
  await t.test('All brand font assets exist on disk in public/fonts and src/app/fonts', () => {
    const requiredFonts = [
      'public/fonts/OnStageSerial-Xbold.woff2',
      'public/fonts/OnStageSerial-Xbold.woff',
      'public/fonts/OnStageSerial-Xbold.ttf',
      'src/app/fonts/OnStageSerial-Xbold.woff2',
      'src/app/fonts/OnStageSerial-Xbold.woff',
      'src/app/fonts/OnStageSerial-Xbold.ttf',
      'public/fonts/BruceForever.ttf',
      'src/app/fonts/BruceForever.ttf',
    ]
    for (const f of requiredFonts) {
      assert.ok(fs.existsSync(path.resolve(process.cwd(), f)), `Font file missing: ${f}`)
    }
  })

  await t.test('Logo assets exist for brand identity in all required variants', () => {
    const logoFiles = [
      'public/logo.png',
      'public/branding/logo.png',
      'public/apple-touch-icon.png',
      'public/icon-192x192.png',
      'public/icon-512x512.png',
      'public/favicon.ico',
    ]
    for (const f of logoFiles) {
      assert.ok(fs.existsSync(path.resolve(process.cwd(), f)), `Brand asset missing: ${f}`)
    }
  })

  await t.test('Canonical menu catalog matches the 12 uploaded menu categories and 168 verified dishes', async () => {
    const { CANONICAL_MENU_CATEGORIES, CANONICAL_MENU_ITEMS } = await import(
      '../src/lib/ordering/canonicalMenu.ts'
    )

    assert.equal(CANONICAL_MENU_CATEGORIES.length, 12)
    assert.equal(CANONICAL_MENU_ITEMS.length, 168)

    const byName = new Map(CANONICAL_MENU_ITEMS.map((i) => [i.name, i]))

    // Verified corrected prices & names from uploaded menu card images
    assert.equal(byName.get('Lemon Chilli Dry')?.priceRupees, 230)
    assert.equal(byName.get('Paneer Mushroom Masala')?.priceRupees, 340)
    assert.equal(byName.get('Chicken Bharta')?.priceRupees, 320)
    assert.equal(byName.get('Chicken Kolhapuri')?.priceRupees, 300)
    assert.equal(byName.get('Chicken Stuff Naan')?.priceRupees, 130)
    assert.equal(byName.get('Veg Schezwan Noodles')?.priceRupees, 140)
    assert.ok(byName.has('Veg Cheese Ball'))
    assert.ok(byName.has('Chicken Murgha Musallam'))
    assert.ok(byName.has('Chicken Rara'))
    assert.ok(byName.has('Soya Malai Chap'))
    assert.ok(byName.has('Lachha Butter Paratha'))

    // Removed extra non-menu items must not exist anywhere in canonical catalog
    for (const removed of [
      'Mutton Handi Biryani',
      'Chicken Dum Biryani',
      'Double Egg Chicken Roll',
      'Paneer Kathi Roll',
      'Veg Cheese Roll',
      'Motter Pulao',
      'Meetha Zarda',
      'Chicken Korma',
      'Mutton Korma',
      'Chicken Stick Kabab (Boneless)',
      'Murg Mussallam',
      'Mutton Rane-E-Arabian',
      'Baby Naan',
      'Chicken Biryani Handi (40-45 Persons)',
      'Chicken Biryani Handi (75-80 Persons)',
      'Mutton Biryani Handi (40-45 Persons)',
      'Mutton Biryani Handi (75-80 Persons)',
    ]) {
      assert.ok(!byName.has(removed), `Non-menu item must not exist: ${removed}`)
    }
  })

  await t.test('Legacy special-menu route redirects cleanly to main menu with zero hardcoded Party Packs', async () => {
    const { PARTY_PACK_ITEMS, SHAN_E_BIRYANI_GROUPS } = await import(
      '../src/lib/ordering/specialMenuData.ts'
    )
    assert.equal(PARTY_PACK_ITEMS.length, 0)
    assert.equal(SHAN_E_BIRYANI_GROUPS.length, 0)

    const specialPagePath = path.resolve(process.cwd(), 'src/app/order/[slug]/special-menu/page.tsx')
    assert.ok(fs.existsSync(specialPagePath), 'special-menu/page.tsx exists as redirect')
    const pageContent = fs.readFileSync(specialPagePath, 'utf8')
    assert.ok(pageContent.includes('redirect('), 'Redirects /special-menu to /menu')
  })

  await t.test('QR code API route points type=special to /order/[slug]/menu', () => {
    const qrRoutePath = path.resolve(process.cwd(), 'src/app/api/business/qr/route.ts')
    assert.ok(fs.existsSync(qrRoutePath), 'qr/route.ts exists')
    const content = fs.readFileSync(qrRoutePath, 'utf8')
    assert.ok(content.includes('/order/${slug}/menu'), 'Points to main menu URL')
  })

  await t.test('globals.css declares On Stage Serial Xbold with local font files', () => {
    const cssPath = path.resolve(process.cwd(), 'src/app/globals.css')
    const content = fs.readFileSync(cssPath, 'utf8')
    assert.ok(content.includes("font-family: 'On Stage Serial Xbold'"), 'Has @font-face for On Stage Serial Xbold')
    assert.ok(content.includes('OnStageSerial-Xbold.woff2'), 'References woff2 font file')
    assert.ok(content.includes('font-onstage'), 'Defines .font-onstage utility class')
  })
})
