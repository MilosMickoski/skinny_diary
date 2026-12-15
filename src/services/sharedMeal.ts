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
const maxTokenLength = 100_000
const maxPayloadBytes = 1_000_000

function toBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(token: string) {
  const binary = atob(token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - token.length % 4) % 4))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

async function gzip(bytes: Uint8Array) {
  const safeBuffer = new Uint8Array(bytes).buffer as ArrayBuffer
  const stream = new Blob([safeBuffer]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gunzip(bytes: Uint8Array) {
  const safeBuffer = new Uint8Array(bytes).buffer as ArrayBuffer
  const stream = new Blob([safeBuffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  const expanded = new Uint8Array(await new Response(stream).arrayBuffer())
  if (expanded.length > maxPayloadBytes) throw new Error('Meal data is too large')
  return expanded
}

export async function encodeSharedMeal(meal: SharedMealPayload) {
  const compactItems = meal.items.map((item) => [item.name, item.quantity, item.calories, item.protein, item.carbs, item.fats, item.sourceId, item.source, item.dataType, item.isVerified])
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 2, name: meal.name, items: compactItems }))
  try {
    if (typeof CompressionStream !== 'undefined') return `z${toBase64Url(await gzip(bytes))}`
  } catch {
    // Older browsers can still use uncompressed links.
  }
  return toBase64Url(bytes)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalText(value: unknown, maxLength = 200): string | undefined {
  return typeof value === 'string' && value.length <= maxLength ? value : undefined
}

function validateMeal(parsed: unknown): SharedMealPayload {
  if (!isRecord(parsed) || (parsed.version !== 1 && parsed.version !== 2) || typeof parsed.name !== 'string' || !parsed.name.trim() || parsed.name.length > 120 || !Array.isArray(parsed.items) || parsed.items.length > 250) throw new Error('Invalid meal data')

  const items: SharedMealItem[] = parsed.items.map((value) => {
    const item = Array.isArray(value)
      ? { name: value[0], quantity: value[1], calories: value[2], protein: value[3], carbs: value[4], fats: value[5], sourceId: value[6], source: value[7], dataType: value[8], isVerified: value[9] }
      : value
    if (!isRecord(item) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 200) throw new Error('Invalid meal item')
    const numbers = ['quantity', 'calories', 'protein', 'carbs', 'fats'] as const
    for (const key of numbers) {
      if (typeof item[key] !== 'number' || !Number.isFinite(item[key]) || item[key] < (key === 'quantity' ? Number.MIN_VALUE : 0) || item[key] > 10_000_000) throw new Error('Invalid meal nutrition')
    }
    return {
      name: item.name.trim(),
      quantity: item.quantity as number,
      calories: item.calories as number,
      protein: item.protein as number,
      carbs: item.carbs as number,
      fats: item.fats as number,
      sourceId: optionalText(item.sourceId),
      source: optionalText(item.source),
      dataType: optionalText(item.dataType),
      isVerified: typeof item.isVerified === 'boolean' ? item.isVerified : undefined,
    }
  })
  return { name: parsed.name.trim(), items }
}

function shareToken(hash: string, search: string) {
  const queryToken = new URLSearchParams(search).get('add-meal')
  if (queryToken !== null) return { isShare: true as const, token: queryToken }
  if (!hash.startsWith('#add-meal')) return { isShare: false as const }
  if (!hash.startsWith(prefix)) return { isShare: true as const, error: 'This meal link is incomplete or invalid.' }
  return { isShare: true as const, token: hash.slice(prefix.length) }
}

export async function decodeSharedMealHash(hash: string, search = ''): Promise<SharedMealHash> {
  const share = shareToken(hash, search)
  if (!share.isShare || share.error) return share
  try {
    const { token } = share
    if (!token || token.length > maxTokenLength) throw new Error('Invalid link size')
    let bytes = fromBase64Url(token.startsWith('z') ? token.slice(1) : token)
    if (token.startsWith('z')) {
      if (typeof DecompressionStream === 'undefined') throw new Error('Compressed meal links are not supported in this browser')
      bytes = await gunzip(bytes)
    }
    if (bytes.length > maxPayloadBytes) throw new Error('Meal data is too large')
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return { isShare: true, meal: validateMeal(parsed) }
  } catch {
    return { isShare: true, error: 'This meal link is invalid or has been damaged.' }
  }
}

export async function decodeSharedMealLink(value: string): Promise<SharedMealHash> {
  const input = value.trim()
  if (!input) return { isShare: true, error: 'Paste a meal link to import.' }
  try {
    const url = new URL(input)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Invalid link protocol')
    const decoded = await decodeSharedMealHash(url.hash, url.search)
    return decoded.isShare ? decoded : { isShare: true, error: 'This link does not contain a shared meal.' }
  } catch {
    const decoded = await decodeSharedMealHash(input)
    return decoded.isShare ? decoded : { isShare: true, error: 'Enter a valid shared meal link.' }
  }
}
