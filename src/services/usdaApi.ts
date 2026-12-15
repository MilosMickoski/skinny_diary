const USDA_API_BASE = 'https://api.nal.usda.gov/fdc/v1'

export type UsdaFoodOption = {
  id: string
  name: string
  brand?: string
  sourceId?: string
  source?: string
  dataType?: string
  /** Indicates source provenance, not a guarantee that the value is error-free. */
  isVerified?: boolean
  defaultQuantity: number
  caloriesPerGram: number
  proteinPerGram: number
  carbsPerGram: number
  fatsPerGram: number
  basisLabel: string
}

export type FoodLookupOption = UsdaFoodOption & {
  usedBefore?: boolean
  calorieOptions?: Array<{ label: string; caloriesPerGram: number }>
}

type UsdaNutrient = {
  nutrientNumber?: string
  nutrientId?: number
  nutrientName?: string
  unitName?: string
  value?: number
}

type UsdaSearchFood = {
  fdcId: number
  description?: string
  brandOwner?: string
  servingSize?: number
  servingSizeUnit?: string
  dataType?: string
  foodNutrients?: UsdaNutrient[]
}

function servingInGrams(value: number, unit: string): number {
  const normalizedUnit = unit.trim().toLowerCase()
  if (normalizedUnit === 'g' || normalizedUnit === 'gram' || normalizedUnit === 'grams') return value
  if (normalizedUnit === 'kg' || normalizedUnit === 'kilogram' || normalizedUnit === 'kilograms') return value * 1000
  if (normalizedUnit === 'mg' || normalizedUnit === 'milligram' || normalizedUnit === 'milligrams') return value / 1000
  if (normalizedUnit === 'oz' || normalizedUnit === 'ounce' || normalizedUnit === 'ounces') return value * 28.3495
  if (normalizedUnit === 'lb' || normalizedUnit === 'lbs' || normalizedUnit === 'pound' || normalizedUnit === 'pounds') return value * 453.592
  return 0
}

type UsdaSearchResponse = {
  foods?: UsdaSearchFood[]
}

function findNutrient(food: UsdaSearchFood, nutrientNumber: string | string[], nutrientId: number): number {
  const numbers = Array.isArray(nutrientNumber) ? nutrientNumber : [nutrientNumber]
  const nutrient = food.foodNutrients?.find((item) => numbers.includes(String(item.nutrientNumber ?? '')) || item.nutrientId === nutrientId)
  return Number(nutrient?.value ?? 0)
}

function findEnergy(food: UsdaSearchFood): number {
  const byId = findNutrient(food, ['1008', '208'], 1008)
  if (byId > 0) return byId
  const energy = food.foodNutrients?.find((item) => {
    const name = item.nutrientName?.trim().toLowerCase() ?? ''
    const unit = item.unitName?.trim().toLowerCase() ?? ''
    return name === 'energy' && (unit === 'kcal' || unit === 'kcalorie')
  })
  return Number(energy?.value ?? 0)
}

function toFoodOption(food: UsdaSearchFood): UsdaFoodOption {
  const sourceQuantity = Number(food.servingSize) > 0 ? Number(food.servingSize) : 100
  const unit = food.servingSizeUnit?.trim().toLowerCase() || 'g'
  // FoodData Central commonly uses 1008 for Energy (kcal), while some older
  // records expose the legacy 208 nutrient number.
  let calories = findEnergy(food)
  const protein = findNutrient(food, '203', 1003)
  const carbs = findNutrient(food, '205', 1005)
  const fats = findNutrient(food, '204', 1004)
  // A few USDA search records omit a usable Energy value even though their
  // macronutrients are present. Use the standard macro estimate as a fallback.
  if (calories <= 0) {
    const fat = findNutrient(food, '204', 1004)
    const carbs = findNutrient(food, '205', 1005)
    calories = protein * 4 + fat * 9 + carbs * 4
  }
  const grams = servingInGrams(sourceQuantity, unit) || 100
  return {
    id: String(food.fdcId),
    name: food.description?.trim() || 'Unnamed USDA food',
    brand: food.brandOwner?.trim() || undefined,
    sourceId: String(food.fdcId),
    source: 'USDA FoodData Central',
    dataType: food.dataType,
    isVerified: true,
    defaultQuantity: grams,
    caloriesPerGram: calories / grams,
    proteinPerGram: protein / grams,
    carbsPerGram: carbs / grams,
    fatsPerGram: fats / grams,
    basisLabel: `${grams}g source basis`,
  }
}

async function requestUsda(path: string, apiKey: string): Promise<Response> {
  const key = apiKey.trim()
  if (!key) throw new Error('Add a USDA API key in Settings before searching.')
  return fetch(`${USDA_API_BASE}${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`)
}

export async function testUsdaApiKey(apiKey: string): Promise<void> {
  const response = await requestUsda('/foods/search?query=apple&pageSize=1', apiKey)
  if (!response.ok) {
    if (response.status === 403) throw new Error('USDA rejected this key. Check that it is correct and active.')
    if (response.status === 429) throw new Error('USDA rate limit reached. Try again later.')
    throw new Error(`USDA key test failed (HTTP ${response.status}).`)
  }
}

export async function searchUsdaFoods(query: string, apiKey: string, includeBranded = false): Promise<UsdaFoodOption[]> {
  const cleanQuery = query.trim()
  if (!cleanQuery) return []
  const key = apiKey.trim()
  if (!key) throw new Error('Add a USDA API key in Settings before searching.')
  const dataType = includeBranded
    ? ['Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded']
    : ['Foundation', 'SR Legacy', 'Survey (FNDDS)']
  const response = await fetch(`${USDA_API_BASE}/foods/search?api_key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: cleanQuery, pageSize: 10, dataType }),
  })
  if (!response.ok) {
    if (response.status === 403) throw new Error('USDA rejected this key. Check Settings and try again.')
    if (response.status === 429) throw new Error('USDA rate limit reached. Try again later.')
    throw new Error(`USDA search failed (HTTP ${response.status}).`)
  }
  const payload = await response.json() as UsdaSearchResponse
  return (payload.foods ?? []).map(toFoodOption)
}

type OpenFoodFactsResponse = {
  status?: number
  product?: {
    product_name?: string
    product_name_en?: string
    brands?: string
    brands_en?: string
    quantity?: string
    serving_size?: string
    nutriments?: Record<string, number | undefined>
    countries_tags_en?: string[]
    stores_tags_en?: string[]
  }
}

function parseGramQuantity(value?: string): number {
  // Open Food Facts commonly returns values such as "1 portion (350 g)".
  const match = value?.match(/(\d+(?:[.,]\d+)?)\s*g\b/i)
  if (!match) return 0
  const grams = Number(match[1].replace(',', '.'))
  return Number.isFinite(grams) && grams > 0 ? grams : 0
}

function openFoodFactsCodeVariants(barcode: string): string[] {
  const variants = [barcode]
  // Some product records are indexed as a 13-digit GTIN even when the
  // printed barcode is shorter. Keep the scanned form first, then try the
  // zero-padded GTIN representation.
  if (barcode.length < 13) variants.push(barcode.padStart(13, '0'))
  return [...new Set(variants)]
}

async function requestOpenFoodFacts(code: string, version: 'v3' | 'v2'): Promise<OpenFoodFactsResponse | null> {
  const fields = 'code,product_name,product_name_en,brands,brands_en,quantity,serving_size,nutriments,countries_tags_en,stores_tags_en'
  const url = version === 'v3'
    ? `https://world.openfoodfacts.org/api/v3/product/${encodeURIComponent(code)}.json?cc=au&lc=en&tags_lc=en&fields=${fields}`
    : `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?cc=au&lc=en&fields=${fields}`
  const response = await fetch(url)
  if (!response.ok) return null
  const payload = await response.json() as OpenFoodFactsResponse
  return payload.status === 1 && payload.product ? payload : null
}

export async function lookupOpenFoodFacts(barcode: string): Promise<FoodLookupOption> {
  const cleanBarcode = barcode.replace(/\D/g, '')
  if (!cleanBarcode) throw new Error('Enter a valid barcode.')
  // Try the current API first, then the legacy endpoint for older records.
  // Ask Open Food Facts to localize the response for Australia and English.
  let payload: OpenFoodFactsResponse | null = null
  for (const code of openFoodFactsCodeVariants(cleanBarcode)) {
    payload = await requestOpenFoodFacts(code, 'v3')
    if (payload) break
  }
  if (!payload) {
    for (const code of openFoodFactsCodeVariants(cleanBarcode)) {
      payload = await requestOpenFoodFacts(code, 'v2')
      if (payload) break
    }
  }
  if (!payload?.product) throw new Error('Product not found in Open Food Facts.')
  const nutriments = payload.product.nutriments ?? {}
  const reportedCaloriesPer100g = Number(nutriments['energy-kcal_100g'] ?? 0)
  const kilojoulesPer100g = Number(nutriments['energy-kj_100g'] ?? 0)
  const convertedCaloriesPer100g = kilojoulesPer100g > 0 ? kilojoulesPer100g / 4.184 : 0
  // Some imported records contain a kcal value with a misplaced decimal or
  // otherwise disagree with the kJ value. Prefer the physically equivalent
  // kJ conversion when the two values differ substantially.
  const energyDiscrepancy = convertedCaloriesPer100g > 0 && reportedCaloriesPer100g > 0
    ? Math.abs(reportedCaloriesPer100g - convertedCaloriesPer100g) / convertedCaloriesPer100g
    : 0
  const caloriesPer100g = convertedCaloriesPer100g > 0 && (!reportedCaloriesPer100g || energyDiscrepancy > 0.2)
    ? convertedCaloriesPer100g
    : reportedCaloriesPer100g
  const proteinPer100g = Number(nutriments['proteins_100g'] ?? 0)
  const carbsPer100g = Number(nutriments['carbohydrates_100g'] ?? 0)
  const fatsPer100g = Number(nutriments['fat_100g'] ?? 0)
  const productName = payload.product.product_name_en?.trim() || payload.product.product_name?.trim()
  if (!productName || caloriesPer100g <= 0) throw new Error('This product does not have usable calorie data.')
  const calorieOptions = energyDiscrepancy > 0.2
    ? [
      { label: `kJ conversion (${Math.round(convertedCaloriesPer100g)} cal/100g)`, caloriesPerGram: convertedCaloriesPer100g / 100 },
      { label: `Reported kcal (${Math.round(reportedCaloriesPer100g)} cal/100g)`, caloriesPerGram: reportedCaloriesPer100g / 100 },
    ]
    : undefined
  const defaultQuantity = parseGramQuantity(payload.product.serving_size) || parseGramQuantity(payload.product.quantity) || 100
  return { id: cleanBarcode, sourceId: cleanBarcode, source: 'Open Food Facts', name: productName, brand: payload.product.brands_en?.trim() || payload.product.brands?.trim(), defaultQuantity, caloriesPerGram: caloriesPer100g / 100, proteinPerGram: proteinPer100g / 100, carbsPerGram: carbsPer100g / 100, fatsPerGram: fatsPer100g / 100, basisLabel: '100g source basis', isVerified: false, calorieOptions }
}
