import { CANONICAL_MENU_ITEMS } from './canonicalMenu'

/**
 * Curated high-resolution food images for PM Zaika menu items.
 * Derived strictly from the canonical uploaded menu catalog.
 */
export const FOOD_IMAGE_MAP: Record<string, string> = (() => {
  const map: Record<string, string> = {}
  for (const item of CANONICAL_MENU_ITEMS) {
    map[item.name.toLowerCase()] = item.image
    if (item.legacyNames) {
      for (const alias of item.legacyNames) {
        map[alias.toLowerCase()] = item.image
      }
    }
  }
  return map
})()

export interface ChefSignatureItem {
  id: string
  name: string
  categoryName: string
  pricePaise: number
  veg: 'veg' | 'nonveg' | 'egg'
  description: string
  imageUrl: string
  tag: string
}

export const CHEF_SIGNATURES: ChefSignatureItem[] = [
  {
    id: 'zaika-spl-biryani',
    name: 'Zaika Spl. Biryani',
    categoryName: 'Biryani',
    pricePaise: 30000,
    veg: 'nonveg',
    description: 'Chef special royal platter biryani richly loaded with spiced meat and aromatic rice.',
    imageUrl: '/images/menu/067_Zaika_Spl_Biryani.webp',
    tag: 'Chef Special',
  },
  {
    id: 'chicken-murgha-musallam',
    name: 'Chicken Murgha Musallam',
    categoryName: 'Indian Non Veg Curry',
    pricePaise: 52000,
    veg: 'nonveg',
    description: 'Grand Mughlai specialty chicken slow-braised in rich saffron, nut, and spice gravy.',
    imageUrl: '/images/menu/134_Chicken_Mughlai_Mussalam.webp',
    tag: 'Royal Special',
  },
  {
    id: 'chicken-malai-kabab',
    name: 'Chicken Malai Kabab',
    categoryName: 'Tandoori',
    pricePaise: 35000,
    veg: 'nonveg',
    description: 'Melt-in-mouth chicken marinated in rich malai cream, cardamom, and white pepper.',
    imageUrl: '/images/menu/048_Chicken_Malai_Kabab.webp',
    tag: 'Must Try',
  },
  {
    id: 'paneer-butter-masala',
    name: 'Paneer Butter Masala',
    categoryName: 'Indian Veg Curry',
    pricePaise: 25000,
    veg: 'veg',
    description: 'Velvety cottage cheese simmered in a rich tomato, butter, and cashew cream sauce.',
    imageUrl: '/images/menu/098_Paneer_Butter_Masala.webp',
    tag: 'Bestseller',
  },
  {
    id: 'chicken-lollypop',
    name: 'Chicken Lollypop',
    categoryName: 'Starter Non Veg',
    pricePaise: 23000,
    veg: 'nonveg',
    description: 'Crisp chicken drumettes glazed in fiery garlic-chilli Indo-Chinese sauce.',
    imageUrl: '/images/menu/010_Chicken_Lollypop.webp',
    tag: 'Crispy Bestseller',
  },
]

/**
 * Returns a high-resolution image matching an item from the uploaded menu catalog.
 * Normalizes dish name by removing punctuation and extra spaces.
 */
export function getFoodImage(name: string, categoryId?: string): string | null {
  const rawLower = name.toLowerCase().trim()
  if (FOOD_IMAGE_MAP[rawLower]) return FOOD_IMAGE_MAP[rawLower]

  const clean = rawLower.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim()
  if (FOOD_IMAGE_MAP[clean]) return FOOD_IMAGE_MAP[clean]

  // Substring match against normalized canonical keys
  for (const [key, url] of Object.entries(FOOD_IMAGE_MAP)) {
    const keyClean = key.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim()
    if (clean === keyClean || clean.includes(keyClean) || keyClean.includes(clean)) {
      return url
    }
  }

  // Category-safe keyword fallbacks
  if (clean.includes('sweet corn') && clean.includes('non veg')) return FOOD_IMAGE_MAP['sweet corn (non veg)']
  if (clean.includes('sweet corn')) return FOOD_IMAGE_MAP['veg sweet corn']
  if (clean.includes('hot n sour') && (clean.includes('non veg') || clean.includes('chicken'))) return FOOD_IMAGE_MAP['hot n sour (non veg)']
  if (clean.includes('hot n sour')) return FOOD_IMAGE_MAP['hot n sour (veg)']
  if (clean.includes('chicken') && clean.includes('manchow')) return FOOD_IMAGE_MAP['chicken manchow soup']
  if (clean.includes('manchow')) return FOOD_IMAGE_MAP['veg manchow']
  if (clean.includes('chicken') && (clean.includes('mushroom') || clean.includes('mashroom'))) return FOOD_IMAGE_MAP['chicken mushroom soup']
  if ((clean.includes('mushroom') || clean.includes('mashroom')) && clean.includes('soup')) return FOOD_IMAGE_MAP['mushroom soup']
  if (clean.includes('mushroom') || clean.includes('mashroom')) return FOOD_IMAGE_MAP['mushroom masala']

  if (clean.includes('biryani') && clean.includes('mutton')) return FOOD_IMAGE_MAP['mutton biryani']
  if (clean.includes('biryani')) return FOOD_IMAGE_MAP['chicken biryani']
  if (clean.includes('tandoori') && !clean.includes('roti')) return FOOD_IMAGE_MAP['chicken tandoori']
  if (clean.includes('lollypop')) return FOOD_IMAGE_MAP['chicken lollypop']
  if (clean.includes('butter masala')) return FOOD_IMAGE_MAP['chicken butter masala']
  if (clean.includes('tikka')) return FOOD_IMAGE_MAP['chicken tikka']
  if (clean.includes('french fry') || clean.includes('french fries')) return FOOD_IMAGE_MAP['french fry']
  if (clean.includes('peanut') || clean.includes('penut')) return FOOD_IMAGE_MAP['peanuts masala']
  if (clean.includes('kulcha')) return FOOD_IMAGE_MAP['kulcha']
  if (clean.includes('paneer') && clean.includes('naan')) return FOOD_IMAGE_MAP['paneer garlic naan']
  if (clean.includes('garlic') && clean.includes('naan')) return FOOD_IMAGE_MAP['garlic naan']
  if (clean.includes('plain') && clean.includes('naan')) return FOOD_IMAGE_MAP['plain naan']
  if (clean.includes('roti')) return FOOD_IMAGE_MAP['plain roti']
  if (clean.includes('naan')) return FOOD_IMAGE_MAP['butter naan']
  if (clean.includes('paratha') || clean.includes('pratha')) return FOOD_IMAGE_MAP['aloo paratha']
  if (clean.includes('noodle')) return FOOD_IMAGE_MAP['veg noodles']
  if (clean.includes('paneer')) return FOOD_IMAGE_MAP['paneer butter masala']

  return categoryId ? FOOD_IMAGE_MAP['chicken biryani'] : null
}
