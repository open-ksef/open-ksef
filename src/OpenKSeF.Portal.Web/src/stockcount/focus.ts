export const SEARCH_ID = 'stock-count-search'

export function focusCell(row: Element | null | undefined, cell: string): boolean {
  const input = row?.querySelector<HTMLInputElement>(`[data-cell="${cell}"]`)
  if (!input) return false
  input.focus({ preventScroll: true })
  input.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  return true
}

export function stepCell(input: HTMLInputElement, cell: string, direction: 1 | -1): void {
  const own = input.closest('tr')
  let row: Element | null = own
  do row = (direction === 1 ? row?.nextElementSibling : row?.previousElementSibling) ?? null
  while (row && !focusCell(row, cell))
  if (!row && cell !== 'quantity') focusCell(own, 'quantity')
}
