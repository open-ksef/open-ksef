// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import toast from 'react-hot-toast'
import { RouterProvider, createMemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { exportInvoices } from '@/api/endpoints/invoices'
import { listIssuedFeed } from '@/api/endpoints/issuedInvoices'
import { listStockCounts } from '@/api/endpoints/stockCounts'
import { claimTenant, createTenant, deleteTenant, listHistory, listMembers, listTenants, updateTenant } from '@/api/endpoints/tenants'
import { normalizeError } from '@/api/errors'
import { CompanyCard } from '@/company/CompanyCard'
import { CompanyProvider } from '@/company/CompanyProvider'
import { memoryStorage } from '@/company/memoryStorage'
import { downloadFile } from '@/invoicing/status'
import { CompanyDetailsPage } from './CompanyDetails'
import { employeeAccess, ownerAccess } from '@/test/tenant'

vi.mock('@/api/endpoints/tenants', () => ({
  listTenants: vi.fn(),
  createTenant: vi.fn(),
  claimTenant: vi.fn(),
  updateTenant: vi.fn(),
  deleteTenant: vi.fn(),
  listMembers: vi.fn(),
  listHistory: vi.fn(),
}))
vi.mock('@/api/endpoints/issuedInvoices', () => ({ listIssuedFeed: vi.fn() }))
vi.mock('@/api/endpoints/stockCounts', () => ({ listStockCounts: vi.fn().mockResolvedValue([]) }))
vi.mock('@/api/endpoints/invoices', () => ({ exportInvoices: vi.fn() }))
vi.mock('@/invoicing/status', async (importOriginal) => ({ ...(await importOriginal<object>()), downloadFile: vi.fn() }))
vi.mock('@/api/endpoints/sellerProfile', () => ({ getSellerProfile: vi.fn().mockResolvedValue({ ksefEnvironment: 'test' }) }))
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const company = (id: string, name: string, nip: string) => ({ id, nip, displayName: name, notificationEmail: 'a@b.pl', ...ownerAccess, createdAt: '2026-09-14T10:00:00Z' })

function Location(): ReactElement {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname + search}</output>
}

describe('Firma, Dane firmy', () => {
  let root: Root
  let container: HTMLDivElement
  let client: QueryClient
  const by = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)

  async function settle(): Promise<void> {
    for (let tick = 0; tick < 8; tick++) await act(flush)
  }

  async function render(path = '/company/details?tenantId=a'): Promise<void> {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createMemoryRouter(
      [
        {
          path: '*',
          element: (
            <QueryClientProvider client={client}>
              <CompanyProvider>
                <CompanyCard />
                <Location />
                <CompanyDetailsPage />
              </CompanyProvider>
            </QueryClientProvider>
          ),
        },
      ],
      { initialEntries: [path] },
    )
    await act(async () => root.render(<RouterProvider router={router} />))
    await settle()
  }

  async function type(id: string, value: string): Promise<void> {
    const input = by(id) as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  const openDelete = async () => {
    await act(async () => by('tenant-delete-button')?.click())
    await settle()
    return container.querySelector('[role="alertdialog"]')!
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('localStorage', memoryStorage())
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.mocked(listTenants).mockResolvedValue([company('a', 'Firma A', '1111111111'), company('b', 'Firma B', '2222222222')])
    vi.mocked(listIssuedFeed).mockResolvedValue({ items: [], page: 1, pageSize: 1, totalCount: 7, totalPages: 7, issuedFetchIncomplete: false })
    vi.mocked(listMembers).mockResolvedValue([])
    vi.mocked(listHistory).mockResolvedValue({ items: [], hasMore: false })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    vi.useRealTimers()
    act(() => root.unmount())
    container.remove()
  })

  it('edits the current company only', async () => {
    vi.mocked(updateTenant).mockResolvedValue(company('b', 'Nowa B', '2222222222'))
    await render('/company/details?tenantId=b')

    expect((container.querySelector('#company-nip') as HTMLInputElement).value).toBe('2222222222')
    await type('company-display-name', 'Nowa B')
    await act(async () => by('company-save')?.click())
    await settle()

    expect(updateTenant).toHaveBeenCalledExactlyOnceWith('b', { displayName: 'Nowa B', notificationEmail: 'a@b.pl' })
  })

  it('shows the server name length error in the edit and add forms, and caps the input at 200', async () => {
    const tooLong = () =>
      normalizeError(
        new Response(JSON.stringify({ title: 'One or more validation errors occurred.', status: 400, errors: { DisplayName: ['Nazwa może mieć najwyżej 200 znaków.'] } }), {
          status: 400,
          headers: { 'Content-Type': 'application/problem+json' },
        }),
      )
    vi.mocked(updateTenant).mockRejectedValue(await tooLong())
    vi.mocked(createTenant).mockRejectedValue(await tooLong())
    await render()

    expect(by('company-display-name')?.getAttribute('maxlength')).toBe('200')
    await type('company-display-name', 'Nowa A')
    await act(async () => by('company-save')?.click())
    await settle()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Nazwa może mieć najwyżej 200 znaków.')

    await act(async () => by('company-card')?.click())
    await settle()
    await act(async () => by('company-add')?.click())
    await settle()
    expect(by('tenant-form-display-name')?.getAttribute('maxlength')).toBe('200')
    await type('tenant-form-nip', '3333333333')
    await act(async () => by('tenant-form-submit')?.click())
    await settle()
    expect(container.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('Nazwa może mieć najwyżej 200 znaków.')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says the notification e-mail needs server mail, in details and in the add dialog', async () => {
    await render()
    expect(container.querySelector('#company-email-hint')?.textContent).toBe('E-mail wysyłamy tylko wtedy, gdy administrator serwera skonfigurował pocztę.')
    expect(by('company-notification-email')?.getAttribute('aria-describedby')).toBe('company-email-hint')

    await act(async () => by('company-card')?.click())
    await settle()
    await act(async () => by('company-add')?.click())
    await settle()
    expect(container.querySelector('#tenant-form-notification-email-hint')?.textContent).toBe('E-mail wysyłamy tylko wtedy, gdy administrator serwera skonfigurował pocztę.')
    expect(by('tenant-form-notification-email')?.getAttribute('aria-describedby')).toBe('tenant-form-notification-email-hint')
  })

  it('names the company, the issued invoice count and the loss in the delete dialog', async () => {
    vi.mocked(deleteTenant).mockResolvedValue(undefined)
    await render()
    const dialog = await openDelete()

    expect(dialog.textContent).toContain('Firma A')
    expect(dialog.textContent).toContain('NIP 1111111111')
    expect(by('tenant-delete-invoices')?.textContent).toBe(
      'Usuniemy też wystawione faktury i szkice tej firmy (liczba: 7). Nie będzie można ich przywrócić. Firmy nie usuniemy, jeśli faktury wystawione w OpenKSeF są w trakcie wysyłki do KSeF lub zostały przyjęte przez produkcyjny KSeF. Faktury spoza OpenKSeF usuniemy tylko z tej aplikacji: w KSeF zostają.',
    )
    expect(dialog.textContent).toContain('numeracja zacznie się od 1')
    expect(deleteTenant).not.toHaveBeenCalled()

    await act(async () => dialog.querySelector<HTMLElement>('.ui-button--danger')?.click())
    await settle()
    expect(deleteTenant).toHaveBeenCalledExactlyOnceWith('a')
  })

  it.each([
    'Masz już dostęp do firmy z tym NIP-em: Firma C2.',
    'Firma z tym NIP-em jest już dodana na tym serwerze OpenKSeF. Poproś osobę, która nią zarządza, o zaproszenie do firmy. Jeśli nie wiesz, kto to jest, napisz do administratora serwera. Jeśli masz token KSeF z uprawnieniem Zarządzanie uprawnieniami dla tego NIP-u, możesz przejąć firmę w portalu OpenKSeF (Przejmij firmę).',
  ])('shows the API 409 text in the add dialog: %s', async (error) => {
    vi.mocked(createTenant).mockRejectedValue(await normalizeError(new Response(JSON.stringify({ error }), { status: 409, headers: { 'Content-Type': 'application/json' } })))
    await render()
    await act(async () => by('company-card')?.click())
    await settle()
    await act(async () => by('company-add')?.click())
    await settle()
    await type('tenant-form-nip', '3333333333')
    await act(async () => by('tenant-form-submit')?.click())
    await settle()
    expect(container.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(error)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('offers Przejmij firmę after a 409 and opens the claimed company', async () => {
    vi.mocked(createTenant).mockRejectedValue(await normalizeError(new Response(JSON.stringify({ error: 'zajęta' }), { status: 409, headers: { 'Content-Type': 'application/json' } })))
    vi.mocked(claimTenant).mockResolvedValue(company('c', 'Firma C', '3333333333'))
    await render()
    await act(async () => by('company-card')?.click())
    await settle()
    await act(async () => by('company-add')?.click())
    await settle()
    expect(by('tenant-form-claim')).toBeNull()
    await type('tenant-form-nip', '3333333333')
    await act(async () => by('tenant-form-submit')?.click())
    await settle()
    await act(async () => by('tenant-form-claim')?.click())
    await settle()
    expect((by('claim-nip') as HTMLInputElement).value).toBe('3333333333')
    await type('claim-token', 'ref|nip-3333333333|secret')
    await act(async () => by('claim-submit')?.click())
    await settle()
    await act(async () => by('claim-submit')?.click())
    await settle()
    expect(claimTenant).toHaveBeenCalledExactlyOnceWith({ nip: '3333333333', token: 'ref|nip-3333333333|secret' })
    expect(by('location')?.textContent).toBe('/?tenantId=c')
  })

  it('states how many other members lose access in the delete dialog', async () => {
    const member = (userId: string) => ({ userId, displayName: userId, email: null, role: 'Employee' as const, createdAt: '2026-01-01T00:00:00Z' })
    vi.mocked(listMembers).mockResolvedValue([member('me'), member('b'), member('c')])
    await render()
    await openDelete()
    expect(listMembers).toHaveBeenCalledExactlyOnceWith('a')
    expect(by('tenant-delete-members')?.textContent).toBe('Dostęp do firmy stracą też inne osoby (liczba: 2).')
  })

  it('gives a member without tenant.edit and tenant.delete a read-only form and no delete', async () => {
    vi.mocked(listTenants).mockResolvedValue([{ ...company('a', 'Firma A', '1111111111'), ...employeeAccess }])
    await render()
    expect(by('company-readonly')?.textContent).toBe('Zmienić to może tylko właściciel lub administrator firmy.')
    expect(by('company-display-name')?.matches(':disabled')).toBe(true)
    expect(by('company-save')).toBeNull()
    expect(by('tenant-delete-button')).toBeNull()
  })

  it('invalidates every cached query after a delete', async () => {
    vi.mocked(deleteTenant).mockResolvedValue(undefined)
    await render()
    client.setQueryData(['invoices', 'a', 1], { items: [] })
    client.setQueryData(['issued-feed', 'a'], { items: [] })
    const dialog = await openDelete()
    await act(async () => dialog.querySelector<HTMLElement>('.ui-button--danger')?.click())
    await settle()

    expect(client.getQueryState(['invoices', 'a', 1])?.isInvalidated).toBe(true)
    expect(client.getQueryState(['issued-feed', 'a'])?.isInvalidated).toBe(true)
  })

  it('counts only the company being deleted', async () => {
    await render('/company/details?tenantId=b')
    await openDelete()
    expect(listIssuedFeed).toHaveBeenCalledExactlyOnceWith('b', { pageSize: 1 })
  })

  it('says there is nothing to lose when the count is zero', async () => {
    vi.mocked(listIssuedFeed).mockResolvedValue({ items: [], page: 1, pageSize: 1, totalCount: 0, totalPages: 0, issuedFetchIncomplete: false })
    await render()
    await openDelete()
    expect(by('tenant-delete-invoices')?.textContent).toBe('Firma nie ma wystawionych faktur ani szkiców.')
  })

  it.each([
    [['2026-12-31', '2026-11-30'], 'Usuniemy też remanenty: 2 (31.12.2026, 30.11.2026). Zachowaj podpisane wydruki.'],
    [
      ['2026-12-31', '2026-11-30', '2026-10-31', '2026-10-31', '2026-09-30', '2026-08-31', '2026-07-31'],
      'Usuniemy też remanenty: 7 (31.12.2026, 30.11.2026, 31.10.2026, 31.10.2026, 30.09.2026 i 2 starszych). Zachowaj podpisane wydruki.',
    ],
  ])('AC20 names the stock counts that go with the company', async (dates, text) => {
    vi.mocked(listStockCounts).mockResolvedValue(
      dates.map((countDate, index) => ({ id: String(index), countDate, status: 'Closed', createdAt: `${countDate}T10:00:00Z`, itemCount: 1, unmarkedCount: 0, total: 1 })),
    )
    await render()
    await openDelete()
    expect(by('tenant-delete-stock-counts')?.textContent).toBe(text)
  })

  it('states the unknown count and still allows confirm when the count fails', async () => {
    vi.mocked(listIssuedFeed).mockRejectedValue(new Error('down'))
    await render()
    const dialog = await openDelete()
    expect(by('tenant-delete-invoices')?.textContent).toContain('Nie udało się sprawdzić liczby')
    expect(dialog.querySelector<HTMLButtonElement>('.ui-button--danger')?.disabled).toBe(false)
  })

  it('shows the API message as is when delete returns 409', async () => {
    const message = 'Firma ma faktury przyjęte przez produkcyjny KSeF.'
    vi.mocked(deleteTenant).mockRejectedValue(
      await normalizeError(new Response(JSON.stringify({ message }), { status: 409, headers: { 'Content-Type': 'application/json' } })),
    )
    await render()
    const dialog = await openDelete()
    await act(async () => dialog.querySelector<HTMLElement>('.ui-button--danger')?.click())
    await settle()
    expect(toast.error).toHaveBeenCalledWith(message, { duration: 10_000 })
  })

  it('reports a company already gone on 404', async () => {
    vi.mocked(deleteTenant).mockRejectedValue(await normalizeError(new Response('', { status: 404 })))
    await render()
    const dialog = await openDelete()
    await act(async () => dialog.querySelector<HTMLElement>('.ui-button--danger')?.click())
    await settle()
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('Firma już nie istnieje.')
  })

  it('adds a company from the company menu and opens its token tab', async () => {
    vi.mocked(createTenant).mockResolvedValue(company('c', 'Firma C', '3333333333'))
    await render()

    await act(async () => by('company-card')?.click())
    await settle()
    await act(async () => by('company-add')?.click())
    await settle()
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('Dodaj firmę')

    await act(async () => by('tenant-form-submit')?.click())
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('NIP musi zawierać dokładnie 10 cyfr')
    expect(createTenant).not.toHaveBeenCalled()

    await type('tenant-form-nip', '1234567890')
    await act(async () => by('tenant-form-submit')?.click())
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Niepoprawny NIP. Wpisz 10 cyfr z poprawną sumą kontrolną.')
    expect(createTenant).not.toHaveBeenCalled()

    vi.mocked(listTenants).mockResolvedValue([company('a', 'Firma A', '1111111111'), company('c', 'Firma C', '3333333333')])
    await type('tenant-form-nip', '3333333333')
    await act(async () => by('tenant-form-submit')?.click())
    await settle()

    expect(vi.mocked(createTenant).mock.calls[0][0]).toEqual({ nip: '3333333333', displayName: null, notificationEmail: null })
    expect(by('location')?.textContent).toBe('/company/token?tenantId=c')
    expect(toast).not.toHaveBeenCalled()
  })

  it('shows Eksport faktur only with invoices.export', async () => {
    vi.mocked(listTenants).mockResolvedValue([{ ...company('a', 'Firma A', '1111111111'), ...employeeAccess }])
    await render()
    expect(by('invoice-export-open')).toBeNull()
    act(() => root.unmount())

    root = createRoot(container)
    vi.mocked(listTenants).mockResolvedValue([company('a', 'Firma A', '1111111111')])
    await render()
    expect(by('invoice-export-open')?.textContent).toBe('Eksportuj faktury')
  })

  it('rejects a reversed period, a single date and no direction in the export dialog', async () => {
    await render()
    await act(async () => by('invoice-export-open')?.click())
    const confirm = () => act(async () => container.querySelector<HTMLElement>('[role="alertdialog"] .ui-button--primary')?.click())
    const alert = () => container.querySelector('[role="alertdialog"] [role="alert"]')?.textContent

    await type('invoice-export-to', '')
    await type('invoice-export-from', '2026-10-31')
    await confirm()
    expect(alert()).toBe('Podaj obie daty albo zostaw obie puste, aby pobrać wszystkie faktury.')

    await type('invoice-export-to', '2026-10-01')
    await confirm()
    expect(alert()).toBe('Data „od” nie może być późniejsza niż data „do”.')

    await type('invoice-export-from', '2026-10-01')
    await type('invoice-export-to', '2026-10-31')
    await act(async () => by('invoice-export-sales')?.click())
    await act(async () => by('invoice-export-purchases')?.click())
    await confirm()
    expect(alert()).toBe('Wybierz co najmniej jeden rodzaj: Sprzedaż lub Zakup.')
    expect(exportInvoices).not.toHaveBeenCalled()
  })

  it('downloads the export ZIP under the server file name', async () => {
    const blob = new Blob(['zip'])
    vi.mocked(exportInvoices).mockResolvedValue({ blob, fileName: 'OpenKSeF_1111111111_2026-10-01_2026-10-31.zip' })
    await render()
    await act(async () => by('invoice-export-open')?.click())
    await type('invoice-export-from', '2026-10-01')
    await type('invoice-export-to', '2026-10-31')
    await act(async () => by('invoice-export-purchases')?.click())
    await act(async () => container.querySelector<HTMLElement>('[role="alertdialog"] .ui-button--primary')?.click())
    await settle()

    expect(exportInvoices).toHaveBeenCalledExactlyOnceWith('a', { from: '2026-10-01', to: '2026-10-31', sales: true, purchases: false })
    expect(downloadFile).toHaveBeenCalledExactlyOnceWith(blob, 'OpenKSeF_1111111111_2026-10-01_2026-10-31.zip', 'application/zip')
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it('exports everything when both dates are empty and shows a 400 message as is', async () => {
    vi.mocked(exportInvoices).mockRejectedValue(
      await normalizeError(new Response(JSON.stringify({ error: 'Zły okres.' }), { status: 400, headers: { 'Content-Type': 'application/json' } })),
    )
    await render()
    await act(async () => by('invoice-export-open')?.click())
    await type('invoice-export-from', '')
    await type('invoice-export-to', '')
    await act(async () => container.querySelector<HTMLElement>('[role="alertdialog"] .ui-button--primary')?.click())
    await settle()

    expect(exportInvoices).toHaveBeenCalledExactlyOnceWith('a', { from: undefined, to: undefined, sales: true, purchases: true })
    expect(toast.error).toHaveBeenCalledWith('Zły okres.')
  })

  it('opens the export dialog on the previous month in local time', async () => {
    await render()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 26, 9, 0))
    await act(async () => by('invoice-export-open')?.click())
    expect((by('invoice-export-from') as HTMLInputElement).value).toBe('2026-10-01')
    expect((by('invoice-export-to') as HTMLInputElement).value).toBe('2026-10-31')

    await act(async () => [...container.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find((button) => button.textContent === 'Anuluj')?.click())
    vi.setSystemTime(new Date(2027, 0, 3, 9, 0))
    await act(async () => by('invoice-export-open')?.click())
    expect((by('invoice-export-from') as HTMLInputElement).value).toBe('2026-12-01')
    expect((by('invoice-export-to') as HTMLInputElement).value).toBe('2026-12-31')
  })

  it('shows Historia zmian only with members.manage', async () => {
    await render()
    expect(by('company-history')?.querySelector('h2')?.textContent).toBe('Historia zmian')
    expect(listHistory).toHaveBeenCalledWith('a', undefined)
    act(() => root.unmount())

    vi.mocked(listHistory).mockClear()
    root = createRoot(container)
    vi.mocked(listTenants).mockResolvedValue([{ ...company('a', 'Firma A', '1111111111'), role: 'Accountant', permissions: ['invoices.read', 'invoices.export', 'invoices.markPaid'] }])
    await render()
    expect(by('company-history')).toBeNull()
    expect(listHistory).not.toHaveBeenCalled()
  })
})
