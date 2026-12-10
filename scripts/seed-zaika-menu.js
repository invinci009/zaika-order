#!/usr/bin/env node

/**
 * PM Zaika Restaurant — Authoritative Menu Sync & Seed Script
 *
 * Syncs orderMenuCategories and orderMenuItems strictly with the 12 uploaded menu categories
 * and 168 verified dishes defined in src/lib/ordering/canonicalMenu.ts.
 *
 * Behavior:
 *  - Ensures only the 12 canonical categories exist (deletes obsolete categories like mehman_nawazi / NAAN (NON VEG)).
 *  - Matches existing orderMenuItems in-place by canonical/legacy name to preserve doc IDs and custom uploaded photos (e.g. Supabase).
 *  - Updates item names, prices (pricePaise), categories, veg status, descriptions, positions, and clears stale portion options.
 *  - Deletes any items not present in canonicalMenu.ts.
 *  - Bumps counters/syncState.menuUpdatedAt so all running server instances refresh immediately.
 *
 * Usage:
 *   node scripts/seed-zaika-menu.js
 */

require('dotenv').config({ path: require('path').join(process.cwd(), '.env.local') });

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (!serviceAccountRaw) {
  console.error('ERROR: FIREBASE_SERVICE_ACCOUNT_KEY is not set in .env.local');
  process.exit(1);
}

let serviceAccount;
try {
  serviceAccount = JSON.parse(serviceAccountRaw);
} catch {
  try {
    serviceAccount = JSON.parse(Buffer.from(serviceAccountRaw, 'base64').toString('utf-8'));
  } catch {
    console.error('ERROR: FIREBASE_SERVICE_ACCOUNT_KEY is not valid JSON or base64.');
    process.exit(1);
  }
}
if (typeof serviceAccount.private_key === 'string') {
  serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
}

if (!getApps().length) {
  initializeApp({ credential: cert(serviceAccount) });
}

const db = getFirestore();
const RESTAURANT_ID = 'default';
const now = () => new Date().toISOString();

function norm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function ensureCampaign() {
  const snap = await db.collection('campaigns').where('slug', '==', 'pm-zaika').limit(1).get();
  if (!snap.empty) return snap.docs[0].id;
  const ref = db.collection('campaigns').doc();
  const ts = now();
  await ref.set({
    name: 'PM Zaika - Main QR',
    slug: 'pm-zaika',
    active: true,
    createdAt: ts,
    updatedAt: ts,
  });
  return ref.id;
}

async function syncMenu() {
  const { CANONICAL_MENU_CATEGORIES, CANONICAL_MENU_ITEMS } = await import(
    '../src/lib/ordering/canonicalMenu.ts'
  );

  console.log('='.repeat(62));
  console.log('PM Zaika — Syncing Firestore Menu Strictly from Uploaded Images');
  console.log('='.repeat(62));

  await ensureCampaign();

  // 1. Sync categories (12 canonical categories)
  const existingCatSnap = await db.collection('orderMenuCategories').get();
  const catDocByNormName = new Map();
  for (const doc of existingCatSnap.docs) {
    const data = doc.data();
    catDocByNormName.set(norm(data.name), { id: doc.id, ...data });
  }

  const canonicalCategoryIdByName = new Map();
  const keptCategoryIds = new Set();

  for (const cat of CANONICAL_MENU_CATEGORIES) {
    const ts = now();
    const existing = catDocByNormName.get(norm(cat.name));
    if (existing) {
      await db.doc(`orderMenuCategories/${existing.id}`).update({
        restaurantId: RESTAURANT_ID,
        name: cat.name,
        position: cat.position,
        active: true,
        updatedAt: ts,
      });
      canonicalCategoryIdByName.set(cat.name, existing.id);
      keptCategoryIds.add(existing.id);
      console.log(`  ✓ Category synced: ${cat.name} (${existing.id}, pos ${cat.position})`);
    } else {
      const ref = db.collection('orderMenuCategories').doc();
      await ref.set({
        restaurantId: RESTAURANT_ID,
        name: cat.name,
        position: cat.position,
        active: true,
        createdAt: ts,
        updatedAt: ts,
      });
      canonicalCategoryIdByName.set(cat.name, ref.id);
      keptCategoryIds.add(ref.id);
      console.log(`  + Category created: ${cat.name} (${ref.id}, pos ${cat.position})`);
    }
  }

  // Delete obsolete categories (e.g., Mehman Nawazi (Party Pack), NAAN (NON VEG))
  for (const doc of existingCatSnap.docs) {
    if (!keptCategoryIds.has(doc.id)) {
      await db.doc(`orderMenuCategories/${doc.id}`).delete();
      console.log(`  ✗ Category removed: ${doc.data().name} (${doc.id})`);
    }
  }

  // 2. Sync items in-place, preserving custom uploaded images (e.g. Supabase URLs)
  const existingItemsSnap = await db.collection('orderMenuItems').get();
  const existingById = new Map();
  const existingByNormName = new Map();
  for (const doc of existingItemsSnap.docs) {
    const entry = { id: doc.id, ...doc.data() };
    existingById.set(doc.id, entry);
    const key = norm(entry.name);
    if (key && !existingByNormName.has(key)) {
      existingByNormName.set(key, entry);
    }
  }

  const keptItemIds = new Set();
  const ops = [];
  let position = 1;
  let updatedCount = 0;
  let createdCount = 0;

  for (const item of CANONICAL_MENU_ITEMS) {
    const categoryId = canonicalCategoryIdByName.get(item.categoryName);
    if (!categoryId) throw new Error(`Missing categoryId for ${item.categoryName}`);

    // Match existing doc by id -> canonical name -> legacy aliases
    let matched = existingById.get(item.id) || existingByNormName.get(norm(item.name));
    if (!matched && Array.isArray(item.legacyNames)) {
      for (const alias of item.legacyNames) {
        const candidate = existingByNormName.get(norm(alias));
        if (candidate && !keptItemIds.has(candidate.id)) {
          matched = candidate;
          break;
        }
      }
    }
    if (matched && keptItemIds.has(matched.id)) {
      matched = null;
    }

    const ts = now();
    const existingImg = matched?.imageUrl || '';
    const isCustomUploadedImg = Boolean(
      existingImg && !existingImg.startsWith('/images/menu/')
    );
    const resolvedImageUrl = isCustomUploadedImg ? existingImg : item.image;

    if (matched) {
      keptItemIds.add(matched.id);
      ops.push({
        type: 'update',
        ref: db.doc(`orderMenuItems/${matched.id}`),
        data: {
          restaurantId: RESTAURANT_ID,
          categoryId,
          name: item.name,
          description: item.description,
          imageUrl: resolvedImageUrl,
          pricePaise: item.pricePaise,
          available: matched.available !== false,
          visible: true,
          veg: item.veg,
          featured: Boolean(item.popular),
          position: position++,
          options: [],
          updatedAt: ts,
        },
      });
      updatedCount++;
    } else {
      const ref = db.collection('orderMenuItems').doc();
      keptItemIds.add(ref.id);
      ops.push({
        type: 'set',
        ref,
        data: {
          restaurantId: RESTAURANT_ID,
          categoryId,
          name: item.name,
          description: item.description,
          imageUrl: resolvedImageUrl,
          pricePaise: item.pricePaise,
          available: true,
          visible: true,
          veg: item.veg,
          featured: Boolean(item.popular),
          position: position++,
          options: [],
          createdAt: ts,
          updatedAt: ts,
        },
      });
      createdCount++;
    }
  }

  // Delete extra non-menu items
  let deletedCount = 0;
  for (const doc of existingItemsSnap.docs) {
    if (!keptItemIds.has(doc.id)) {
      ops.push({
        type: 'delete',
        ref: db.doc(`orderMenuItems/${doc.id}`),
      });
      deletedCount++;
      console.log(`  ✗ Removing non-menu item: ${doc.data().name} (${doc.id})`);
    }
  }

  // Commit all writes in Firestore batches of 400
  const BATCH_LIMIT = 400;
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + BATCH_LIMIT)) {
      if (op.type === 'update') batch.update(op.ref, op.data);
      else if (op.type === 'set') batch.set(op.ref, op.data);
      else if (op.type === 'delete') batch.delete(op.ref);
    }
    await batch.commit();
  }

  // Bump syncState using numeric epoch ms matching syncCoordinator.ts
  const syncTsMs = Date.now();
  await db.doc('counters/syncState').set(
    {
      menuUpdatedAt: syncTsMs,
      menuVersion: FieldValue.increment(1),
      lastUpdatedAt: syncTsMs,
    },
    { merge: true }
  );

  console.log('\n' + '='.repeat(62));
  console.log(`✓ Sync complete: ${updatedCount} updated, ${createdCount} created, ${deletedCount} removed.`);
  console.log(`✓ Total canonical items in Firestore: ${CANONICAL_MENU_ITEMS.length}`);
  console.log('='.repeat(62));
}

syncMenu()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('FATAL:', err);
    process.exit(1);
  });
