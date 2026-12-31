import { apiClient } from '../client'
import type {
  CreateStockCountRequest,
  CreateStockCountRowRequest,
  StockCountListItemResponse,
  StockCountNoticesResponse,
  StockCountPurchaseResponse,
  StockCountResponse,
  StockCountRowResponse,
  UpdateStockCountRequest,
  UpdateStockCountRowRequest,
} from '../types'

const SAVE_TIMEOUT_MS = 30_000

const listPath = (tenantId: string): string => `/tenants/${encodeURIComponent(tenantId)}/stock-counts`
const countPath = (tenantId: string, id: string): string => `${listPath(tenantId)}/${encodeURIComponent(id)}`
const rowPath = (tenantId: string, id: string, rowId: string): string => `${countPath(tenantId, id)}/rows/${encodeURIComponent(rowId)}`

export function listStockCounts(tenantId: string): Promise<StockCountListItemResponse[]> {
  return apiClient.get(listPath(tenantId))
}

export function createStockCount(tenantId: string, request: CreateStockCountRequest): Promise<StockCountResponse> {
  return apiClient.post(listPath(tenantId), request)
}

export function getStockCount(tenantId: string, id: string): Promise<StockCountResponse> {
  return apiClient.get(countPath(tenantId, id))
}

export function updateStockCount(tenantId: string, id: string, request: UpdateStockCountRequest): Promise<StockCountResponse> {
  return apiClient.patch(countPath(tenantId, id), request, { signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) })
}

export function deleteStockCount(tenantId: string, id: string): Promise<void> {
  return apiClient.delete(countPath(tenantId, id))
}

export function loadStockCount(tenantId: string, id: string, days: number): Promise<StockCountResponse> {
  return apiClient.post(`${countPath(tenantId, id)}/load`, { days })
}

export function getStockCountNotices(tenantId: string, id: string): Promise<StockCountNoticesResponse> {
  return apiClient.get(`${countPath(tenantId, id)}/notices`)
}

export function closeStockCount(tenantId: string, id: string): Promise<StockCountResponse> {
  return apiClient.post(`${countPath(tenantId, id)}/close`)
}

export function reopenStockCount(tenantId: string, id: string): Promise<StockCountResponse> {
  return apiClient.post(`${countPath(tenantId, id)}/reopen`)
}

export function addStockCountRow(tenantId: string, id: string, request: CreateStockCountRowRequest): Promise<StockCountRowResponse> {
  return apiClient.post(`${countPath(tenantId, id)}/rows`, request, { signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) })
}

export function markStockCountRowsGone(tenantId: string, id: string, rowIds: string[]): Promise<void> {
  return apiClient.post(`${countPath(tenantId, id)}/rows/mark-gone`, { rowIds })
}

export function updateStockCountRow(tenantId: string, id: string, rowId: string, request: UpdateStockCountRowRequest): Promise<StockCountRowResponse> {
  return apiClient.patch(rowPath(tenantId, id, rowId), request, { signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) })
}

export function listStockCountPurchases(tenantId: string, id: string, rowId: string): Promise<StockCountPurchaseResponse[]> {
  return apiClient.get(`${rowPath(tenantId, id, rowId)}/purchases`)
}
