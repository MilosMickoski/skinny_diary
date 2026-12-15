export type SharedMealItem = {
  name: string
  quantity: number
  calories: number
  protein: number
  carbs: number
  fats: number
  sourceId?: string
  source?: string
  dataType?: string
  isVerified?: boolean
}

export type SharedMealPayload = { name: string; items: SharedMealItem[] }
export type SharedMealHash = { isShare: false } | { isShare: true; meal?: SharedMealPayload; error?: string }

const prefix = '#add-meal/'

export function encodeSharedMeal(meal: SharedMealPayload) {
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, ...meal }))
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalText(value: unknown, maxLength = 200): string | undefined {
  return typeof value === 'string' && value.length <= maxLength ? value : undefined
}

export function decodeSharedMealHash(hash: string, search = ''): SharedMealHash {
  const queryToken = new URLSearchParams(search).get('add-meal')
  if (queryToken === null && !hash.startsWith('#add-meal')) return { isShare: false }
  if (queryToken === null && !hash.startsWith(prefix)) return { isShare: true, error: 'This meal link is incomplete or invalid.' }
  try {
    const token = queryToken ?? hash.slice(prefix.length)
    if (!token || token.length > 100_000) throw new Error('Invalid link size')
    const base64 = token.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(base64 + '='.repeat((4 - base64.length % 4) % 4))
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isRecord(parsed) || parsed.version !== 1 || typeof parsed.name !== 'string' || !parsed.name.trim() || parsed.name.length > 120 || !Array.isArray(parsed.items) || parsed.items.length > 250) throw new Error('Invalid meal data')

    const items: SharedMealItem[] = parsed.items.map((value) => {
      if (!isRecord(value) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 200) throw new Error('Invalid meal item')
      const numbers = ['quantity', 'calories', 'protein', 'carbs', 'fats'] as const
      for (const key of numbers) {
        if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < (key === 'quantity' ? Number.MIN_VALUE : 0) || value[key] > 10_000_000) throw new Error('Invalid meal nutrition')
      }
      return {
        name: value.name.trim(),
        quantity: value.quantity as number,
        calories: value.calories as number,
        protein: value.protein as number,
        carbs: value.carbs as number,
        fats: value.fats as number,
        sourceId: optionalText(value.sourceId),
        source: optionalText(value.source),
        dataType: optionalText(value.dataType),
        isVerified: typeof value.isVerified === 'boolean' ? value.isVerified : undefined,
      }
    })
    return { isShare: true, meal: { name: parsed.name.trim(), items } }
  } catch {
    return { isShare: true, error: 'This meal link is invalid or has been damaged.' }
  }
}

export function decodeSharedMealLink(value: string): SharedMealHash {
  const input = value.trim()
  if (!input) return { isShare: true, error: 'Paste a meal link to import.' }
  try {
    const url = new URL(input)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Invalid link protocol')
    const decoded = decodeSharedMealHash(url.hash, url.search)
    return decoded.isShare ? decoded : { isShare: true, error: 'This link does not contain a shared meal.' }
  } catch {
    const decoded = decodeSharedMealHash(input)
    return decoded.isShare ? decoded : { isShare: true, error: 'Enter a valid shared meal link.' }
  }
}
