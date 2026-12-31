import type { StockCountResponse, StockCountRowResponse } from '@/api/types'

export function countRow(id: string, fields: Partial<StockCountRowResponse> = {}): StockCountRowResponse {
  const name = fields.name ?? `Towar ${id}`
  const row: StockCountRowResponse = {
    id,
    groupKey: `${name.toUpperCase()}\nSZT\nPLN`,
    isManual: false,
    name,
    unit: 'szt.',
    quantity: null,
    boughtQuantity: 10,
    price: 5,
    priceTyped: false,
    marketPrice: null,
    valuationPrice: null,
    value: null,
    currency: 'PLN',
    originalPrice: null,
    lastPurchaseOn: '2026-12-10',
    supplierName: 'Hurtownia Testowa A',
    thirdPartyOwner: null,
    priceJump: false,
    correctionHint: false,
    newerPrice: null,
    createdAt: '2026-12-31T10:00:00Z',
    ...fields,
  }
  return valued(row)
}

export function valued(row: StockCountRowResponse): StockCountRowResponse {
  const valuationPrice = row.price === null ? null : Math.min(row.price, row.marketPrice ?? row.price)
  const value = row.quantity === null || valuationPrice === null ? null : Math.round(row.quantity * valuationPrice * 100) / 100
  return { ...row, valuationPrice, value }
}

export function stockCount(rows: StockCountRowResponse[], fields: Partial<StockCountResponse> = {}): StockCountResponse {
  return {
    id: 'c-1',
    countDate: '2026-12-31',
    status: 'Draft',
    createdAt: '2026-12-31T10:00:00Z',
    itemCount: rows.filter((row) => (row.quantity ?? 0) > 0).length,
    unmarkedCount: rows.filter((row) => row.quantity === null).length,
    total: rows.reduce((sum, row) => sum + Math.round((row.value ?? 0) * 100), 0) / 100,
    days: 90,
    priceBasis: 'Net',
    companyName: 'Sklep Testowy Sp. z o.o.',
    nip: '1111111111',
    closedAt: null,
    rows,
    ...fields,
  }
}
