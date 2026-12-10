// Special Party Pack / Mehman Nawazi items were removed so the restaurant menu
// stays strictly derived from the official uploaded printed menu card images.

export interface SpecialItemDef {
  id: string
  name: string
  pricePaise: number
  priceFormatted: string
  quantity: string
  veg: boolean
  description: string
}

export interface HandiOptionDef {
  id: string
  serves: string
  pricePaise: number
  priceFormatted: string
  perPerson: string
}

export interface HandiGroupDef {
  category: string
  veg: boolean
  description: string
  items: HandiOptionDef[]
}

export const PARTY_PACK_ITEMS: SpecialItemDef[] = []

export const SHAN_E_BIRYANI_GROUPS: HandiGroupDef[] = []

export const ALL_SPECIAL_ITEMS_MAP: Map<string, SpecialItemDef> = new Map()

export function isSpecialMenuItem(itemId: string): boolean {
  void itemId
  return false
}
