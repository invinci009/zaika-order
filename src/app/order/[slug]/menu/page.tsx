import MenuClient from './MenuClient'
import {
  ensureMenuCachesFresh,
  getOrderMenuCategories,
  getOrderMenuItems,
  getTables,
  normalizeTableLabel,
  resolveTableToken,
} from '@/lib/firebase/ordering'
import { hashToken } from '@/lib/ordering/tokens'
import { normalizeImageUrl } from '@/lib/ordering/validation'

export const dynamic = 'force-dynamic'
export const revalidate = 0

interface OrderMenuPageProps {
  searchParams: Promise<{ token?: string; table?: string }>
}

export default async function OrderMenuPage({ searchParams }: OrderMenuPageProps) {
  const { token, table: tableParam } = await searchParams
  await ensureMenuCachesFresh().catch(() => {})

  const [categories, items, tables, resolvedByToken] = await Promise.all([
    getOrderMenuCategories().catch(() => []),
    getOrderMenuItems().catch(() => []),
    getTables(true).catch(() => []),
    token ? resolveTableToken(hashToken(token)).catch(() => null) : Promise.resolve(null),
  ])

  const initialCategories = categories
    .filter((c) => c.active)
    .map((c) => ({ id: c.id, name: c.name }))

  const initialItems = items
    .filter((i) => i.visible)
    .map((i) => ({
      id: i.id,
      categoryId: i.categoryId,
      name: i.name,
      description: i.description || null,
      imageUrl: normalizeImageUrl(i.imageUrl),
      pricePaise: i.pricePaise,
      available: i.available,
      veg: i.veg,
      featured: i.featured,
      position: i.position,
      options: i.options || [],
    }))

  const initialTables = tables
    .filter((t) => t.active)
    .map((t) => ({ id: t.id, label: t.label, state: t.state || 'available' }))

  let initialTable: { id: string; label: string; state?: string } | null = null
  if (resolvedByToken?.table) {
    initialTable = {
      id: resolvedByToken.table.id,
      label: resolvedByToken.table.label,
      state: resolvedByToken.table.state || 'available',
    }
  } else if (tableParam) {
    const matched = initialTables.find(
      (t) => normalizeTableLabel(t.label) === normalizeTableLabel(tableParam)
    )
    if (matched) {
      initialTable = matched
    }
  }

  return (
    <MenuClient
      initialItems={initialItems}
      initialCategories={initialCategories}
      initialTables={initialTables}
      initialTable={initialTable}
    />
  )
}
