// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import axe from 'axe-core'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  addStockCountRow,
  closeStockCount,
  createStockCount,
  getStockCount,
  getStockCountNotices,
  listStockCountPurchases,
  listStockCounts,
  loadStockCount,
  markStockCountRowsGone,
  reopenStockCount,
  updateStockCount,
  updateStockCountRow,
} from '@/api/endpoints/stockCounts'
import { listTenants } from '@/api/endpoints/tenants'
import { ApiError } from '@/api/errors'
import type { StockCountResponse } from '@/api/types'
import { clearAccessTokenProvider, setAccessTokenProvider } from '@/auth/accessToken'
import { useAuth } from '@/auth/useAuth'
import { CompanyProvider } from '@/company/CompanyProvider'
import { memoryStorage } from '@/company/memoryStorage'
import { downloadFile } from '@/invoicing/status'
import { renderStockCountPdf } from '@/stockcount/stockCountPrint'
import { countRow, stockCount, valued } from '@/test/stockCount'
import { employeeAccess, ownerAccess } from '@/test/tenant'
import { StockCountPage } from './StockCount'
import { StockCountListPage } from './StockCountList'

vi.mock('@/api/endpoints/tenants', () => ({ listTenants: vi.fn() }))
vi.mock('@/api/endpoints/credentials', () => ({ listCredentials: vi.fn().mockResolvedValue([]) }))
vi.mock('@/api/endpoints/dashboard', () => ({ getDashboardOverview: vi.fn().mockResolvedValue([]) }))
vi.mock('@/api/endpoints/stockCounts')
vi.mock('@/auth/useAuth', () => ({ useAuth: vi.fn() }))
vi.mock('@/invoicing/status', async (importOriginal) => ({ ...(await importOriginal<object>()), downloadFile: vi.fn() }))
vi.mock('@/stockcount/stockCountPrint', () => ({ renderStockCountPdf: vi.fn() }))

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const NAMES = ['Cukier', 'Herbata', 'Kawa', 'Mleko']

describe('Remanent', () => {
  let root: Root
  let container: HTMLDivElement
  let router: ReturnType<typeof createMemoryRouter>
  let server: StockCountResponse

  async function settle(): Promise<void> {
    for (let tick = 0; tick < 8; tick++) await act(flush)
  }

  async function render(path: string | { pathname: string; state?: object }[] = '/remanent/c-1', access = ownerAccess): Promise<void> {
    vi.mocked(listTenants).mockResolvedValue([{ id: 'a', nip: '1111111111', displayName: 'Firma A', notificationEmail: null, ...access, createdAt: '2026-01-01T00:00:00Z' }])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const page = (element: React.ReactElement) => (
      <QueryClientProvider client={client}>
        <CompanyProvider>{element}</CompanyProvider>
      </QueryClientProvider>
    )
    router = createMemoryRouter(
      [
        { path: '/remanent', element: page(<StockCountListPage />) },
        { path: '/remanent/new', element: page(<StockCountPage />) },
        { path: '/remanent/:id', element: page(<StockCountPage />) },
      ],
      { initialEntries: typeof path === 'string' ? [path] : path },
    )
    await act(async () => root.render(<RouterProvider router={router} />))
    await settle()
  }

  const signInAs = (sub: string) => vi.mocked(useAuth).mockReturnValue({ user: { profile: { sub } } } as ReturnType<typeof useAuth>)
  const rowOf = (id: string) => container.querySelector<HTMLElement>(`tr[data-row="${id}"]`)!
  const quantity = (id: string) => rowOf(id).querySelector<HTMLInputElement>('[data-cell="quantity"]')!
  const button = (text: string, scope: ParentNode = container) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.includes(text))!
  const dialog = () => container.querySelector<HTMLElement>('[role="alertdialog"]')
  const dock = () => container.querySelector('[data-testid="stock-count-dock"]')!.textContent
  const shownIds = () => [...container.querySelectorAll<HTMLElement>('tr[data-row]')].map((row) => row.dataset.row)

  async function click(element: HTMLElement): Promise<void> {
    await act(async () => {
      element.focus()
      element.click()
    })
    await settle()
  }

  function setText(input: HTMLInputElement, text: string): void {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  async function key(name: string, init: KeyboardEventInit = {}): Promise<void> {
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })))
    await settle()
  }

  async function typeAndEnter(text: string): Promise<void> {
    await act(async () => setText(document.activeElement as HTMLInputElement, text))
    await key('Enter')
  }

  async function axeViolations(): Promise<string[]> {
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false }, 'label-content-name-mismatch': { enabled: true } } })
    return results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical').map((item) => `${item.id}: ${item.nodes[0].html}`)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    signInAs('user-1')
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('innerWidth', 1920)
    HTMLElement.prototype.scrollIntoView = vi.fn()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    server = stockCount(NAMES.map((name, index) => countRow(`r${index + 1}`, { name })))
    const refresh = (rows = server.rows, fields: Partial<StockCountResponse> = {}) => (server = stockCount(rows, { ...server, itemCount: undefined, unmarkedCount: undefined, total: undefined, ...fields, rows } as Partial<StockCountResponse>))
    vi.mocked(getStockCount).mockImplementation(async () => {
      const { status, companyName } = server
      return stockCount(server.rows, { status, companyName })
    })
    vi.mocked(updateStockCountRow).mockImplementation(async (_, __, rowId, patch) => {
      refresh(server.rows.map((row) => (row.id === rowId ? valued({ ...row, ...patch } as typeof row) : row)))
      return server.rows.find((row) => row.id === rowId)!
    })
    vi.mocked(markStockCountRowsGone).mockImplementation(async (_, __, ids) => void refresh(server.rows.map((row) => (ids.includes(row.id) ? valued({ ...row, quantity: 0 }) : row))))
    vi.mocked(closeStockCount).mockImplementation(async () => stockCount(server.rows, { status: (server.status = 'Closed') }))
    vi.mocked(reopenStockCount).mockImplementation(async () => stockCount(server.rows, { status: (server.status = 'Draft') }))
    vi.mocked(loadStockCount).mockImplementation(async (_, __, days) => stockCount(server.rows, { days }))
    vi.mocked(getStockCountNotices).mockResolvedValue({ oldestInvoiceDate: null, corrections: [], notLoaded: [], negativeLines: { lineCount: 0, invoices: [] } })
    vi.mocked(listStockCountPurchases).mockResolvedValue([])
    vi.mocked(listStockCounts).mockResolvedValue([])
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    clearAccessTokenProvider()
  })

  it('AC10 marks rows by keyboard and moves down the quantity column', async () => {
    await render()
    expect(document.activeElement).toBe(quantity('r1'))
    await typeAndEnter('2,5')
    expect(document.activeElement).toBe(quantity('r2'))
    await typeAndEnter('0')
    expect(document.activeElement).toBe(quantity('r3'))
    expect(vi.mocked(updateStockCountRow).mock.calls.map((call) => call.slice(2))).toEqual([['r1', { quantity: 2.5 }], ['r2', { quantity: 0 }]])
    expect(rowOf('r1').className).toContain('is-in')
    expect(button('Poszło', rowOf('r2')).getAttribute('aria-pressed')).toBe('true')
    expect(dock()).toContain('Nieoznaczone: 2 z 4')
    expect(dock()).toContain('12,50 zł')
    expect(dock()).toContain('Zapisano')

    await key('Enter')
    expect(updateStockCountRow).toHaveBeenCalledTimes(2)
    await key('Enter', { shiftKey: true })
    await key('Enter', { shiftKey: true })
    expect(document.activeElement).toBe(quantity('r2'))
  })

  it('sends nothing while typing and an empty field clears the mark, never as 0', async () => {
    server.rows[0].quantity = 5
    await render()
    await act(async () => quantity('r1').focus())
    for (const text of ['1', '12', '12,']) await act(async () => setText(quantity('r1'), text))
    expect(updateStockCountRow).not.toHaveBeenCalled()
    await typeAndEnter('')
    expect(updateStockCountRow).toHaveBeenCalledExactlyOnceWith('a', 'c-1', 'r1', { quantity: null })
  })

  it.each([
    ['abc', 'Wpisz liczbę od 0'],
    ['-1', 'Wpisz liczbę od 0'],
    ['1,2345', 'Do 3 miejsc po przecinku'],
  ])('invalid "%s" is not sent, stays in the field and Esc brings the saved value back', async (text, message) => {
    server.rows[0].quantity = 5
    await render()
    await act(async () => quantity('r1').focus())
    await typeAndEnter(text)
    expect(updateStockCountRow).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(quantity('r1'))
    expect(quantity('r1').value).toBe(text)
    expect(quantity('r1').getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(quantity('r1').getAttribute('aria-describedby')!)?.textContent).toBe(message)
    expect(dock()).toContain('Nie zapisano: 1 zmiana')
    expect(button('Zamknij remanent').disabled).toBe(true)
    await key('Escape')
    expect(quantity('r1').value).toBe('5')
    expect(dock()).toContain('Zapisano')
  })

  it('shortcuts: C fills in the bought quantity, E opens the price, / goes to search', async () => {
    await render()
    await key('c')
    expect(quantity('r1').value).toBe('10')
    expect(updateStockCountRow).not.toHaveBeenCalled()
    await key('Enter')
    expect(updateStockCountRow).toHaveBeenCalledWith('a', 'c-1', 'r1', { quantity: 10 })
    await key('e')
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    expect((document.activeElement as HTMLInputElement).labels?.[0].textContent).toBe('Cena zakupu netto (zł)')
    await key('Escape')
    expect(document.activeElement).toBe(quantity('r2'))
    await key('/')
    expect(document.activeElement?.id).toBe('stock-count-search')
    await act(async () => setText(document.activeElement as HTMLInputElement, 'mle'))
    await key('Enter')
    expect(shownIds()).toEqual(['r4'])
    expect(document.activeElement).toBe(quantity('r4'))
  })

  it('a 429 keeps the text as not saved and the retry sends it', async () => {
    vi.mocked(updateStockCountRow).mockRejectedValueOnce(new ApiError('Za dużo żądań.', 429, new Response(null, { status: 429, headers: { 'Retry-After': '30' } })))
    await render()
    await typeAndEnter('7')
    expect(quantity('r1').value).toBe('7')
    expect(rowOf('r1').textContent).toContain('Nie zapisano')
    expect(dock()).toContain('Nie zapisano: 1 zmiana')
    expect(button('Drukuj szkic').disabled).toBe(true)
    await click(button('Spróbuj ponownie'))
    expect(updateStockCountRow).toHaveBeenCalledTimes(2)
    expect(rowOf('r1').textContent).not.toContain('Nie zapisano')
    expect(dock()).toContain('Zapisano')
  })

  it('leaving with a row that is not saved asks first, also when the tab closes', async () => {
    vi.mocked(updateStockCountRow).mockRejectedValue(new ApiError('down', 503))
    await render()
    await typeAndEnter('7')
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    await act(async () => void router.navigate('/remanent'))
    await settle()
    expect(dialog()?.textContent).toContain('Opuścić remanent?')
    await click(button('Zostań', dialog()!))
    expect(router.state.location.pathname).toBe('/remanent/c-1')
    expect(quantity('r1').value).toBe('7')
    await act(async () => void router.navigate('/remanent'))
    await settle()
    await click(button('Opuść bez zapisu', dialog()!))
    expect(router.state.location.pathname).toBe('/remanent')
  })

  it('text still in the field is saved before leaving, without a question', async () => {
    await render()
    await act(async () => setText(quantity('r1'), '3'))
    await act(async () => void router.navigate('/remanent'))
    await settle()
    expect(updateStockCountRow).toHaveBeenCalledWith('a', 'c-1', 'r1', { quantity: 3 })
    expect(router.state.location.pathname).toBe('/remanent')
  })

  it('names the typed quantity when a colleague removed the row', async () => {
    await render()
    vi.mocked(updateStockCountRow).mockImplementationOnce(async () => {
      server = { ...server, rows: server.rows.slice(1) }
      throw new ApiError('Nie znaleziono.', 404)
    })
    await typeAndEnter('12')
    expect(container.querySelector('[data-testid="stock-count-lost"]')?.textContent).toContain('Tej pozycji nie ma już na liście: Cukier, wpisano 12. Sprawdź listę i wpisz ilość ponownie.')
    expect(shownIds()).toEqual(['r2', 'r3', 'r4'])
  })

  it('AC11 bulk marks only unmarked visible rows', async () => {
    server.rows[0].quantity = 5
    server.rows[2].supplierName = 'Energia Testowa'
    await render()
    const supplier = container.querySelector<HTMLSelectElement>('#stock-count-supplier')!
    await act(async () => {
      supplier.value = 'Hurtownia Testowa A'
      supplier.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click(button('Oznacz widoczne jako Poszło (2)'))
    expect(dialog()?.textContent).toContain('Oznaczyć 2 pozycje jako Poszło?')
    await click(button('Oznacz jako Poszło', dialog()!))
    expect(markStockCountRowsGone).toHaveBeenCalledExactlyOnceWith('a', 'c-1', ['r2', 'r4'])
    expect(server.rows.map((row) => row.quantity)).toEqual([5, 0, null, 0])
    expect(dialog()).toBeNull()
  })

  it('a row marked under "Nieoznaczone" stays until the filter changes', async () => {
    await render()
    await click(button('Nieoznaczone'))
    await act(async () => quantity('r1').focus())
    await typeAndEnter('1')
    expect(shownIds()).toEqual(['r1', 'r2', 'r3', 'r4'])
    await click(button('Nieoznaczone'))
    expect(shownIds()).toEqual(['r2', 'r3', 'r4'])
  })

  it('warns in the unmarked row when the same product is counted beside it', async () => {
    server.rows[0] = countRow('r1', { name: 'Kawa', quantity: 9, lastPurchaseOn: '2026-10-01', newerPrice: 34.5 })
    await render()
    expect(shownIds()).toEqual(['r2', 'r3', 'r1', 'r4'])
    expect(rowOf('r3').textContent).toContain('Już policzono 9 szt. w wierszu obok')
    expect(rowOf('r1').className).toContain('is-sib')
    expect(rowOf('r1').textContent).toContain('Nowsza cena: 34,50')
  })

  it('AC16 closing warns about unmarked rows, then the count is read-only and can be reopened', async () => {
    server.rows[0].quantity = 5
    await render()
    await click(button('Zamknij remanent'))
    expect(dialog()?.textContent).toContain('3 pozycje nie są oznaczone. Nie wejdą do remanentu.')
    await click(button('Zamknij remanent', dialog()!))
    expect(closeStockCount).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('Zamknięty')
    expect(container.querySelector('[data-cell]')).toBeNull()
    expect(shownIds()).toEqual(['r1'])
    await click(button('Otwórz ponownie'))
    await click(button('Otwórz ponownie', dialog()!))
    expect(quantity('r1').value).toBe('5')
    expect(shownIds()).toHaveLength(4)
  })

  it('closing is refused with the list of gaps and leads to the first one', async () => {
    Object.assign(server.rows[1], { quantity: 1, unit: null })
    Object.assign(server.rows[2], { quantity: 1, price: null })
    server.companyName = ''
    await render()
    await click(button('Zamknij remanent'))
    expect(dialog()?.textContent).toContain('Nie można zamknąć remanentu')
    expect([...dialog()!.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['jednostka miary: 1 pozycja', 'cena: 1 pozycja', 'nazwa firmy na wydruku'])
    await click(button('Pokaż braki', dialog()!))
    expect(closeStockCount).not.toHaveBeenCalled()
    expect(shownIds()).toEqual(['r2', 'r3'])
    expect(document.activeElement).toBe(rowOf('r2').querySelector('[data-cell="unit"]'))
  })

  it('AC19 an employee marks but cannot close or delete', async () => {
    await render('/remanent/c-1', employeeAccess)
    expect(quantity('r1')).toBeTruthy()
    expect(button('Zamknij remanent')).toBeUndefined()
    expect(button('Usuń szkic')).toBeUndefined()
    expect(dock()).toContain('Zamknąć może właściciel, administrator lub księgowy.')
  })

  it('adds a manual towar obcy row and returns to the name', async () => {
    vi.mocked(addStockCountRow).mockImplementation(async (_, __, request) => countRow('new-1', { ...request, id: 'new-1', groupKey: null, isManual: true, price: null, boughtQuantity: null }))
    await render()
    await click(button('Dodaj pozycję'))
    const field = (label: string) => [...container.querySelectorAll('label')].find((item) => item.textContent === label)!.control as HTMLInputElement
    await click(container.querySelector<HTMLInputElement>('.rem-add input[type="checkbox"]')!)
    await act(async () => {
      setText(document.querySelector('#stock-count-new-name')!, 'Fotel')
      setText(document.querySelector('#stock-count-new-unit')!, 'szt.')
      setText(document.querySelector('#stock-count-new-quantity')!, '0')
      setText(field('Właściciel towaru'), 'Dostawca C')
    })
    await click(button('Dodaj', container.querySelector('.rem-add')!))
    expect(addStockCountRow).not.toHaveBeenCalled()
    expect(container.querySelector('.rem-add')?.textContent).toContain('Wpisz liczbę większą od 0')
    await act(async () => setText(document.querySelector('#stock-count-new-quantity')!, '1,5'))
    await click(button('Dodaj', container.querySelector('.rem-add')!))
    expect(addStockCountRow).toHaveBeenCalledExactlyOnceWith('a', 'c-1', { id: expect.any(String), name: 'Fotel', unit: 'szt.', quantity: 1.5, thirdPartyOwner: 'Dostawca C' })
    expect(rowOf('new-1').textContent).toContain('Towar obcy: Dostawca C')
    expect(document.activeElement?.id).toBe('stock-count-new-name')
    expect((document.activeElement as HTMLInputElement).value).toBe('')
  })

  it('AC33 two products added one after another are two rows, a retried one is one', async () => {
    const stored = new Map<string, ReturnType<typeof countRow>>()
    let loseAnswer = false
    vi.mocked(addStockCountRow).mockImplementation(async (_, __, request) => {
      const row = stored.get(request.id!) ?? countRow(request.id!, { ...request, groupKey: null, isManual: true, boughtQuantity: null })
      stored.set(request.id!, row)
      if (loseAnswer) {
        loseAnswer = false
        throw new ApiError('down', 503)
      }
      return row
    })
    await render()
    await click(button('Dodaj pozycję'))
    const add = async (name: string) => {
      await act(async () => {
        setText(document.querySelector('#stock-count-new-name')!, name)
        setText(document.querySelector('#stock-count-new-unit')!, 'szt.')
        setText(document.querySelector('#stock-count-new-quantity')!, '1')
      })
      await click(container.querySelector<HTMLElement>('.rem-add button[type="submit"]')!)
    }
    await add('Nóż')
    await add('Widelec')
    loseAnswer = true
    await add('Łyżka')
    await click(button('Spróbuj ponownie', container.querySelector('.rem-add')!))
    const names = [...container.querySelectorAll('tr[data-row] .rem-name')].map((item) => item.textContent)
    expect(names.slice(4).sort()).toEqual(['Nóż', 'Widelec', 'Łyżka'].sort())
    expect(stored.size).toBe(3)
  })

  it('a manual row whose answer was lost is sent again with the same id and the same text', async () => {
    vi.mocked(addStockCountRow)
      .mockRejectedValueOnce(new ApiError('down', 503))
      .mockImplementation(async (_, __, request) => countRow(request.id!, { ...request, groupKey: null, isManual: true, boughtQuantity: null }))
    await render()
    await click(button('Dodaj pozycję'))
    const name = () => container.querySelector<HTMLInputElement>('#stock-count-new-name')!
    const fill = async () => {
      await act(async () => {
        setText(name(), 'Nóż')
        setText(document.querySelector('#stock-count-new-unit')!, 'szt.')
        setText(document.querySelector('#stock-count-new-quantity')!, '1')
      })
    }
    await fill()
    const submit = () => click(container.querySelector<HTMLElement>('.rem-add button[type="submit"]')!)
    await submit()
    expect(name().value).toBe('Nóż')
    expect(name().readOnly).toBe(true)
    await submit()
    const [first, second] = vi.mocked(addStockCountRow).mock.calls.map((call) => call[2])
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).toEqual(first)
    expect(name().readOnly).toBe(false)
    await fill()
    await submit()
    expect(vi.mocked(addStockCountRow).mock.calls[2][2].id).not.toBe(first.id)
  })

  it('without a bought quantity "Całość" is not offered and C does nothing', async () => {
    Object.assign(server.rows[0], { boughtQuantity: null, unit: 'karton' })
    vi.mocked(listStockCountPurchases).mockResolvedValue([{ issueDate: '2026-12-10', invoiceNumber: 'FV/1', supplierName: 'Hurtownia', quantity: 240, unitPrice: 1, currency: 'PLN' }])
    await render()
    expect(button('Całość', rowOf('r1'))).toBeUndefined()
    await key('c')
    expect(quantity('r1').value).toBe('')
    await click(rowOf('r1').querySelector<HTMLElement>('.rem-exp')!)
    expect(container.querySelector('.rem-panel')?.textContent).toContain('przycisk Całość jest niedostępny')
    expect(container.querySelector('.rem-panel tbody td:nth-child(4)')?.textContent).toBe('240')
  })

  it('prints fresh server data', async () => {
    vi.mocked(renderStockCountPdf).mockResolvedValue(new Blob())
    await render()
    await typeAndEnter('2')
    await click(button('Drukuj szkic'))
    expect(vi.mocked(renderStockCountPdf).mock.calls[0][0].rows[0].quantity).toBe(2)
    expect(downloadFile).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'remanent_2026-12-31_szkic.pdf', 'application/pdf')
  })

  it('AC21 renders 1000 rows and re-renders only the edited row', async () => {
    server = stockCount(Array.from({ length: 1000 }, (_, index) => countRow(`x${index}`, { name: `Towar ${String(index).padStart(4, '0')}` })))
    await render()
    expect(shownIds()).toHaveLength(1000)
    const untouched = rowOf('x500')
    await typeAndEnter('3')
    expect(document.activeElement).toBe(quantity('x1'))
    expect(rowOf('x500')).toBe(untouched)
    expect(updateStockCountRow).toHaveBeenCalledTimes(1)
  }, 30_000)

  it('creates a count and replaces the address', async () => {
    vi.mocked(createStockCount).mockResolvedValue(server)
    await render('/remanent/new')
    expect(await axeViolations()).toEqual([])
    await click(button('180 dni'))
    await click(button('Wczytaj zakupy'))
    expect(createStockCount).toHaveBeenCalledExactlyOnceWith('a', { countDate: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), days: 180, priceBasis: 'Net' })
    expect(router.state.location.pathname).toBe('/remanent/c-1')
  })

  it('AC32 lists counts with the creation time', async () => {
    const item = server
    vi.mocked(listStockCounts).mockResolvedValue([{ ...item, id: 'late', createdAt: '2026-12-31T12:00:00Z' }, { ...item, status: 'Closed', total: 1234.5 }])
    await render('/remanent')
    const rows = [...container.querySelectorAll('tbody tr')].map((row) => row.textContent)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('31.12.2026')
    expect(rows[0]).toContain('Szkic')
    expect(rows[1]).toContain('Zamknięty')
    expect(await axeViolations()).toEqual([])
  })

  it('has no serious axe violations on the count screen, details, form and dialog', async () => {
    Object.assign(server.rows[1], { quantity: 1, unit: null, price: null })
    await render()
    await typeAndEnter('abc')
    await click(rowOf('r3').querySelector<HTMLElement>('.rem-exp')!)
    await click(button('Dodaj pozycję'))
    await click(button('Usuń szkic'))
    expect(await axeViolations()).toEqual([])
  })

  const price = (id: string) => rowOf(id).querySelector<HTMLInputElement>('[data-cell="price"]')

  it('correction typed while the first save is running stays', async () => {
    Object.assign(server.rows[0], { price: null, quantity: 2 })
    const save = vi.mocked(updateStockCountRow).getMockImplementation()!
    let release = () => {}
    vi.mocked(updateStockCountRow).mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve))
      return save(...args)
    })
    await render()
    await act(async () => price('r1')!.focus())
    await typeAndEnter('12')
    await act(async () => price('r1')!.focus())
    await act(async () => setText(price('r1')!, '125'))
    await act(async () => release())
    await settle()
    expect(price('r1')?.value).toBe('125')
    await key('Enter')
    expect(server.rows[0].price).toBe(125)
    await settle()
    expect(price('r1')).toBeNull()
  })

  it('browser Back to a page reached by a company switch still asks', async () => {
    vi.mocked(updateStockCountRow).mockRejectedValue(new ApiError('down', 503))
    await render([{ pathname: '/remanent', state: { companySwitch: true } }, { pathname: '/remanent/c-1' }])
    await typeAndEnter('7')
    await act(async () => void router.navigate(-1))
    await settle()
    expect(router.state.location.pathname).toBe('/remanent/c-1')
    expect(dialog()?.textContent).toContain('Opuścić remanent?')
  })

  it('filter and text entered during a reload survive it', async () => {
    let release = () => {}
    vi.mocked(loadStockCount).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve))
      return stockCount(server.rows)
    })
    server.rows[0].quantity = 5
    await render()
    await click(button('Na stanie'))
    await click(button('Wczytaj ponownie'))
    await click(button('Wszystkie'))
    await act(async () => quantity('r2').focus())
    await act(async () => setText(quantity('r2'), '8'))
    await act(async () => release())
    await settle()
    expect(shownIds()).toContain('r2')
    expect(quantity('r2').value).toBe('8')
  })

  it('a half-typed new row survives a reload that brings the first rows', async () => {
    const rows = server.rows
    server = stockCount([])
    vi.mocked(loadStockCount).mockImplementationOnce(async () => stockCount(rows))
    await render()
    await click(button('Dodaj pozycję'))
    await act(async () => setText(document.querySelector('#stock-count-new-name')!, 'Fotel'))
    await click(button('Wczytaj ponownie'))
    expect(document.querySelector<HTMLInputElement>('#stock-count-new-name')?.value).toBe('Fotel')
  })

  it('the same price typed again after a unit change is saved', async () => {
    const save = vi.mocked(updateStockCountRow).getMockImplementation()!
    let release = () => {}
    vi.mocked(updateStockCountRow).mockImplementationOnce(async (a, b, id, patch) => {
      await new Promise<void>((resolve) => (release = resolve))
      return save(a, b, id, { ...patch, price: null })
    })
    await render()
    await click(rowOf('r1').querySelector<HTMLElement>('.rem-exp')!)
    const panel = (label: string) => [...container.querySelectorAll('.rem-panel label')].find((item) => item.textContent!.startsWith(label))! as HTMLLabelElement
    await act(async () => panel('J.m.').control!.focus())
    await typeAndEnter('kg')
    await act(async () => panel('Cena zakupu').control!.focus())
    await typeAndEnter('5,00')
    await act(async () => release())
    await settle()
    expect(server.rows[0].price).toBe(5)
  })

  it('a basis switch whose answer was lost does not leave the old label', async () => {
    vi.mocked(updateStockCount).mockImplementationOnce(async () => {
      vi.mocked(getStockCount).mockImplementation(async () => stockCount(server.rows, { priceBasis: 'Gross' }))
      throw new ApiError('down', 504)
    })
    await render()
    await click(button('Brutto'))
    expect(dock()).toContain('Razem brutto')
  })

  it('a refusal after a failed try ends the failing state', async () => {
    vi.mocked(updateStockCountRow).mockRejectedValueOnce(new ApiError('down', 503)).mockRejectedValueOnce(new ApiError('Nie', 400))
    await render()
    await typeAndEnter('7')
    await click(button('Spróbuj ponownie'))
    expect(dock()).toContain('Nie zapisano: 1 zmiana')
    expect(button('Spróbuj ponownie')).toBeUndefined()
  })

  it('a row with refused text stays visible under a filter', async () => {
    await render()
    await typeAndEnter('abc')
    await click(button('Na stanie'))
    expect(shownIds()).toEqual(['r1'])
  })

  it('text kept from an ended session is named when its row is gone', async () => {
    const entry = { rowId: 'gone', name: 'Miód', field: 'quantity', text: '9' }
    sessionStorage.setItem('openksef.stock-count.user-1.a.c-1', JSON.stringify({ changes: [], texts: [entry] }))
    await render()
    expect(container.querySelector('[data-testid="stock-count-lost"]')?.textContent).toContain('Miód, wpisano 9')
    expect(dock()).toContain('Zapisano')
  })

  it('unsaved rows of another user are neither shown nor sent, and wait for that user', async () => {
    const change = { rowId: 'r1', name: 'Cukier', field: 'quantity', text: '7', value: 7 }
    const key = 'openksef.stock-count.user-1.a.c-1'
    const kept = JSON.stringify({ changes: [change], texts: [] })
    sessionStorage.setItem(key, kept)
    signInAs('user-2')
    await render()
    expect(updateStockCountRow).not.toHaveBeenCalled()
    expect(quantity('r1').value).toBe('')
    expect(sessionStorage.getItem(key)).toBe(kept)
    await act(async () => root.unmount())
    root = createRoot(container)
    signInAs('user-1')
    await render()
    expect(server.rows[0].quantity).toBe(7)
  })

  it('unsaved rows come back after the session ended', async () => {
    vi.mocked(updateStockCountRow).mockRejectedValueOnce(new ApiError('down', 503))
    setAccessTokenProvider(() => 'token')
    await render()
    await typeAndEnter('7')
    await act(async () => setText(quantity('r2'), '4'))
    setAccessTokenProvider(() => null)
    await act(async () => root.unmount())
    root = createRoot(container)
    setAccessTokenProvider(() => 'token')
    await render()
    expect(server.rows[0].quantity).toBe(7)
    expect(quantity('r2').value).toBe('4')
    expect(dock()).toContain('Nie zapisano: 1 zmiana')
    await act(async () => quantity('r2').focus())
    await key('Enter')
    expect(server.rows[1].quantity).toBe(4)
  })
})
