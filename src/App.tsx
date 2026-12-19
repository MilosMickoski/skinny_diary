import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { BarcodeFormat, DecodeHintType } from '@zxing/library'
import { lookupOpenFoodFacts, searchUsdaFoods, testUsdaApiKey, type FoodLookupOption } from './services/usdaApi'
import { decodeSharedMealHash, decodeSharedMealLink, encodeSharedMeal, type SharedMealPayload } from './services/sharedMeal'

type MealName = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack'
type Screen = 'diary' | 'settings' | 'add-food' | 'manual-food' | 'edit-food' | 'scanner' | 'custom-meal' | 'shared-meal'
type AppMode = 'girl' | 'boy'
type NutrientVisibility = { calories: boolean; protein: boolean; carbs: boolean; fats: boolean }
type FoodEntry = { id: string; name: string; meal: MealName; date: string; quantity: number; unit: 'g'; calories: number; protein: number; carbs: number; fats: number; sourceId?: string; source?: string; dataType?: string; isVerified?: boolean; logMealId?: string; logMealName?: string }
type CustomMealItem = Omit<FoodEntry, 'meal' | 'date'>
type CustomMeal = { id: string; name: string; items: CustomMealItem[]; createdAt: number; updatedAt: number }
type Goals = { calories: number; protein: number; carbs: number; fats: number }
type SettingsValues = Goals & { usdaApiKey: string; mode: AppMode; nutrients: NutrientVisibility }
type FoodHistory = FoodLookupOption & { lastQuantity: number; lastUsedAt: number }
type FoodNameAliases = Record<string, string>

const mealNames: MealName[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack']
const defaultGoals: Goals = { calories: 2000, protein: 140, carbs: 250, fats: 65 }
const defaultNutrients: NutrientVisibility = { calories: true, protein: true, carbs: false, fats: false }
const USDA_API_KEY_STORAGE_KEY = 'skinny-diary.usda-api-key'
const HISTORY_STORAGE_KEY = 'skinny-diary.food-history'
const FOOD_NAME_ALIASES_STORAGE_KEY = 'skinny-diary.food-name-aliases'
const CUSTOM_MEALS_STORAGE_KEY = 'skinny-diary.custom-meals'
const BUILT_IN_ENTRY_IDS = new Set(['oats', 'yoghurt', 'chicken'])

function readJson<T>(key: string, fallback: T): T { try { const saved = localStorage.getItem(key); return saved ? JSON.parse(saved) as T : fallback } catch { return fallback } }
function localDateKey(date = new Date()) { const year = date.getFullYear(); const month = String(date.getMonth() + 1).padStart(2, '0'); const day = String(date.getDate()).padStart(2, '0'); return `${year}-${month}-${day}` }
function isLocalDateKey(value: unknown): value is string { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const [year, month, day] = value.split('-').map(Number); const date = new Date(year, month - 1, day); return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day }
function loadEntries() {
  const saved = readJson<FoodEntry[]>('skinny-diary.entries', [])
  const today = localDateKey()
  const entries = saved.filter((entry) => !BUILT_IN_ENTRY_IDS.has(entry.id)).map((entry) => ({ ...entry, date: isLocalDateKey(entry.date) ? entry.date : today, calories: Number(entry.calories) || 0, protein: Number(entry.protein) || 0, carbs: Number(entry.carbs) || 0, fats: Number(entry.fats) || 0 }))
  if (JSON.stringify(entries) !== JSON.stringify(saved)) localStorage.setItem('skinny-diary.entries', JSON.stringify(entries))
  return entries
}
function loadGoals() { return { ...defaultGoals, ...readJson<Partial<Goals>>('skinny-diary.goals', {}) } }
function loadUsdaApiKey() { return localStorage.getItem(USDA_API_KEY_STORAGE_KEY) ?? '' }
function loadHistory() { return readJson<FoodHistory[]>(HISTORY_STORAGE_KEY, []).map((item) => ({ ...item, caloriesPerGram: Number(item.caloriesPerGram) || 0, proteinPerGram: Number(item.proteinPerGram) || 0, carbsPerGram: Number(item.carbsPerGram) || 0, fatsPerGram: Number(item.fatsPerGram) || 0 })) }
function loadCustomMeals(): CustomMeal[] { return readJson<CustomMeal[]>(CUSTOM_MEALS_STORAGE_KEY, []).filter((meal) => meal && typeof meal.id === 'string' && typeof meal.name === 'string' && Array.isArray(meal.items)).map((meal) => ({ ...meal, items: meal.items.map((item) => ({ ...item, quantity: Number(item.quantity) || 0, calories: Number(item.calories) || 0, protein: Number(item.protein) || 0, carbs: Number(item.carbs) || 0, fats: Number(item.fats) || 0 })) })) }
function loadMode(): AppMode { return readJson<AppMode>('skinny-diary.mode', 'girl') === 'boy' ? 'boy' : 'girl' }
function loadNutrients(): NutrientVisibility { return { ...defaultNutrients, ...readJson<Partial<NutrientVisibility>>('skinny-diary.nutrients', {}) } }
function foodKey(food: Pick<FoodLookupOption, 'sourceId' | 'name'>) { return food.sourceId ? `source:${food.sourceId}` : `name:${food.name.trim().toLowerCase()}` }
function foodNameKey(food: Pick<FoodLookupOption, 'sourceId' | 'source'>) { return food.sourceId ? `${food.source?.trim().toLowerCase() ?? 'unknown'}:${food.sourceId.trim()}` : null }
function foodName(food: Pick<FoodLookupOption, 'sourceId' | 'source' | 'name'>, aliases: FoodNameAliases) { const key = foodNameKey(food); return key ? aliases[key] ?? food.name : food.name }
function formatQuantity(value: number) { return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2))) }

function App() {
  const [hasInitialSharedMeal] = useState(() => new URLSearchParams(window.location.search).has('add-meal') || window.location.hash.startsWith('#add-meal'))
  const [screen, setScreen] = useState<Screen>(hasInitialSharedMeal ? 'shared-meal' : 'diary')
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [screen])
  const [incomingSharedMeal, setIncomingSharedMeal] = useState<SharedMealPayload | null>(null)
  const [sharedMealError, setSharedMealError] = useState('')
  const [sharedMealLoading, setSharedMealLoading] = useState(hasInitialSharedMeal)
  const [entries, setEntries] = useState<FoodEntry[]>(loadEntries)
  const [currentDate, setCurrentDate] = useState(localDateKey)
  const [customMeals, setCustomMeals] = useState<CustomMeal[]>(loadCustomMeals)
  const [history, setHistory] = useState<FoodHistory[]>(loadHistory)
  const [foodNameAliases, setFoodNameAliases] = useState<FoodNameAliases>(() => readJson<FoodNameAliases>(FOOD_NAME_ALIASES_STORAGE_KEY, {}))
  const [goals, setGoals] = useState<Goals>(loadGoals)
  const [usdaApiKey, setUsdaApiKey] = useState(loadUsdaApiKey)
  const [mode, setMode] = useState<AppMode>(loadMode)
  const [nutrients, setNutrients] = useState<NutrientVisibility>(loadNutrients)
  const [selectedMeal, setSelectedMeal] = useState<MealName>('Breakfast')
  const [selectedFood, setSelectedFood] = useState<FoodLookupOption | null>(null)
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null)
  const [activeCustomMealId, setActiveCustomMealId] = useState<string | null>(null)
  const [selectedCustomIngredientId, setSelectedCustomIngredientId] = useState<string | null>(null)
  const todayEntries = useMemo(() => entries.filter((entry) => entry.date === currentDate), [entries, currentDate])
  const totals = useMemo(() => todayEntries.reduce((sum, entry) => ({ calories: sum.calories + entry.calories, protein: sum.protein + entry.protein, carbs: sum.carbs + (entry.carbs ?? 0), fats: sum.fats + (entry.fats ?? 0) }), { calories: 0, protein: 0, carbs: 0, fats: 0 }), [todayEntries])

  useEffect(() => {
    let midnightTimeout: number | undefined
    const refreshDate = () => setCurrentDate(localDateKey())
    const scheduleMidnightRefresh = () => {
      const now = new Date()
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      midnightTimeout = window.setTimeout(() => { refreshDate(); scheduleMidnightRefresh() }, Math.max(1, nextMidnight.getTime() - now.getTime()))
    }
    window.addEventListener('focus', refreshDate)
    document.addEventListener('visibilitychange', refreshDate)
    scheduleMidnightRefresh()
    return () => { window.clearTimeout(midnightTimeout); window.removeEventListener('focus', refreshDate); document.removeEventListener('visibilitychange', refreshDate) }
  }, [])

  useEffect(() => {
    function restoreEmptyNumber(event: FocusEvent) {
      const input = event.target
      if (!(input instanceof HTMLInputElement) || input.type !== 'number' || input.value !== '' || input.closest('.goal-input')) return
      const initialValue = Number(input.defaultValue)
      const minimum = Number(input.min)
      const fallback = Number.isFinite(initialValue) && initialValue > 0 ? initialValue : Number.isFinite(minimum) && minimum > 0 ? minimum : 100
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      valueSetter?.call(input, String(fallback))
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    document.addEventListener('focusout', restoreEmptyNumber)
    return () => document.removeEventListener('focusout', restoreEmptyNumber)
  }, [])

  function saveEntries(next: FoodEntry[]) { setEntries(next); localStorage.setItem('skinny-diary.entries', JSON.stringify(next)) }
  function saveCustomMeals(next: CustomMeal[]) { setCustomMeals(next); localStorage.setItem(CUSTOM_MEALS_STORAGE_KEY, JSON.stringify(next)) }
  function recordFoodHistory(entry: FoodEntry) {
    recordFoodHistoryBatch([entry])
  }
  function recordFoodHistoryBatch(entriesToRecord: FoodEntry[]) {
    setHistory((currentHistory) => {
      const nextHistory = [...currentHistory]
      for (const entry of entriesToRecord) {
        if (!Number.isFinite(entry.quantity) || entry.quantity <= 0) continue
        const historyRecord: FoodHistory = { id: entry.sourceId ?? entry.name, name: foodName(entry, foodNameAliases), sourceId: entry.sourceId, source: entry.source, dataType: entry.dataType, isVerified: entry.isVerified, caloriesPerGram: entry.calories / entry.quantity, proteinPerGram: entry.protein / entry.quantity, carbsPerGram: entry.carbs / entry.quantity, fatsPerGram: entry.fats / entry.quantity, defaultQuantity: entry.quantity, basisLabel: 'Previously tracked', lastQuantity: entry.quantity, lastUsedAt: Date.now() }
        const historyIndex = nextHistory.findIndex((item) => foodKey(item) === foodKey(historyRecord))
        if (historyIndex < 0) nextHistory.push(historyRecord); else nextHistory[historyIndex] = historyRecord
      }
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(nextHistory))
      return nextHistory
    })
  }
  function recordImportedMealItems(items: CustomMealItem[]) {
    recordFoodHistoryBatch(items.map((item) => ({ ...item, name: foodName(item, foodNameAliases), id: crypto.randomUUID(), meal: selectedMeal, date: localDateKey(), unit: 'g' })))
  }
  function persistFoodNameAlias(food: Pick<FoodLookupOption, 'sourceId' | 'source' | 'name'>, newName: string, entriesToUpdate = entries, mealsToUpdate = customMeals) {
    const key = foodNameKey(food)
    const name = newName.trim()
    if (!key || !name || name === food.name.trim()) return false
    const nextAliases = { ...foodNameAliases, [key]: name }
    setFoodNameAliases(nextAliases)
    localStorage.setItem(FOOD_NAME_ALIASES_STORAGE_KEY, JSON.stringify(nextAliases))
    const matchesSource = (item: Pick<FoodLookupOption, 'sourceId' | 'source'>) => foodNameKey(item) === key
    saveEntries(entriesToUpdate.map((item) => matchesSource(item) ? { ...item, name } : item))
    saveCustomMeals(mealsToUpdate.map((customMeal) => {
      const items = customMeal.items.map((item) => matchesSource(item) ? { ...item, name } : item)
      return items.some((item, index) => item !== customMeal.items[index]) ? { ...customMeal, items, updatedAt: Date.now() } : customMeal
    }))
    const nextHistory = history.map((item) => matchesSource(item) ? { ...item, name } : item)
    setHistory(nextHistory)
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(nextHistory))
    setSelectedFood((current) => current && matchesSource(current) ? { ...current, name } : current)
    return true
  }
  function withFoodNameAlias(food: FoodLookupOption): FoodLookupOption { return { ...food, name: foodName(food, foodNameAliases) } }
  function autoSaveFoodName(food: FoodLookupOption, newName: string, entryId?: string, customIngredientId?: string) {
    if (!newName.trim()) return
    if (persistFoodNameAlias(food, newName)) return
    if (foodNameKey(food)) return
    const name = newName.trim()
    if (entryId) saveEntries(entries.map((entry) => entry.id === entryId ? { ...entry, name } : entry))
    if (customIngredientId) saveCustomMeals(customMeals.map((customMeal) => {
      const items = customMeal.items.map((item) => item.id === customIngredientId ? { ...item, name } : item)
      return items.some((item, index) => item !== customMeal.items[index]) ? { ...customMeal, items, updatedAt: Date.now() } : customMeal
    }))
    const previousKey = foodKey(food)
    const nextHistory = history.map((item) => foodKey(item) === previousKey ? { ...item, name } : item)
    setHistory(nextHistory)
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(nextHistory))
    setSelectedFood((current) => current?.id === food.id ? { ...current, name } : current)
  }
  function openAddFood(meal: MealName = 'Breakfast') { setSelectedMeal(meal); setSelectedEntryId(null); setSelectedCustomIngredientId(null); setActiveCustomMealId(null); setSelectedFood(null); setScreen('add-food') }
  function createCustomMeal() { const now = Date.now(); const customMeal: CustomMeal = { id: crypto.randomUUID(), name: 'New meal', items: [], createdAt: now, updatedAt: now }; saveCustomMeals([customMeal, ...customMeals]); setActiveCustomMealId(customMeal.id); setSelectedCustomIngredientId(null); setScreen('custom-meal') }
  function openCustomMeal(id: string) { setActiveCustomMealId(id); setSelectedCustomIngredientId(null); setScreen('custom-meal') }
  function addEntry(entry: FoodEntry) {
    const isEditing = entries.some((existing) => existing.id === entry.id)
    const existingEntry = entries.find((existing) => existing.id === entry.id)
    const completeEntry = { ...existingEntry, ...entry, date: existingEntry?.date ?? entry.date ?? localDateKey(), logMealId: entry.logMealId ?? existingEntry?.logMealId, logMealName: entry.logMealName ?? existingEntry?.logMealName, calories: Number(entry.calories) || 0, protein: Number(entry.protein) || 0, carbs: Number(entry.carbs) || 0, fats: Number(entry.fats) || 0 }
    const nextEntries = isEditing ? entries.map((existing) => existing.id === entry.id ? completeEntry : existing) : [...entries, completeEntry]
    const nameAliasSaved = selectedFood ? persistFoodNameAlias(selectedFood, entry.name, nextEntries) : false
    if (!nameAliasSaved) saveEntries(nextEntries)
    recordFoodHistory(completeEntry); setSelectedFood(null); setSelectedEntryId(null); setScreen('diary')
  }
  function quickAddFood(food: FoodLookupOption, quantity: number, meal: MealName) {
    if (!Number.isFinite(quantity) || quantity <= 0) return
    const entry: FoodEntry = { id: crypto.randomUUID(), name: food.name, meal, date: localDateKey(), quantity, unit: 'g', calories: (food.calorieOptions?.[0]?.caloriesPerGram ?? food.caloriesPerGram) * quantity, protein: food.proteinPerGram * quantity, carbs: (food.carbsPerGram ?? 0) * quantity, fats: (food.fatsPerGram ?? 0) * quantity, sourceId: food.sourceId, source: food.source, dataType: food.dataType, isVerified: food.isVerified }
    if (activeCustomMealId) {
      saveCustomMeals(customMeals.map((customMeal) => customMeal.id === activeCustomMealId ? { ...customMeal, items: [...customMeal.items, (({ meal: _dailyMeal, date: _date, ...item }) => item)(entry)], updatedAt: Date.now() } : customMeal))
    } else saveEntries([...entries, entry])
    recordFoodHistory(entry)
  }
  function quickAddCustomMeal(customMealId: string, meal: MealName) {
    const customMeal = customMeals.find((item) => item.id === customMealId)
    if (!customMeal?.items.length) return
    const logMealId = crypto.randomUUID()
    const addedItems = customMeal.items.map((item) => ({ ...item, id: crypto.randomUUID(), meal, date: localDateKey(), logMealId, logMealName: customMeal.name }))
    saveEntries([...entries, ...addedItems])
  }
  function removeEntry(id: string) { saveEntries(entries.filter((entry) => entry.id !== id)) }
  function removeLogMeal(logMealId: string) { saveEntries(entries.filter((entry) => entry.logMealId !== logMealId)) }
  function saveCustomMealItem(entry: FoodEntry) {
    if (!activeCustomMealId) return
    const { meal: _dailyMeal, date: _date, ...item } = entry
    const next = customMeals.map((customMeal) => customMeal.id !== activeCustomMealId ? customMeal : { ...customMeal, items: selectedCustomIngredientId ? customMeal.items.map((existing) => existing.id === selectedCustomIngredientId ? { ...item, id: selectedCustomIngredientId } : existing) : [...customMeal.items, item], updatedAt: Date.now() })
    const nameAliasSaved = selectedFood ? persistFoodNameAlias(selectedFood, entry.name, entries, next) : false
    if (!nameAliasSaved) saveCustomMeals(next)
    recordFoodHistory(entry); setSelectedFood(null); setSelectedCustomIngredientId(null); setScreen('custom-meal')
  }
  function editCustomMealItem(item: CustomMealItem) {
    setSelectedCustomIngredientId(item.id)
    setSelectedFood({ id: item.sourceId ?? item.id, name: item.name, sourceId: item.sourceId, source: item.source, dataType: item.dataType, isVerified: item.isVerified, defaultQuantity: item.quantity, caloriesPerGram: item.quantity ? item.calories / item.quantity : 0, proteinPerGram: item.quantity ? item.protein / item.quantity : 0, carbsPerGram: item.quantity ? item.carbs / item.quantity : 0, fatsPerGram: item.quantity ? item.fats / item.quantity : 0, basisLabel: 'Meal ingredient' })
    setScreen('edit-food')
  }
  function removeCustomMealItem(itemId: string) { if (!activeCustomMealId) return; saveCustomMeals(customMeals.map((customMeal) => customMeal.id === activeCustomMealId ? { ...customMeal, items: customMeal.items.filter((item) => item.id !== itemId), updatedAt: Date.now() } : customMeal)) }
  function updateCustomMealName(name: string) { if (!activeCustomMealId) return; saveCustomMeals(customMeals.map((customMeal) => customMeal.id === activeCustomMealId ? { ...customMeal, name, updatedAt: Date.now() } : customMeal)) }
  function replaceCustomMealFromLink(payload: SharedMealPayload) {
    if (!activeCustomMealId) return
    const existingMeal = customMeals.find((customMeal) => customMeal.id === activeCustomMealId)
    if (!existingMeal) return
    const replacement: CustomMeal = { ...existingMeal, name: payload.name, items: payload.items.map((item) => ({ ...item, name: foodName(item, foodNameAliases), id: crypto.randomUUID(), unit: 'g' })), updatedAt: Date.now() }
    saveCustomMeals(customMeals.map((customMeal) => customMeal.id === activeCustomMealId ? replacement : customMeal))
    recordImportedMealItems(replacement.items)
  }
  function deleteCustomMeal() { if (!activeCustomMealId) return; saveCustomMeals(customMeals.filter((item) => item.id !== activeCustomMealId)); setActiveCustomMealId(null); setSelectedCustomIngredientId(null); setScreen('add-food') }
  async function copyCustomMealLink(meal: CustomMeal) {
    const payload: SharedMealPayload = { name: meal.name, items: meal.items.map(({ name, quantity, calories, protein, carbs, fats, sourceId, source, dataType, isVerified }) => ({ name: foodName({ name, sourceId, source }, foodNameAliases), quantity, calories, protein, carbs, fats, sourceId, source, dataType, isVerified })) }
    const link = new URL(import.meta.env.BASE_URL, window.location.origin)
    link.searchParams.set('add-meal', await encodeSharedMeal(payload))
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable')
      await navigator.clipboard.writeText(link.href)
    } catch {
      const fallbackInput = document.createElement('textarea')
      fallbackInput.value = link.href
      fallbackInput.setAttribute('readonly', '')
      fallbackInput.style.position = 'fixed'
      fallbackInput.style.opacity = '0'
      document.body.append(fallbackInput)
      fallbackInput.select()
      const copied = document.execCommand('copy')
      fallbackInput.remove()
      if (!copied) throw new Error('Clipboard access was denied')
    }
  }
  function clearMealShareHash() {
    const link = new URL(window.location.href)
    link.searchParams.delete('add-meal')
    link.hash = ''
    window.history.replaceState(null, '', `${link.pathname}${link.search}`)
  }
  function cancelSharedMeal() { clearMealShareHash(); setIncomingSharedMeal(null); setSharedMealError(''); setSharedMealLoading(false); setScreen('diary') }
  function importSharedMeal() {
    if (!incomingSharedMeal) return
    const now = Date.now()
    const importedMeal: CustomMeal = { id: crypto.randomUUID(), name: incomingSharedMeal.name, items: incomingSharedMeal.items.map((item) => ({ ...item, name: foodName(item, foodNameAliases), id: crypto.randomUUID(), unit: 'g' })), createdAt: now, updatedAt: now }
    saveCustomMeals([importedMeal, ...customMeals])
    recordImportedMealItems(importedMeal.items)
    clearMealShareHash(); setIncomingSharedMeal(null); setSharedMealError(''); setActiveCustomMealId(importedMeal.id); setSelectedCustomIngredientId(null); setScreen('custom-meal')
  }
  function addCustomMealToDay(portions: number, meal: MealName) {
    const customMeal = customMeals.find((item) => item.id === activeCustomMealId)
    if (!customMeal || portions <= 0) return
    const logMealId = crypto.randomUUID()
    const addedItems: FoodEntry[] = customMeal.items.map((item) => ({ ...item, id: crypto.randomUUID(), meal, date: localDateKey(), logMealId, logMealName: customMeal.name, quantity: item.quantity * portions, calories: item.calories * portions, protein: item.protein * portions, carbs: item.carbs * portions, fats: item.fats * portions }))
    if (addedItems.length) saveEntries([...entries, ...addedItems])
    setActiveCustomMealId(null); setSelectedCustomIngredientId(null); setScreen('diary')
  }
  function editEntry(entry: FoodEntry) { setSelectedMeal(entry.meal); setSelectedEntryId(entry.id); setSelectedFood({ id: entry.sourceId ?? entry.id, name: entry.name, sourceId: entry.sourceId, source: entry.source, dataType: entry.dataType, isVerified: entry.isVerified, defaultQuantity: entry.quantity, caloriesPerGram: entry.calories / entry.quantity, proteinPerGram: entry.protein / entry.quantity, carbsPerGram: (entry.carbs ?? 0) / entry.quantity, fatsPerGram: (entry.fats ?? 0) / entry.quantity, basisLabel: 'Logged entry' }); setScreen('edit-food') }
  function updateSettings(next: SettingsValues) { const key = next.usdaApiKey.trim(); const nextGoals = { calories: next.calories, protein: next.protein, carbs: next.carbs, fats: next.fats }; setGoals(nextGoals); setUsdaApiKey(key); setMode(next.mode); setNutrients(next.nutrients); localStorage.setItem('skinny-diary.goals', JSON.stringify(nextGoals)); localStorage.setItem('skinny-diary.mode', JSON.stringify(next.mode)); localStorage.setItem('skinny-diary.nutrients', JSON.stringify(next.nutrients)); if (key) localStorage.setItem(USDA_API_KEY_STORAGE_KEY, key); else localStorage.removeItem(USDA_API_KEY_STORAGE_KEY) }

  useEffect(() => { document.documentElement.dataset.mode = mode; return () => { delete document.documentElement.dataset.mode } }, [mode])
  useEffect(() => {
    let requestId = 0
    async function handleSharedMealLink() {
      const currentRequest = ++requestId
      const isSharedLink = new URLSearchParams(window.location.search).has('add-meal') || window.location.hash.startsWith('#add-meal')
      if (!isSharedLink) return
      setSharedMealLoading(true)
      setScreen('shared-meal')
      const decoded = await decodeSharedMealHash(window.location.hash, window.location.search)
      if (currentRequest !== requestId || !decoded.isShare) return
      setIncomingSharedMeal(decoded.meal ?? null)
      setSharedMealError(decoded.error ?? '')
      setSharedMealLoading(false)
    }
    window.addEventListener('hashchange', handleSharedMealLink)
    window.addEventListener('popstate', handleSharedMealLink)
    void handleSharedMealLink()
    return () => { window.removeEventListener('hashchange', handleSharedMealLink); window.removeEventListener('popstate', handleSharedMealLink) }
  }, [])

  const activeCustomMeal = customMeals.find((item) => item.id === activeCustomMealId)
  if (screen === 'shared-meal') return <SharedMealScreen meal={incomingSharedMeal} error={sharedMealError} loading={sharedMealLoading} nutrients={nutrients} onConfirm={importSharedMeal} onCancel={cancelSharedMeal} />
  if (screen === 'custom-meal' && activeCustomMeal) return <CustomMealScreen meal={activeCustomMeal} dailyMeal={selectedMeal} nutrients={nutrients} onBack={() => { setActiveCustomMealId(null); setScreen('add-food') }} onChangeName={updateCustomMealName} onAddIngredient={() => { setSelectedCustomIngredientId(null); setScreen('add-food') }} onEditIngredient={editCustomMealItem} onRemoveIngredient={removeCustomMealItem} onAddToDay={addCustomMealToDay} onDeleteMeal={deleteCustomMeal} onShare={copyCustomMealLink} onImportMeal={replaceCustomMealFromLink} />
  if (screen === 'add-food') return <AddFoodScreen meal={selectedMeal} history={history} foodNameAliases={foodNameAliases} customMeals={activeCustomMealId ? [] : customMeals} builderMealName={activeCustomMeal?.name} apiKey={usdaApiKey} nutrients={nutrients} onBack={() => setScreen(activeCustomMealId ? 'custom-meal' : 'diary')} onMealChange={setSelectedMeal} onCreateCustomMeal={createCustomMeal} onCreateManualFood={() => setScreen('manual-food')} onSelectCustomMeal={openCustomMeal} onQuickAddFood={quickAddFood} onQuickAddCustomMeal={quickAddCustomMeal} onSelect={(food, meal) => { setSelectedMeal(meal); setSelectedEntryId(null); setSelectedFood(withFoodNameAlias(food)); setScreen('edit-food') }} onScan={(meal) => { setSelectedMeal(meal); setScreen('scanner') }} onSearchFailed={() => setScreen('add-food')} />
  if (screen === 'manual-food') return <ManualFoodScreen onBack={() => setScreen('add-food')} onContinue={(name, values) => { const sourceId = crypto.randomUUID(); setSelectedEntryId(null); setSelectedCustomIngredientId(null); setSelectedFood({ id: sourceId, sourceId, source: 'manual', dataType: 'Custom', name, defaultQuantity: 100, caloriesPerGram: values.calories / 100, proteinPerGram: values.protein / 100, carbsPerGram: values.carbs / 100, fatsPerGram: values.fats / 100, basisLabel: 'Custom nutrition per 100 g' }); setScreen('edit-food') }} />
  if (screen === 'edit-food' && selectedFood) return <FoodEditScreen key={`${selectedFood.source ?? 'local'}:${selectedFood.sourceId ?? selectedFood.id}`} meal={selectedMeal} food={selectedFood} nutrients={nutrients} entryId={selectedEntryId ?? selectedCustomIngredientId ?? undefined} saveLabel={activeCustomMeal ? `${selectedCustomIngredientId ? 'Save' : 'Add'} to ${activeCustomMeal.name || 'meal'}` : undefined} onBack={() => setScreen(selectedEntryId ? 'diary' : activeCustomMealId ? 'custom-meal' : 'add-food')} onNameChange={(name) => autoSaveFoodName(selectedFood, name, selectedEntryId ?? undefined, selectedCustomIngredientId ?? undefined)} onSave={activeCustomMealId ? saveCustomMealItem : addEntry} />
  if (screen === 'scanner') return <BarcodeScannerScreen meal={selectedMeal} onBack={() => setScreen(activeCustomMealId ? 'add-food' : 'add-food')} onFood={(food, meal) => { setSelectedMeal(meal); setSelectedEntryId(null); setSelectedCustomIngredientId(null); setSelectedFood(withFoodNameAlias(food)); setScreen('edit-food') }} />
  if (screen === 'settings') return <div className="app-shell full-screen settings-screen"><header className="subscreen-header settings-screen-header"><button className="back-button" onClick={() => setScreen('diary')} aria-label="Back to diary">←</button><h1>Settings</h1></header><main><Settings goals={goals} usdaApiKey={usdaApiKey} mode={mode} nutrients={nutrients} onChange={updateSettings} /></main></div>

  return <div className="app-shell"><main><section className="summary-card" aria-label="Daily summary"><div className="metric-grid">{nutrients.calories && <ProgressMetric label="Calories" value={totals.calories} goal={goals.calories} color="orange" icon="calories" />}{nutrients.protein && <ProgressMetric label="Protein" value={totals.protein} goal={goals.protein} color="blue" icon="protein" />}{nutrients.carbs && <ProgressMetric label="Carbs" value={totals.carbs} goal={goals.carbs} color="carbs" icon="carbs" />}{nutrients.fats && <ProgressMetric label="Fats" value={totals.fats} goal={goals.fats} color="fats" icon="fats" />}</div></section><div className="section-heading"><div><p className="eyebrow">Your log</p><h2>Meals</h2></div><button className="text-button" onClick={() => openAddFood()}>+ Add food</button></div><div className="meal-list">{mealNames.map((meal) => <MealSection key={meal} meal={meal} entries={todayEntries.filter((entry) => entry.meal === meal)} nutrients={nutrients} onAdd={() => openAddFood(meal)} onEdit={editEntry} onRemove={removeEntry} onRemoveMeal={removeLogMeal} />)}</div><button className="settings-link" onClick={() => setScreen('settings')}>Settings</button></main></div>
}

type NutrientKind = 'calories' | 'protein' | 'carbs' | 'fats'
function NutritionIcon({ kind }: { kind: NutrientKind }) { return <img className={kind === 'calories' ? 'nutrition-icon calories-icon' : 'nutrition-icon'} src={`${import.meta.env.BASE_URL}icons/${kind}.png`} alt="" aria-hidden="true" /> }
function OverflowFadeText({ as = 'span', children }: { as?: 'span' | 'strong'; children: string }) {
  const elementRef = useRef<HTMLElement | null>(null)
  const [isOverflowing, setIsOverflowing] = useState(false)
  useEffect(() => {
    const element = elementRef.current
    if (!element) return
    const updateOverflow = () => setIsOverflowing(element.scrollWidth > element.clientWidth + 1)
    updateOverflow()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateOverflow)
      return () => window.removeEventListener('resize', updateOverflow)
    }
    const observer = new ResizeObserver(updateOverflow)
    observer.observe(element)
    return () => observer.disconnect()
  }, [children])
  const ref = (element: HTMLElement | null) => { elementRef.current = element }
  const className = `overflow-fade-text${isOverflowing ? ' is-overflowing' : ''}`
  return as === 'strong'
    ? <strong ref={ref} className={className}>{children}</strong>
    : <span ref={ref} className={className}>{children}</span>
}
function ProgressMetric({ label, value, goal, color, icon }: { label: string; value: number; goal: number; unit?: string; color: string; icon: NutrientKind }) { const progress = goal > 0 ? Math.min(value / goal, 1) : 0; const over = value > goal; const amount = over ? value - goal : goal - value; const barProgress = over && value > 0 ? Math.min(goal / value, 1) : progress; const metricColor = `${icon}-value`; const barLabel = over ? `${Math.round(value)} ${label.toLowerCase()} tracked; goal ${Math.round(goal)}; ${Math.round(value - goal)} over` : `${Math.round(value)} of ${Math.round(goal)}`; return <div className={`metric ${icon}-metric`}><div className="metric-topline"><span className="metric-label"><NutritionIcon kind={icon} /><span>{label}</span></span><span className={`remaining-value ${metricColor}${over ? ' is-over' : ''}`}><strong>{Math.round(amount)}</strong> <small>{over ? 'over' : 'remaining'}</small></span></div><div className={`progress-track${over ? ' is-over-goal' : ''}`} aria-label={barLabel}><span className={`progress-fill ${color}`} style={{ width: `${barProgress * 100}%` }} /></div><div className={`metric-values ${metricColor}${over ? ' is-over-goal' : ''}`}><span>{Math.round(value)}</span><span style={over ? { left: `${barProgress * 100}%` } : undefined}>{goal}</span></div></div> }
function SimpleMetric({ label, value, className, icon }: { label: string; value: number; className: string; icon: 'carbs' | 'fats' }) { return <div className={`metric simple-metric ${className}`}><span><NutritionIcon kind={icon} />{label}</span><strong>{Math.round(value)}</strong></div> }
function DeleteIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12l-.7 13H6.7L6 7Zm3-3h6l1 2H8l1-2Zm-5 2h16v2H4V6Z" /></svg> }
function CopyIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h11a2 2 0 0 1 2 2v13h-2V5H8V3Zm-3 4h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm0 2v11h11V9H5Z" /></svg> }
function ImportIcon() { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3h2v9.17l3.59-3.58L18 10l-6 6-6-6 1.41-1.41L11 12.17V3ZM4 17h2v3h12v-3h2v5H4v-5Z" /></svg> }
function MealSection({ meal, entries, nutrients, onAdd, onEdit, onRemove, onRemoveMeal }: { meal: MealName; entries: FoodEntry[]; nutrients: NutrientVisibility; onAdd: () => void; onEdit: (entry: FoodEntry) => void; onRemove: (id: string) => void; onRemoveMeal: (logMealId: string) => void }) {
  const [expandedMeals, setExpandedMeals] = useState<Set<string>>(() => new Set())
  const totals = entries.reduce((sum, entry) => ({ calories: sum.calories + entry.calories, protein: sum.protein + entry.protein, carbs: sum.carbs + (entry.carbs ?? 0), fats: sum.fats + (entry.fats ?? 0) }), { calories: 0, protein: 0, carbs: 0, fats: 0 })
  const rows: Array<{ kind: 'food'; entry: FoodEntry } | { kind: 'meal'; id: string; name: string; items: FoodEntry[] }> = []
  const groupedRows = new Map<string, Extract<typeof rows[number], { kind: 'meal' }>>()
  for (const entry of entries) {
    if (!entry.logMealId) { rows.push({ kind: 'food', entry }); continue }
    let group = groupedRows.get(entry.logMealId)
    if (!group) { group = { kind: 'meal', id: entry.logMealId, name: entry.logMealName || 'Custom meal', items: [] }; groupedRows.set(entry.logMealId, group); rows.push(group) }
    group.items.push(entry)
  }
  function renderFoodEntry(entry: FoodEntry, nested = false) {
    return <div className={`food-row${nested ? ' nested-food-row' : ''}`} key={entry.id} role="button" tabIndex={0} onClick={() => onEdit(entry)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onEdit(entry) } }}><div className="food-entry-details"><div className="food-title-row"><OverflowFadeText as="strong">{entry.name}</OverflowFadeText><span className="food-quantity-row">{formatQuantity(entry.quantity)}g</span><div className="food-actions"><button className="icon-action-button remove-button" aria-label={`Remove ${entry.name}`} onClick={(event) => { event.stopPropagation(); onRemove(entry.id) }}><DeleteIcon /></button></div></div><span className="food-nutrition">{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(entry.calories)}</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(entry.protein)}</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round(entry.carbs ?? 0)}</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round(entry.fats ?? 0)}</span>}</span></div></div>
  }
  return <section className="meal-card"><div className="meal-header"><div><h3>{meal}</h3><p>{entries.length ? `${entries.length} ${entries.length === 1 ? 'item' : 'items'}` : 'Nothing logged yet'}</p></div><div className="meal-total">{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(totals.calories)}</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(totals.protein)}</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round(totals.carbs)}</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round(totals.fats)}</span>}</div></div>{entries.length > 0 && <div className="entry-list">{rows.map((row) => row.kind === 'food' ? renderFoodEntry(row.entry) : <section className="log-meal-group" key={row.id}><div className="log-meal-heading"><button type="button" className="log-meal-toggle" aria-expanded={expandedMeals.has(row.id)} aria-controls={`log-meal-items-${row.id}`} onClick={() => setExpandedMeals((current) => { const next = new Set(current); if (next.has(row.id)) next.delete(row.id); else next.add(row.id); return next })}><span className="log-meal-copy"><OverflowFadeText as="strong">{row.name}</OverflowFadeText><small>{row.items.length} {row.items.length === 1 ? 'item' : 'items'} · {expandedMeals.has(row.id) ? 'Hide items' : 'Show items'}</small></span><span className="food-nutrition">{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(row.items.reduce((sum, item) => sum + item.calories, 0))}</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(row.items.reduce((sum, item) => sum + item.protein, 0))}</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round(row.items.reduce((sum, item) => sum + (item.carbs ?? 0), 0))}</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round(row.items.reduce((sum, item) => sum + (item.fats ?? 0), 0))}</span>}</span></button><button type="button" className="icon-action-button remove-button log-meal-delete" aria-label={`Delete ${row.name} from ${meal}`} onClick={() => onRemoveMeal(row.id)}><DeleteIcon /></button></div>{expandedMeals.has(row.id) && <div className="log-meal-items" id={`log-meal-items-${row.id}`}>{row.items.map((entry) => renderFoodEntry(entry, true))}</div>}</section>)}</div>}<button className="add-row" onClick={onAdd}><span>+</span> Add food to {meal.toLowerCase()}</button></section>
}

function AddFoodScreen({ meal, history, foodNameAliases, customMeals, builderMealName, apiKey, nutrients, onBack, onMealChange, onCreateCustomMeal, onSelectCustomMeal, onQuickAddFood, onQuickAddCustomMeal, onSelect, onScan, onSearchFailed, onCreateManualFood }: { meal: MealName; history: FoodHistory[]; foodNameAliases: FoodNameAliases; customMeals: CustomMeal[]; builderMealName?: string; apiKey: string; nutrients: NutrientVisibility; onBack: () => void; onMealChange: (meal: MealName) => void; onCreateCustomMeal: () => void; onSelectCustomMeal: (id: string) => void; onQuickAddFood: (food: FoodLookupOption, quantity: number, meal: MealName) => void; onQuickAddCustomMeal: (id: string, meal: MealName) => void; onSelect: (food: FoodLookupOption, meal: MealName) => void; onScan: (meal: MealName) => void; onSearchFailed: () => void; onCreateManualFood: () => void }) {
  const [selectedMeal, setSelectedMeal] = useState(meal); const [mealMenuOpen, setMealMenuOpen] = useState(false); const [query, setQuery] = useState(''); const [results, setResults] = useState<FoodLookupOption[]>([]); const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [notification, setNotification] = useState(''); const [searched, setSearched] = useState(false); const [viewAllSection, setViewAllSection] = useState<'recent' | 'meals' | null>(null); const [viewAllQuery, setViewAllQuery] = useState(''); const mealSelectorRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [viewAllSection])
  useEffect(() => { if (!mealMenuOpen) return; function closeMenu(event: PointerEvent) { if (!mealSelectorRef.current?.contains(event.target as Node)) setMealMenuOpen(false) } document.addEventListener('pointerdown', closeMenu); return () => document.removeEventListener('pointerdown', closeMenu) }, [mealMenuOpen])
  const [recentOrder] = useState(() => [...history].sort((a, b) => b.lastUsedAt - a.lastUsedAt).map(foodKey))
  const recentOrderIndex = new Map(recentOrder.map((key, index) => [key, index]))
  const orderedHistory = [...history].sort((a, b) => (recentOrderIndex.get(foodKey(a)) ?? Number.MAX_SAFE_INTEGER) - (recentOrderIndex.get(foodKey(b)) ?? Number.MAX_SAFE_INTEGER))
  const usedKeys = new Set(orderedHistory.map(foodKey)); const historyMatches = orderedHistory.map((item) => ({ ...item, name: foodName(item, foodNameAliases) })).filter((item) => !query.trim() || item.name.toLowerCase().includes(query.trim().toLowerCase())).map((item) => ({ ...item, defaultQuantity: item.lastQuantity || item.defaultQuantity, usedBefore: true })); const freshResults = results.filter((result) => !historyMatches.some((item) => foodKey(item) === foodKey(result))).map((result) => ({ ...result, name: foodName(result, foodNameAliases), usedBefore: usedKeys.has(foodKey(result)) }))
  function handleQuickAdd(food: FoodLookupOption & { usedBefore?: boolean }) { const quantity = food.usedBefore ? ((food as FoodHistory).lastQuantity || food.defaultQuantity) : food.defaultQuantity; onQuickAddFood(food, quantity, selectedMeal) }
  function handleQuickAddMeal(id: string) { onQuickAddCustomMeal(id, selectedMeal) }
  function updateQuery(value: string) { setQuery(value); setResults([]); setSearched(false); setError('') }
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!query.trim()) return; setLoading(true); setError(''); setSearched(true); try { setResults(await searchUsdaFoods(query, apiKey)) } catch (searchError) { const message = searchError instanceof Error ? searchError.message : 'Search failed. Try again.'; setResults([]); setError(''); setNotification(message); onSearchFailed(); window.setTimeout(() => setNotification(''), 4500) } finally { setLoading(false) } }
  const matchingCustomMeals = customMeals.filter((customMeal) => !query.trim() || customMeal.name.toLowerCase().includes(query.trim().toLowerCase()))
  const allRecentMatches = orderedHistory.map((item) => ({ ...item, name: foodName(item, foodNameAliases) })).filter((item) => !viewAllQuery.trim() || item.name.toLowerCase().includes(viewAllQuery.trim().toLowerCase())).map((item) => ({ ...item, defaultQuantity: item.lastQuantity || item.defaultQuantity, usedBefore: true }))
  const allMealMatches = customMeals.filter((customMeal) => !viewAllQuery.trim() || customMeal.name.toLowerCase().includes(viewAllQuery.trim().toLowerCase()))
  if (viewAllSection) return <div className="app-shell full-screen"><header className="subscreen-header"><button className="back-button" onClick={() => setViewAllSection(null)} aria-label="Back to Add Food">←</button><h1>{viewAllSection === 'recent' ? 'Recent foods' : 'My Meals'}</h1></header><main><form className="section-search" onSubmit={(event) => event.preventDefault()}><input value={viewAllQuery} onChange={(event) => setViewAllQuery(event.target.value)} placeholder={`Search ${viewAllSection === 'recent' ? 'recent foods' : 'my meals'}`} aria-label={`Search ${viewAllSection === 'recent' ? 'recent foods' : 'my meals'}`} /></form>{viewAllSection === 'recent' ? <>{allRecentMatches.length ? <FoodResults title="Recent" results={allRecentMatches} nutrients={nutrients} onSelect={(food) => onSelect({ ...food }, selectedMeal)} onQuickAdd={handleQuickAdd} /> : <p className="search-status">No recent foods match your search.</p>}</> : <CustomMealResults meals={allMealMatches} nutrients={nutrients} onSelect={onSelectCustomMeal} onQuickAdd={handleQuickAddMeal} onCreateMeal={onCreateCustomMeal} emptyMessage="No meals match your search." />}</main></div>
  return <div className="app-shell full-screen"><header className="subscreen-header"><button className="back-button" onClick={onBack} aria-label="Back">←</button></header><main>{builderMealName ? <div className="meal-picker builder-context"><span>Adding ingredients to</span><strong>{builderMealName}</strong></div> : <div className="meal-picker"><span>Add to</span><div className="meal-selector" ref={mealSelectorRef}><button className="meal-selector-button" type="button" aria-haspopup="listbox" aria-expanded={mealMenuOpen} onClick={() => setMealMenuOpen(!mealMenuOpen)}><span>{selectedMeal}</span></button>{mealMenuOpen && <div className="meal-menu" role="listbox" aria-label="Choose meal">{mealNames.map((name) => <button key={name} type="button" role="option" aria-selected={selectedMeal === name} className={selectedMeal === name ? 'meal-option selected' : 'meal-option'} onClick={() => { setSelectedMeal(name); onMealChange(name); setMealMenuOpen(false) }}>{name}</button>)}</div>}</div></div>}<form className="search-bar" onSubmit={submit}><input value={query} onChange={(event) => updateQuery(event.target.value)} placeholder="Search foods" aria-label="Search foods" /><button className="search-icon-button" type="submit" disabled={loading || !query.trim()} aria-label="Search">⌕</button></form><div className="add-food-actions" aria-label="Food actions"><button className="add-food-action" type="button" onClick={() => onScan(selectedMeal)}><span className="add-food-action-icon" aria-hidden="true">▥</span><span>Scan</span></button><button className="add-food-action" type="button" onClick={onCreateCustomMeal}><span className="add-food-action-icon" aria-hidden="true">＋</span><span>Create meal</span></button><button className="add-food-action" type="button" onClick={onCreateManualFood}><span className="add-food-action-icon" aria-hidden="true">✎</span><span>Create item</span></button></div>{notification && <div className="error-toast" role="alert">{notification}</div>}{loading && <p className="search-status">Looking for matching foods…</p>}{!loading && searched && !error && historyMatches.length === 0 && freshResults.length === 0 && matchingCustomMeals.length === 0 && <p className="search-status">No foods found for “{query}”.</p>}{historyMatches.length > 0 ? <FoodResults title="Recent" results={historyMatches.slice(0, 5)} totalCount={historyMatches.length} onViewAll={() => { setViewAllQuery(''); setViewAllSection('recent') }} nutrients={nutrients} onSelect={(food) => onSelect({ ...food }, selectedMeal)} onQuickAdd={handleQuickAdd} /> : !query.trim() && history.length === 0 && <section className="result-section"><div className="result-section-heading"><p className="eyebrow">Recent</p></div><p className="result-empty">No food recently added</p></section>}{!builderMealName && <CustomMealResults meals={matchingCustomMeals.slice(0, 5)} totalCount={matchingCustomMeals.length} onViewAll={() => { setViewAllQuery(''); setViewAllSection('meals') }} onCreateMeal={onCreateCustomMeal} emptyMessage={customMeals.length ? 'No meals match your search.' : 'No meals created'} nutrients={nutrients} onSelect={onSelectCustomMeal} onQuickAdd={handleQuickAddMeal} />}{freshResults.length > 0 && <FoodResults title={historyMatches.length ? 'More results' : 'Results'} results={freshResults} nutrients={nutrients} onSelect={(food) => onSelect(food, selectedMeal)} onQuickAdd={handleQuickAdd} />}</main></div>
}

function ManualFoodScreen({ onBack, onContinue }: { onBack: () => void; onContinue: (name: string, values: { calories: number; protein: number; carbs: number; fats: number }) => void }) {
  const [name, setName] = useState('')
  const [values, setValues] = useState({ calories: '', protein: '', carbs: '', fats: '' })
  const parsed = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Number(value)])) as Record<keyof typeof values, number>
  const validMacros = Object.values(values).every((value) => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0)
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!name.trim() || !validMacros) return; onContinue(name.trim(), parsed) }
  return <div className="app-shell full-screen"><header className="subscreen-header"><button className="back-button" type="button" onClick={onBack} aria-label="Back to Add Food">←</button></header><main><form className="edit-food-card manual-food-card" onSubmit={submit}><p className="eyebrow">Create food</p><label className="food-name-field manual-food-name"><span>Food name</span><input autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} required /></label><p className="manual-food-section-label">Nutrition per 100 g</p><div className="manual-food-macro-grid">{([['calories', 'Calories', 'cal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbohydrates', 'g'], ['fats', 'Fats', 'g']] as const).map(([key, label, unit]) => <label className="manual-food-macro" key={key}><span className="manual-food-macro-title"><NutritionIcon kind={key} />{label}</span><div><input type="number" min="0" step="any" inputMode="decimal" value={values[key]} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} required aria-label={`${label} per 100 grams`} /><small>{unit}</small></div></label>)}</div><button className="save-button" type="submit" disabled={!name.trim() || !validMacros}>Continue</button></form></main></div>
}

function QuickAddButton({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) { const [added, setAdded] = useState(false); const timeoutRef = useRef<number | undefined>(undefined); useEffect(() => () => window.clearTimeout(timeoutRef.current), []); function activate() { if (disabled) return; onClick(); setAdded(true); window.clearTimeout(timeoutRef.current); timeoutRef.current = window.setTimeout(() => setAdded(false), 1100) } return <button className={`quick-add-button${added ? ' is-added' : ''}`} type="button" disabled={disabled} aria-label={disabled ? `${label} unavailable; meal has no ingredients` : added ? `${label} added` : label} onClick={activate}><span className="quick-add-symbol quick-add-plus" aria-hidden="true">＋</span><span className="quick-add-symbol quick-add-check" aria-hidden="true">✓</span></button> }
function CustomMealResults({ meals, nutrients, onSelect, onQuickAdd, totalCount, onViewAll, onCreateMeal, emptyMessage }: { meals: CustomMeal[]; nutrients: NutrientVisibility; onSelect: (id: string) => void; onQuickAdd: (id: string) => void; totalCount?: number; onViewAll?: () => void; onCreateMeal?: () => void; emptyMessage?: string }) {
  return <section className="result-section"><div className="result-section-heading"><p className="eyebrow">My Meals</p><div className="result-heading-actions"><span>{totalCount ?? meals.length}</span>{onViewAll && <button className="view-all-button" type="button" onClick={onViewAll}>View all</button>}{onCreateMeal && <button className="create-meal-button" type="button" onClick={onCreateMeal}>＋ Create meal</button>}</div></div>{meals.length ? <div className="result-list">{meals.map((meal) => {
    const totals = meal.items.reduce((sum, item) => ({ calories: sum.calories + item.calories, protein: sum.protein + item.protein, carbs: sum.carbs + item.carbs, fats: sum.fats + item.fats }), { calories: 0, protein: 0, carbs: 0, fats: 0 })
    return <div className="result-row custom-meal-result" key={meal.id}><button className="result-main" type="button" onClick={() => onSelect(meal.id)}><span className="result-copy"><OverflowFadeText as="strong">{meal.name}</OverflowFadeText><span className="result-nutrition"><span>{meal.items.length} {meal.items.length === 1 ? 'ingredient' : 'ingredients'}</span>{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(totals.calories)}</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(totals.protein)}</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round(totals.carbs)}</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round(totals.fats)}</span>}</span></span><span className="result-chevron">›</span></button><QuickAddButton label={`Quick add ${meal.name}`} disabled={!meal.items.length} onClick={() => onQuickAdd(meal.id)} /></div>
  })}</div> : <p className="result-empty">{emptyMessage ?? 'No meals available.'}</p>}</section>
}
function FoodResults({ title, results, nutrients, onSelect, onQuickAdd, totalCount, onViewAll }: { title: string; results: Array<FoodLookupOption & { usedBefore?: boolean }>; nutrients: NutrientVisibility; onSelect: (food: FoodLookupOption) => void; onQuickAdd: (food: FoodLookupOption & { usedBefore?: boolean }) => void; totalCount?: number; onViewAll?: () => void }) {
  return <section className="result-section"><div className="result-section-heading"><p className="eyebrow">{title}</p><div className="result-heading-actions"><span>{totalCount ?? results.length}</span>{onViewAll && <button className="view-all-button" type="button" onClick={onViewAll}>View all</button>}</div></div><div className="result-list">{results.map((result) => <div className="result-row" key={foodKey(result)}><button className="result-main" type="button" onClick={() => onSelect(result)}><span className="result-copy"><span className="result-title-row"><strong className="food-name-line"><OverflowFadeText>{result.name}</OverflowFadeText>{result.isVerified && <span className="verified-badge" title="Source: USDA FoodData Central" aria-label="USDA FoodData Central source">✓</span>}</strong><span className="result-quantity">{formatQuantity(result.defaultQuantity)}g</span></span><span className="result-nutrition">{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(result.caloriesPerGram * result.defaultQuantity)}</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(result.proteinPerGram * result.defaultQuantity)}</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round((result.carbsPerGram ?? 0) * result.defaultQuantity)}</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round((result.fatsPerGram ?? 0) * result.defaultQuantity)}</span>}</span></span>{result.usedBefore && <em>USED BEFORE</em>}<span className="result-chevron">›</span></button><QuickAddButton label={`Quick add ${result.name}`} onClick={() => onQuickAdd(result)} /></div>)}</div></section>
}
function FoodEditScreen({ meal, food, nutrients, entryId, saveLabel, onBack, onNameChange, onSave }: { meal: MealName; food: FoodLookupOption; nutrients: NutrientVisibility; entryId?: string; saveLabel?: string; onBack: () => void; onNameChange: (name: string) => void; onSave: (entry: FoodEntry) => void }) {
  const [quantityText, setQuantityText] = useState(String(food.defaultQuantity))
  const [nameText, setNameText] = useState(food.name)
  const [calorieChoice, setCalorieChoice] = useState(food.calorieOptions?.[0]?.caloriesPerGram ?? food.caloriesPerGram)
  const quantity = Number(quantityText) || 0
  const calories = calorieChoice * Math.max(0, quantity)
  const protein = food.proteinPerGram * Math.max(0, quantity)
  const carbs = (food.carbsPerGram ?? 0) * Math.max(0, quantity)
  const fats = (food.fatsPerGram ?? 0) * Math.max(0, quantity)
  return <div className="app-shell full-screen"><header className="subscreen-header"><button className="back-button" onClick={onBack} aria-label="Back">←</button></header><main><section className="edit-food-card"><p className="eyebrow">Selected food</p><div className="food-name-edit-row"><label className="food-name-field"><span>Name</span><input value={nameText} onChange={(event) => setNameText(event.target.value)} onBlur={() => onNameChange(nameText)} aria-label="Food name" /></label>{food.isVerified && <span className="verified-badge" title="Source: USDA FoodData Central" aria-label="USDA FoodData Central source">✓</span>}</div>{food.brand && <p className="muted compact">{food.brand}</p>}{food.calorieOptions && <div className="calorie-choice" role="group" aria-label="Choose calorie value"><p>Which calorie value looks right?</p>{food.calorieOptions.map((option) => <button key={option.label} type="button" className={calorieChoice === option.caloriesPerGram ? 'calorie-choice-option selected' : 'calorie-choice-option'} onClick={() => setCalorieChoice(option.caloriesPerGram)}>{option.label}</button>)}</div>}<label className="quantity-field"><span>Quantity</span><div><input type="number" min="0" step="any" value={quantityText} onChange={(event) => setQuantityText(event.target.value)} /><strong>g</strong></div></label><div className="live-nutrition">{nutrients.calories && <div className="calories-card"><span className="calories-value"><NutritionIcon kind="calories" />Calories</span><strong className="calories-value">{Math.round(calories)} cal</strong></div>}{nutrients.protein && <div className="protein-card"><span className="protein-value"><NutritionIcon kind="protein" />Protein</span><strong className="protein-value">{protein.toFixed(1)} g</strong></div>}{nutrients.carbs && <div className="carbs-card"><span className="carbs-value"><NutritionIcon kind="carbs" />Carbs</span><strong className="carbs-value">{carbs.toFixed(1)} g</strong></div>}{nutrients.fats && <div className="fats-card"><span className="fats-value"><NutritionIcon kind="fats" />Fats</span><strong className="fats-value">{fats.toFixed(1)} g</strong></div>}</div><button className="save-button" disabled={quantity <= 0 || !Number.isFinite(quantity) || !nameText.trim()} onClick={() => onSave({ id: entryId ?? crypto.randomUUID(), name: nameText.trim(), meal, date: localDateKey(), quantity, unit: 'g', calories, protein, carbs, fats, sourceId: food.sourceId, source: food.source, dataType: food.dataType, isVerified: food.isVerified })}>{saveLabel ?? (entryId ? 'Save changes' : `Add to ${meal}`)}</button></section></main></div>
}

function ShareMealButton({ meal, onShare }: { meal: CustomMeal; onShare: (meal: CustomMeal) => Promise<void> }) {
  const [status, setStatus] = useState('')
  const [copying, setCopying] = useState(false)
  async function copyLink() {
    setCopying(true)
    setStatus('')
    try {
      await onShare(meal)
      setStatus('Meal link copied.')
    } catch {
      setStatus('Could not copy the link. Check clipboard access and try again.')
    } finally {
      setCopying(false)
    }
  }
  return <div className="share-meal-control"><button className="share-meal-button meal-action-button" type="button" onClick={copyLink} disabled={copying} aria-label={copying ? 'Copying meal link' : 'Copy meal link'} title={copying ? 'Copying meal link' : 'Copy meal link'}><CopyIcon /></button>{status && <p className="share-meal-status" role="status">{status}</p>}</div>
}

function SharedMealScreen({ meal, error, loading, nutrients, onConfirm, onCancel }: { meal: SharedMealPayload | null; error: string; loading: boolean; nutrients: NutrientVisibility; onConfirm: () => void; onCancel: () => void }) {
  const totals = meal?.items.reduce((sum, item) => ({ calories: sum.calories + item.calories, protein: sum.protein + item.protein, carbs: sum.carbs + item.carbs, fats: sum.fats + item.fats }), { calories: 0, protein: 0, carbs: 0, fats: 0 })
  return <div className="app-shell full-screen"><header className="subscreen-header"><button className="back-button" type="button" onClick={onCancel} aria-label="Back to diary">←</button></header><main><section className="edit-food-card shared-meal-card"><p className="eyebrow">Shared meal</p>{meal && totals ? <><h2>{meal.name}</h2><p className="muted compact">{meal.items.length} {meal.items.length === 1 ? 'ingredient' : 'ingredients'}</p><div className="shared-meal-ingredients">{meal.items.map((item, index) => <div className="shared-meal-ingredient" key={`${item.name}-${index}`}><span>{item.name}</span><small>{formatQuantity(item.quantity)}g</small></div>)}</div><div className="food-nutrition shared-meal-nutrition">{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(totals.calories)} cal</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(totals.protein)} g</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round(totals.carbs)} g</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round(totals.fats)} g</span>}</div><p className="shared-meal-prompt">Add a copy to My Meals? You can edit or delete it anytime.</p><button className="save-button" type="button" onClick={onConfirm}>Add to My Meals</button></> : loading ? <><h2>Opening shared meal</h2><p className="muted compact" role="status">Reading meal details…</p></> : <><h2>Unable to open meal</h2><p className="shared-meal-error" role="alert">{error || 'This meal link is invalid or incomplete.'}</p></>}<button className="shared-meal-cancel" type="button" onClick={onCancel}>Cancel</button></section></main></div>
}

function CustomMealScreen({ meal, dailyMeal, nutrients, onBack, onChangeName, onAddIngredient, onEditIngredient, onRemoveIngredient, onAddToDay, onDeleteMeal, onShare, onImportMeal }: { meal: CustomMeal; dailyMeal: MealName; nutrients: NutrientVisibility; onBack: () => void; onChangeName: (name: string) => void; onAddIngredient: () => void; onEditIngredient: (item: CustomMealItem) => void; onRemoveIngredient: (id: string) => void; onAddToDay: (portions: number, meal: MealName) => void; onDeleteMeal: () => void; onShare: (meal: CustomMeal) => Promise<void>; onImportMeal: (payload: SharedMealPayload) => void }) {
  const [portionText, setPortionText] = useState('1')
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [importLink, setImportLink] = useState('')
  const [importError, setImportError] = useState('')
  const [readingClipboard, setReadingClipboard] = useState(false)
  const [manualPasteOpen, setManualPasteOpen] = useState(false)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!deleteDialogOpen) return; cancelDeleteRef.current?.focus(); function closeOnEscape(event: KeyboardEvent) { if (event.key === 'Escape') setDeleteDialogOpen(false) } document.addEventListener('keydown', closeOnEscape); return () => document.removeEventListener('keydown', closeOnEscape) }, [deleteDialogOpen])
  useEffect(() => { if (!importDialogOpen) return; function closeOnEscape(event: KeyboardEvent) { if (event.key === 'Escape') setImportDialogOpen(false) } document.addEventListener('keydown', closeOnEscape); return () => document.removeEventListener('keydown', closeOnEscape) }, [importDialogOpen])
  const portions = Number(portionText)
  const portionMultiplier = Number.isFinite(portions) && portions > 0 ? portions : 0
  const mealNutrition = meal.items.reduce((sum, item) => ({ calories: sum.calories + item.calories, protein: sum.protein + item.protein, carbs: sum.carbs + item.carbs, fats: sum.fats + item.fats }), { calories: 0, protein: 0, carbs: 0, fats: 0 })
  async function importSharedMeal(link: string) {
    const decoded = await decodeSharedMealLink(link)
    if (!decoded.isShare || !decoded.meal) { setImportError(decoded.isShare ? decoded.error ?? 'This meal link is invalid.' : 'This link does not contain a shared meal.'); return }
    onImportMeal(decoded.meal)
    setImportDialogOpen(false)
    setImportLink('')
    setImportError('')
  }
  async function importFromClipboard() {
    if (!navigator.clipboard?.readText) {
      setManualPasteOpen(true)
      setImportError('Clipboard reading is not available here. Paste the meal link below instead.')
      return
    }
    setReadingClipboard(true)
    setImportError('')
    try {
      const link = await navigator.clipboard.readText()
      if (!link.trim()) {
        setManualPasteOpen(true)
        setImportError('The clipboard is empty. Paste the meal link below instead.')
        return
      }
      await importSharedMeal(link)
    } catch {
      setManualPasteOpen(true)
      setImportError('Clipboard access was denied or unavailable. Paste the meal link below instead.')
    } finally {
      setReadingClipboard(false)
    }
  }
  async function submitImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await importSharedMeal(importLink)
  }
  return <div className="app-shell full-screen"><header className="subscreen-header"><button className="back-button" onClick={onBack} aria-label="Back to meals">←</button><h1>Custom meal</h1></header><main><section className="custom-meal-card"><label className="custom-meal-name"><span>Meal name</span><input value={meal.name} onChange={(event) => onChangeName(event.target.value)} aria-label="Meal name" /></label>{meal.items.length > 0 && <div className="custom-meal-preview" aria-label={`Nutrition for ${portionMultiplier} portions`}><span className="custom-meal-preview-label">Meal total</span><div className="food-nutrition">{nutrients.calories && <span className="calories-value" aria-label={`${Math.round(mealNutrition.calories * portionMultiplier)} calories`}><NutritionIcon kind="calories" />{Math.round(mealNutrition.calories * portionMultiplier)}</span>}{nutrients.protein && <span className="protein-value" aria-label={`${Math.round(mealNutrition.protein * portionMultiplier)} grams protein`}><NutritionIcon kind="protein" />{Math.round(mealNutrition.protein * portionMultiplier)}</span>}{nutrients.carbs && <span className="carbs-value" aria-label={`${Math.round(mealNutrition.carbs * portionMultiplier)} grams carbs`}><NutritionIcon kind="carbs" />{Math.round(mealNutrition.carbs * portionMultiplier)}</span>}{nutrients.fats && <span className="fats-value" aria-label={`${Math.round(mealNutrition.fats * portionMultiplier)} grams fats`}><NutritionIcon kind="fats" />{Math.round(mealNutrition.fats * portionMultiplier)}</span>}</div></div>}{meal.items.length > 0 && <div className="custom-meal-add-controls"><label className="quantity-field portion-field"><span>Portions</span><input type="number" min="0.01" step="any" value={portionText} onChange={(event) => setPortionText(event.target.value)} aria-label="Portions" /></label><button className="save-button custom-meal-add-button" disabled={!Number.isFinite(portions) || portions <= 0} onClick={() => onAddToDay(portions, dailyMeal)}>Add to {dailyMeal}</button></div>}<div className="custom-meal-ingredients-heading"><h2>Ingredients</h2></div>{meal.items.length === 0 ? <div className="custom-meal-empty"><p>No ingredients yet</p></div> : <div className="custom-meal-item-list">{meal.items.map((item) => <div className="custom-meal-item" key={item.id} role="button" tabIndex={0} onClick={() => onEditIngredient(item)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onEditIngredient(item) } }}><div className="custom-meal-item-title"><OverflowFadeText as="strong">{item.name}</OverflowFadeText><span>{formatQuantity(item.quantity)}g</span><button className="icon-action-button remove-button" aria-label={`Remove ${item.name}`} onClick={(event) => { event.stopPropagation(); onRemoveIngredient(item.id) }}><DeleteIcon /></button></div><div className="food-nutrition">{nutrients.calories && <span className="calories-value"><NutritionIcon kind="calories" />{Math.round(item.calories)}</span>}{nutrients.protein && <span className="protein-value"><NutritionIcon kind="protein" />{Math.round(item.protein)}</span>}{nutrients.carbs && <span className="carbs-value"><NutritionIcon kind="carbs" />{Math.round(item.carbs)}</span>}{nutrients.fats && <span className="fats-value"><NutritionIcon kind="fats" />{Math.round(item.fats)}</span>}</div></div>)}</div>}<button className="add-row custom-meal-add-food-row" onClick={onAddIngredient}><span>+</span> Add food to {meal.name.toLowerCase()}</button><div className="custom-meal-sharing-actions"><ShareMealButton meal={meal} onShare={onShare} /><button className="meal-action-button meal-action-import" type="button" onClick={() => { setImportLink(''); setImportError(''); setManualPasteOpen(false); setImportDialogOpen(true) }} aria-label="Import meal" title="Import meal"><ImportIcon /></button><button className="meal-action-button meal-action-delete" type="button" onClick={() => setDeleteDialogOpen(true)} aria-label="Delete meal" title="Delete meal"><DeleteIcon /></button></div></section></main>{importDialogOpen && <div className="confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setImportDialogOpen(false) }}><section className="confirm-dialog import-meal-dialog" role="dialog" aria-modal="true" aria-labelledby="import-meal-title"><h2 id="import-meal-title">Import meal</h2><form onSubmit={submitImport}><button className="save-button import-clipboard-button" type="button" onClick={importFromClipboard} disabled={readingClipboard}>{readingClipboard ? 'Reading clipboard…' : 'Import from clipboard'}</button>{importError && <p className="import-meal-error" role="alert">{importError}</p>}{manualPasteOpen && <><label className="import-meal-link-field"><span>Meal link</span><textarea rows={3} value={importLink} onChange={(event) => { setImportLink(event.target.value); setImportError('') }} placeholder="Paste meal link here" /></label><div className="confirm-dialog-actions"><button className="confirm-cancel-button" type="button" onClick={() => setImportDialogOpen(false)}>Cancel</button><button className="import-confirm-button" type="submit" disabled={!importLink.trim()}>Import</button></div></>}{!manualPasteOpen && <div className="confirm-dialog-actions"><button className="confirm-cancel-button" type="button" onClick={() => setImportDialogOpen(false)}>Cancel</button><button className="import-manual-button" type="button" onClick={() => { setManualPasteOpen(true); setImportError('') }}>Paste manually</button></div>}</form></section></div>}{deleteDialogOpen && <div className="confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeleteDialogOpen(false) }}><section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-meal-title" aria-describedby="delete-meal-description"><h2 id="delete-meal-title">Delete {meal.name}?</h2><p id="delete-meal-description">This will permanently remove this custom meal and its ingredients.</p><div className="confirm-dialog-actions"><button ref={cancelDeleteRef} className="confirm-cancel-button" type="button" onClick={() => setDeleteDialogOpen(false)}>Cancel</button><button className="confirm-delete-button" type="button" onClick={onDeleteMeal}>Delete meal</button></div></section></div>}</div>
}
function BarcodeScannerScreen({ meal, onBack, onFood }: { meal: MealName; onBack: () => void; onFood: (food: FoodLookupOption, meal: MealName) => void }) { const videoRef = useRef<HTMLVideoElement>(null); const [status, setStatus] = useState('Place the barcode inside the frame.'); const [error, setError] = useState(''); const [lookingUp, setLookingUp] = useState(false); const [scanStage, setScanStage] = useState<0 | 1 | 2>(0)
  useEffect(() => { let controls: { stop: () => void } | undefined; let stream: MediaStream | undefined; let cancelled = false; let candidateCode = ''; let candidateCount = 0; let submitted = false; const confirmationsRequired = 2; function stopCamera() { controls?.stop(); stream?.getTracks().forEach((track) => track.stop()); const attachedStream = videoRef.current?.srcObject as MediaStream | null; if (attachedStream === stream && videoRef.current) videoRef.current.srcObject = null } async function optimizeCamera(currentStream: MediaStream) { const videoTrack = currentStream.getVideoTracks()[0]; if (!videoTrack || typeof videoTrack.getCapabilities !== 'function' || typeof videoTrack.applyConstraints !== 'function') return; const capabilities = videoTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[]; exposureMode?: string[]; whiteBalanceMode?: string[] }; const advanced: MediaTrackConstraintSet[] = []; if (capabilities.focusMode?.includes('continuous')) advanced.push({ focusMode: 'continuous' } as MediaTrackConstraintSet); if (capabilities.exposureMode?.includes('continuous')) advanced.push({ exposureMode: 'continuous' } as MediaTrackConstraintSet); if (capabilities.whiteBalanceMode?.includes('continuous')) advanced.push({ whiteBalanceMode: 'continuous' } as MediaTrackConstraintSet); if (capabilities.torch) advanced.push({ torch: true } as MediaTrackConstraintSet); if (!advanced.length) return; try { await videoTrack.applyConstraints({ advanced }) } catch { /* Camera enhancement support varies by browser and device. */ } } const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.TRY_HARDER, true], [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.CODABAR, BarcodeFormat.RSS_14, BarcodeFormat.RSS_EXPANDED]]]); const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 33 }); (async () => { try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } } }); if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return } await optimizeCamera(stream); if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return } const nextControls = await reader.decodeFromStream(stream, videoRef.current!, async (result) => { if (cancelled || !result || submitted) return; const decodedCode = result.getText().replace(/\D/g, '') || result.getText().trim(); if (!decodedCode) return; if (decodedCode === candidateCode) candidateCount += 1; else { candidateCode = decodedCode; candidateCount = 1; setScanStage(1) } if (candidateCount < confirmationsRequired) return; submitted = true; setScanStage(2); stopCamera(); setStatus(`Found barcode ${decodedCode}. Looking up product…`); await lookup(decodedCode) }); if (cancelled) nextControls.stop(); else controls = nextControls } catch { if (!cancelled) setError('Camera access is unavailable.') } })(); return () => { cancelled = true; stopCamera() } }, [])
  async function lookup(code: string) { setLookingUp(true); setError(''); try { onFood(await lookupOpenFoodFacts(code), meal) } catch (lookupError) { setError(lookupError instanceof Error ? lookupError.message : 'Product lookup failed.') } finally { setLookingUp(false) } }
  return <div className="scanner-screen"><video ref={videoRef} className="scanner-video" muted playsInline /><div className="scanner-overlay"><button className="scanner-back-button" onClick={onBack} aria-label="Back">←</button><h1 className="scanner-title">Scan a barcode</h1><div className={`scanner-guide stage-${scanStage}`} aria-hidden="true"><span className="guide-corner top-left" /><span className="guide-corner top-right" /><span className="guide-corner bottom-left" /><span className="guide-corner bottom-right" /></div><div className="scanner-message" aria-live="polite">{lookingUp ? 'Opening product details…' : status}</div>{error && <p className="scanner-error" role="alert">{error}</p>}</div></div> }
const nutrientDefinitions = [
  { key: 'calories', label: 'Calories', unit: 'cal', icon: 'calories' },
  { key: 'protein', label: 'Protein', unit: 'g', icon: 'protein' },
  { key: 'carbs', label: 'Carbs', unit: 'g', icon: 'carbs' },
  { key: 'fats', label: 'Fats', unit: 'g', icon: 'fats' },
] as const

function ModeIcon({ mode }: { mode: AppMode }) { return <span className="mode-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">{mode === 'girl' ? <><circle cx="12" cy="8.5" r="4.5" /><path d="M12 13v8m-3-3h6" /></> : <><circle cx="9" cy="15" r="4.5" /><path d="m12.2 11.8 8-8M15 3h6v6" /></>}</svg></span> }

function Settings({ goals, usdaApiKey, mode, nutrients, onChange }: { goals: Goals; usdaApiKey: string; mode: AppMode; nutrients: NutrientVisibility; onChange: (settings: SettingsValues) => void }) {
  const [draft, setDraft] = useState<SettingsValues>({ ...goals, usdaApiKey, mode, nutrients })
  const [goalText, setGoalText] = useState<Record<keyof Goals, string>>({ calories: String(goals.calories), protein: String(goals.protein), carbs: String(goals.carbs), fats: String(goals.fats) })
  const [keyTest, setKeyTest] = useState<'idle' | 'testing' | 'success' | 'error'>('idle')
  const [keyTestMessage, setKeyTestMessage] = useState('')
  async function testKey() { const key = draft.usdaApiKey.trim(); if (!key) { setKeyTest('error'); setKeyTestMessage('Paste a USDA API key first.'); return } setKeyTest('testing'); setKeyTestMessage(''); try { await testUsdaApiKey(key); setKeyTest('success'); setKeyTestMessage('USDA accepted the key.') } catch (error) { setKeyTest('error'); setKeyTestMessage(error instanceof Error ? error.message : 'The key test failed.') } }
  function updateDraft(next: SettingsValues) {
    const safeNext = { ...next,
      calories: Number.isFinite(next.calories) && next.calories > 0 ? next.calories : draft.calories,
      protein: Number.isFinite(next.protein) && next.protein > 0 ? next.protein : draft.protein,
      carbs: Number.isFinite(next.carbs) && next.carbs > 0 ? next.carbs : draft.carbs,
      fats: Number.isFinite(next.fats) && next.fats > 0 ? next.fats : draft.fats,
      usdaApiKey: next.usdaApiKey.trim()
    }
    setDraft(safeNext); onChange(safeNext)
  }
  return <div className="settings-sections">
    <section className="settings-card settings-section">
      <h2 className="settings-section-heading">Nutrition Goals</h2>
      <div className="goal-macro-list">{nutrientDefinitions.map(({ key, label, unit, icon }) => <div className={`goal-macro-row ${draft.nutrients[key] ? 'enabled' : ''}`} key={key}>
        <div className="goal-macro-header"><span className={`goal-macro-label ${key}-value`}><NutritionIcon kind={icon} /><span>{label}</span></span><label className="goal-toggle"><span className="sr-only">Show {label}</span><input type="checkbox" checked={draft.nutrients[key]} onChange={(event) => updateDraft({ ...draft, nutrients: { ...draft.nutrients, [key]: event.target.checked } })} /><span aria-hidden="true" /></label></div>
        {draft.nutrients[key] && <label className="goal-input"><span className="sr-only">Daily {label} goal</span><input type="number" min="1" value={goalText[key]} onChange={(event) => setGoalText({ ...goalText, [key]: event.target.value })} onBlur={() => { const value = Number(goalText[key]); if (Number.isFinite(value) && value > 0) updateDraft({ ...draft, [key]: value }); else setGoalText({ ...goalText, [key]: String(draft[key]) }) }} /><strong>{unit}</strong></label>}
      </div>)}</div>
    </section>
    <section className="settings-card settings-section">
      <h2 className="settings-section-heading">Personalisation</h2>
      <fieldset className="settings-choice-group settings-mode-group"><legend>Colour mode</legend><div className="mode-options"><label className={draft.mode === 'girl' ? 'mode-option selected' : 'mode-option'}><input type="radio" name="mode" checked={draft.mode === 'girl'} onChange={() => updateDraft({ ...draft, mode: 'girl' })} /><ModeIcon mode="girl" /><span>Female</span></label><label className={draft.mode === 'boy' ? 'mode-option selected' : 'mode-option'}><input type="radio" name="mode" checked={draft.mode === 'boy'} onChange={() => updateDraft({ ...draft, mode: 'boy' })} /><ModeIcon mode="boy" /><span>Male</span></label></div></fieldset>
    </section>
    <section className="settings-card settings-section">
      <h2 className="settings-section-heading">Secrets &amp; Keys</h2>
      <label className="settings-field"><span>USDA API key</span><input type="password" autoComplete="off" value={draft.usdaApiKey} onChange={(event) => { setKeyTest('idle'); updateDraft({ ...draft, usdaApiKey: event.target.value }) }} placeholder="Paste your data.gov key" /></label><div className="settings-actions"><button className="test-key-button" onClick={testKey} disabled={keyTest === 'testing'}>{keyTest === 'testing' ? 'Testing…' : 'Test USDA key'}</button></div>{keyTestMessage && <p className={`key-test-message ${keyTest}`}>{keyTestMessage}</p>}
    </section>
  </div>
}

export default App
