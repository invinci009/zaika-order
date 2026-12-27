import 'server-only'
import { FieldValue, type Firestore } from 'firebase-admin/firestore'
import { getAdminFirestore } from './admin'
import { invalidateCache } from '../cache'

export type SyncScope =
  | 'orders'
  | 'serviceRequests'
  | 'menu'
  | 'settings'
  | 'campaigns'
  | 'loyalty'
  | 'orderSeq'

export interface SyncStateData {
  ordersUpdatedAt: number
  serviceRequestsUpdatedAt: number
  menuUpdatedAt: number
  settingsUpdatedAt: number
  campaignsUpdatedAt: number
  loyaltyUpdatedAt: number
  orderSeqUpdatedAt: number
}

interface SyncStateRuntime {
  remote: SyncStateData
  syncedAt: SyncStateData
  fetchedAt: number
  inFlight: Promise<SyncStateData> | null
}

const ZERO_SYNC = (): SyncStateData => ({
  ordersUpdatedAt: 0,
  serviceRequestsUpdatedAt: 0,
  menuUpdatedAt: 0,
  settingsUpdatedAt: 0,
  campaignsUpdatedAt: 0,
  loyaltyUpdatedAt: 0,
  orderSeqUpdatedAt: 0,
})

declare global {
  var __rp_globalSyncRuntime: SyncStateRuntime | undefined
}

const runtime: SyncStateRuntime = (globalThis.__rp_globalSyncRuntime ??= {
  remote: ZERO_SYNC(),
  syncedAt: ZERO_SYNC(),
  fetchedAt: 0,
  inFlight: null,
})

const SCOPE_FIELD: Record<SyncScope, keyof SyncStateData> = {
  orders: 'ordersUpdatedAt',
  serviceRequests: 'serviceRequestsUpdatedAt',
  menu: 'menuUpdatedAt',
  settings: 'settingsUpdatedAt',
  campaigns: 'campaignsUpdatedAt',
  loyalty: 'loyaltyUpdatedAt',
  orderSeq: 'orderSeqUpdatedAt',
}

function toEpochMs(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string' && val.trim()) {
    const asNum = Number(val)
    if (Number.isFinite(asNum)) return asNum
    const parsed = Date.parse(val)
    if (Number.isFinite(parsed)) return parsed
  }
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis()
  }
  return 0
}

function getDb(): Firestore {
  return getAdminFirestore()
}

/**
 * Shared 10s coalesced reader for counters/syncState.
 * Coordinates cache invalidation across all Vercel serverless lambdas using
 * at most 1 single Firestore doc read every 10 seconds across all collections.
 */
export async function getSyncState(): Promise<SyncStateData> {
  const now = Date.now()
  if (runtime.fetchedAt > 0 && now - runtime.fetchedAt < 10_000) {
    return runtime.remote
  }
  if (runtime.inFlight) {
    return runtime.inFlight
  }
  const p = (async (): Promise<SyncStateData> => {
    try {
      const snap = await getDb().doc('counters/syncState').get()
      const data = snap.exists ? snap.data() : undefined
      const next: SyncStateData = {
        ordersUpdatedAt: toEpochMs(data?.ordersUpdatedAt),
        serviceRequestsUpdatedAt: toEpochMs(data?.serviceRequestsUpdatedAt),
        menuUpdatedAt: toEpochMs(data?.menuUpdatedAt),
        settingsUpdatedAt: toEpochMs(data?.settingsUpdatedAt),
        campaignsUpdatedAt: toEpochMs(data?.campaignsUpdatedAt),
        loyaltyUpdatedAt: toEpochMs(data?.loyaltyUpdatedAt),
        orderSeqUpdatedAt: toEpochMs(data?.orderSeqUpdatedAt),
      }
      runtime.remote = next
      runtime.fetchedAt = Date.now()
      return next
    } finally {
      runtime.inFlight = null
    }
  })()
  runtime.inFlight = p
  return p
}

export async function bumpSyncState(scope: SyncScope): Promise<void> {
  try {
    const db = getDb()
    const now = Date.now()
    const field = SCOPE_FIELD[scope]
    runtime.remote[field] = now
    runtime.syncedAt[field] = now
    runtime.fetchedAt = now
    await db.doc('counters/syncState').set(
      {
        [field]: now,
        [`${scope}Version`]: FieldValue.increment(1),
        lastUpdatedAt: now,
      },
      { merge: true }
    )
  } catch {
    // Non-critical background sync
  }
}

export async function ensureScopeFresh(scope: SyncScope, cachePrefixes: string[]): Promise<void> {
  const sync = await getSyncState()
  const field = SCOPE_FIELD[scope]
  if (sync[field] > runtime.syncedAt[field]) {
    runtime.syncedAt[field] = sync[field]
    for (const prefix of cachePrefixes) {
      invalidateCache(prefix, sync[field])
    }
  }
}
