import type { StockCountResponse, StockCountRowResponse } from '@/api/types'
import { formatAmount } from '@/invoicing/format'
import type { FieldValue, RowEdits } from './RowSaver'

export type RowState = 'unmarked' | 'in' | 'gone'
export type Parsed = { value: FieldValue } | { error: string }

export interface Filters {
  text: string
  state: 'all' | RowState
  supplier: string
  incomplete: boolean
}

export const NO_FILTERS: Filters = { text: '', state: 'all', supplier: '', incomplete: false }

export const stateOf = (row: StockCountRowResponse): RowState => (row.quantity === null ? 'unmarked' : row.quantity > 0 ? 'in' : 'gone')

const MAX_NUMBER = 1_000_000_000
const QUANTITY_ERROR = 'Wpisz liczbę od 0'
const PRICE_ERROR = 'Wpisz kwotę, do 2 miejsc po przecinku'

function parseNumber(text: string, decimals: number, error: string, precisionError = error): Parsed {
  const plain = text.replace(/\s/g, '').replace(',', '.')
  if (plain === '') return { value: null }
  if (!/^\d+(\.\d+)?$/.test(plain)) return { error }
  if ((plain.split('.')[1]?.length ?? 0) > decimals) return { error: precisionError }
  return Number(plain) < MAX_NUMBER ? { value: Number(plain) } : { error: 'Za duża liczba' }
}

export const parseQuantity = (text: string): Parsed => parseNumber(text, 3, QUANTITY_ERROR, 'Do 3 miejsc po przecinku')

export function parsePrice(text: string): Parsed {
  const parsed = parseNumber(text, 2, PRICE_ERROR)
  return 'value' in parsed && parsed.value === 0 ? { value: null } : parsed
}

export function parseMarketPrice(text: string, price: number | null): Parsed {
  const parsed = parseNumber(text, 2, PRICE_ERROR)
  if ('error' in parsed || parsed.value === null) return parsed
  if (price === null) return { error: 'Najpierw wpisz cenę zakupu' }
  if (parsed.value === 0) return { error: 'Wpisz kwotę większą od 0' }
  return Number(parsed.value) < price ? parsed : { error: 'Cena rynkowa musi być niższa od ceny zakupu' }
}

export const parseText = (error: string) => (text: string): Parsed => (text.trim() ? { value: text.trim() } : { error })

export const quantityText = (value: FieldValue): string => (value === null ? '' : String(value).replace('.', ','))
export const priceText = (value: FieldValue): string => (value === null ? '' : Number(value).toFixed(2).replace('.', ','))
export const plainText = (value: FieldValue): string => String(value ?? '')

export function boughtQuantity(row: StockCountRowResponse): number | null {
  const bought = row.boughtQuantity === null ? 0 : Math.round(row.boughtQuantity * 1000) / 1000
  return bought > 0 && bought < MAX_NUMBER ? bought : null
}

export function withEdits(row: StockCountRowResponse, edits: RowEdits | undefined): StockCountRowResponse {
  if (!edits || !Object.keys(edits.patch).length) return row
  const revalued = ['quantity', 'price', 'marketPrice', 'unit'].some((field) => field in edits.patch)
  const newUnit = 'unit' in edits.patch && !lacksUnit(row)
  return { ...row, ...(newUnit ? { price: null, marketPrice: null, boughtQuantity: null, newerPrice: null } : {}), ...edits.patch, value: revalued ? null : row.value }
}

const collator = new Intl.Collator('pl')
const byText = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
const plain = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function sortRows(rows: StockCountRowResponse[]): StockCountRowResponse[] {
  return [...rows].sort((a, b) => {
    if (a.groupKey === null || b.groupKey === null) {
      if (a.groupKey !== b.groupKey) return a.groupKey === null ? 1 : -1
      return plain(a.createdAt, b.createdAt) || plain(a.id, b.id)
    }
    return byText(a.groupKey, b.groupKey) || plain(b.lastPurchaseOn ?? '', a.lastPurchaseOn ?? '') || plain(a.id, b.id)
  })
}

export function countedByGroup(rows: StockCountRowResponse[]): Map<string, { rows: number; quantity: number }> {
  const groups = new Map<string, { rows: number; quantity: number }>()
  for (const row of rows) {
    if (row.groupKey === null) continue
    const group = groups.get(row.groupKey) ?? { rows: 0, quantity: 0 }
    groups.set(row.groupKey, { rows: group.rows + 1, quantity: Math.round((group.quantity + (row.quantity ?? 0)) * 1000) / 1000 })
  }
  return groups
}

export const lacksUnit = (row: StockCountRowResponse): boolean => !row.unit?.trim()
export const lacksPrice = (row: StockCountRowResponse): boolean => row.price === null && row.thirdPartyOwner === null

const folded = (text: string): string => text.toLocaleLowerCase('pl')

export function matchingIds(rows: StockCountRowResponse[], filters: Filters): Set<string> | null {
  const { text, state, supplier, incomplete } = filters
  const term = folded(text.trim())
  if (!term && state === 'all' && !supplier && !incomplete) return null
  return new Set(
    rows
      .filter(
        (row) =>
          (!term || folded(`${row.name}\n${row.supplierName ?? ''}`).includes(term)) &&
          (state === 'all' || stateOf(row) === state) &&
          (!supplier || row.supplierName === supplier) &&
          (!incomplete || (stateOf(row) !== 'gone' && (lacksUnit(row) || lacksPrice(row)))),
      )
      .map((row) => row.id),
  )
}

export const totalOf = (rows: StockCountRowResponse[]): number => rows.reduce((sum, row) => sum + Math.round((row.value ?? 0) * 100), 0) / 100

export interface Gaps {
  units: number
  prices: number
  company: boolean
}

export function gapsOf(count: StockCountResponse): Gaps | null {
  const items = count.rows.filter((row) => stateOf(row) === 'in')
  const gaps = { units: items.filter(lacksUnit).length, prices: items.filter(lacksPrice).length, company: !count.companyName.trim() }
  return gaps.units || gaps.prices || gaps.company ? gaps : null
}

export const basisLabel = (basis: StockCountResponse['priceBasis']): string => (basis === 'Net' ? 'netto' : 'brutto')

export const formatPrice = (value: number | null): string => (value === null ? '—' : formatAmount(value))

export const validDays = (days: number): boolean => Number.isInteger(days) && days >= 1 && days <= 730
