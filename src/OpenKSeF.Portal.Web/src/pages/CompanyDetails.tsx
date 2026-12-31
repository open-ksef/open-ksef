import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent, type ReactElement } from 'react'
import toast from 'react-hot-toast'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { exportInvoices } from '@/api/endpoints/invoices'
import { listIssuedFeed } from '@/api/endpoints/issuedInvoices'
import { listStockCounts } from '@/api/endpoints/stockCounts'
import { createTenant, deleteTenant, listMembers, updateTenant } from '@/api/endpoints/tenants'
import { ApiError, readFieldError } from '@/api/errors'
import type { StockCountListItemResponse, TenantResponse } from '@/api/types'
import { ClaimCompanyForm } from '@/company/ClaimCompanyForm'
import { CompanyBox } from '@/company/CompanyBox'
import { CompanyHistory } from '@/company/CompanyHistory'
import { can, MANAGERS_ONLY } from '@/company/CompanyContext'
import { useCompany } from '@/company/useCompany'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Skeleton } from '@/components/Skeleton'
import { formatDate, formatWarsawDate } from '@/invoicing/format'
import { nipError } from '@/invoicing/nip'
import { downloadFile } from '@/invoicing/status'
import { notifyMutationError, notifyMutationSuccess } from '@/notifications'

const EMAIL_ERROR = 'Adres e-mail do powiadomień jest nieprawidłowy'
const isBadEmail = (email: string): boolean => Boolean(email) && !/^\S+@\S+\.\S+$/.test(email)

function issuedInvoicesNotice(count: number | undefined, countFailed: boolean): string {
  if (count === 0) {
    return 'Firma nie ma wystawionych faktur ani szkiców.'
  }

  const refusal = 'Firmy nie usuniemy, jeśli faktury wystawione w OpenKSeF są w trakcie wysyłki do KSeF lub zostały przyjęte przez produkcyjny KSeF. Faktury spoza OpenKSeF usuniemy tylko z tej aplikacji: w KSeF zostają.'
  if (count !== undefined) {
    return `Usuniemy też wystawione faktury i szkice tej firmy (liczba: ${count}). Nie będzie można ich przywrócić. ${refusal}`
  }

  const check = countFailed ? 'Nie udało się sprawdzić liczby wystawionych faktur i szkiców.' : 'Sprawdzamy liczbę wystawionych faktur i szkiców.'
  return `${check} Jeśli firma je ma, też je usuniemy i nie będzie można ich przywrócić. ${refusal}`
}

const DATES_SHOWN = 5

function stockCountsNotice(counts: StockCountListItemResponse[]): string {
  const dates = counts.slice(0, DATES_SHOWN).map((count) => formatDate(count.countDate)).join(', ')
  const older = counts.length > DATES_SHOWN ? ` i ${counts.length - DATES_SHOWN} starszych` : ''
  return `Usuniemy też remanenty: ${counts.length} (${dates}${older}). Zachowaj podpisane wydruki.`
}

export function CompanyDetailsPage(): ReactElement {
  const { company } = useCompany()
  const [searchParams, setSearchParams] = useSearchParams()
  const adding = searchParams.get('add') === '1'

  const closeAdd = (): void => {
    const next = new URLSearchParams(searchParams)
    next.delete('add')
    setSearchParams(next, { replace: true })
  }

  return (
    <>
      {company ? <DetailsTab key={company.id} company={company} /> : <Skeleton lines={6} />}
      {adding ? <AddCompanyDialog onClose={closeAdd} /> : null}
    </>
  )
}

function DetailsTab({ company }: { company: TenantResponse }): ReactElement {
  const queryClient = useQueryClient()
  const { setSwitchGuard } = useCompany()
  const [displayName, setDisplayName] = useState(company.displayName ?? '')
  const [email, setEmail] = useState(company.notificationEmail ?? '')
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const editable = can(company, 'tenant.edit')
  const deletable = can(company, 'tenant.delete')

  const countQuery = useQuery({
    queryKey: ['tenant-delete-count', company.id],
    queryFn: () => listIssuedFeed(company.id, { pageSize: 1 }),
    enabled: deleteOpen,
    retry: false,
    gcTime: 0,
  })

  const stockCountsQuery = useQuery({
    queryKey: ['stock-counts', company.id],
    queryFn: () => listStockCounts(company.id),
    enabled: deleteOpen,
    retry: false,
    staleTime: 0,
  })

  const membersQuery = useQuery({
    queryKey: ['tenant-members', company.id],
    queryFn: () => listMembers(company.id),
    enabled: deleteOpen,
    retry: false,
  })
  const otherMembers = membersQuery.data ? membersQuery.data.length - 1 : 0

  const update = useMutation({
    mutationFn: () => updateTenant(company.id, { displayName: displayName || null, notificationEmail: email || null }),
    onSuccess: async () => {
      notifyMutationSuccess('updated', 'Tenant')
      await queryClient.invalidateQueries({ queryKey: ['tenants'] })
    },
    onError: async (error) => {
      const nameError = await readFieldError(error, 'DisplayName')
      if (nameError) setFormError(nameError)
      else notifyMutationError('update', 'Tenant', error)
    },
  })

  const remove = useMutation({
    mutationFn: () => deleteTenant(company.id),
    onSuccess: () => notifyMutationSuccess('deleted', 'Tenant'),
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(error.message, { duration: 10_000 })
        return
      }
      notifyMutationError('delete', 'Tenant', error instanceof ApiError && error.status === 404 ? 'Firma już nie istnieje.' : error)
    },
    onSettled: () => {
      setDeleteOpen(false)
      void queryClient.invalidateQueries()
    },
  })

  const dirty = displayName !== (company.displayName ?? '') || email !== (company.notificationEmail ?? '')

  useEffect(() => {
    setSwitchGuard({
      dirty,
      busy: update.isPending || remove.isPending,
      environment: null,
      save: async () => {
        if (isBadEmail(email)) {
          setFormError(EMAIL_ERROR)
          throw new Error(EMAIL_ERROR)
        }
        await update.mutateAsync()
      },
    })
    return () => setSwitchGuard(null)
  })

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    setFormError(isBadEmail(email) ? EMAIL_ERROR : null)
    if (!isBadEmail(email)) update.mutate()
  }

  return (
    <div className="company-grid">
      <section className="ui-card" aria-labelledby="company-details-title">
        <h2 id="company-details-title">Dane firmy</h2>
        <form onSubmit={onSubmit} noValidate>
          {editable ? null : (
            <p className="company-muted" data-testid="company-readonly">
              {MANAGERS_ONLY}
            </p>
          )}
          <fieldset disabled={!editable} style={{ display: 'contents' }}>
            <div className="ui-form-group">
              <label htmlFor="company-nip">NIP</label>
              <input id="company-nip" className="mono nip-input" type="text" value={company.nip} readOnly />
            </div>
            <div className="ui-form-group">
              <label htmlFor="company-display-name">Nazwa wyświetlana</label>
              <input
                id="company-display-name"
                data-testid="company-display-name"
                type="text"
                maxLength={200}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </div>
            <div className="ui-form-group">
              <label htmlFor="company-email">E-mail do powiadomień</label>
              <input
                id="company-email"
                aria-describedby="company-email-hint"
                data-testid="company-notification-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <span className="ui-form-hint" id="company-email-hint">E-mail wysyłamy tylko wtedy, gdy administrator serwera skonfigurował pocztę.</span>
            </div>
            <p className="ui-form-hint">Data dodania: {formatWarsawDate(company.createdAt)}</p>
            {formError ? (
              <div className="ui-form-error" role="alert">
                {formError}
              </div>
            ) : null}
            {editable ? (
              <Button type="submit" data-testid="company-save" disabled={update.isPending}>
                {update.isPending ? 'Zapisywanie…' : 'Zapisz firmę'}
              </Button>
            ) : null}
          </fieldset>
        </form>
      </section>

      {can(company, 'invoices.export') ? <ExportSection company={company} /> : null}

      {can(company, 'members.manage') ? <CompanyHistory tenantId={company.id} /> : null}

      {deletable ? (
        <section className="ui-card ui-card--danger" aria-labelledby="company-danger-title">
          <h2 id="company-danger-title">Działania ryzykowne</h2>
          <ul className="danger-list">
            <li>
              <span>
                <b>Usuń firmę</b>
                <span>Operacja nieodwracalna. Usuwa token, faktury otrzymane i wystawione oraz dane do faktur.</span>
              </span>
              <button
                type="button"
                className="ui-button ui-button--danger-outline ui-button--md"
                data-testid="tenant-delete-button"
                onClick={() => setDeleteOpen(true)}
              >
                Usuń firmę
              </button>
            </li>
          </ul>
        </section>
      ) : null}

      <ConfirmDialog
        open={deleteOpen}
        title="Usunąć firmę?"
        message="Ta operacja jest nieodwracalna. Usuniemy token KSeF, faktury otrzymane z oznaczeniami opłacenia, dane do faktur z rachunkiem bankowym i dane synchronizacji. Po ponownym dodaniu firmy numeracja zacznie się od 1."
        confirmLabel="Usuń firmę"
        variant="danger"
        isPending={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setDeleteOpen(false)}
      >
        <CompanyBox caption="Firma" company={company} />
        <p className="company-notice" data-testid="tenant-delete-invoices" role="status">
          {issuedInvoicesNotice(countQuery.data?.totalCount, countQuery.isError)}
        </p>
        {stockCountsQuery.data?.length !== 0 ? (
          <p className="company-notice" data-testid="tenant-delete-stock-counts" role="status">
            {stockCountsQuery.data ? stockCountsNotice(stockCountsQuery.data) : 'Jeśli firma ma remanenty, też je usuniemy. Zachowaj podpisane wydruki.'}
          </p>
        ) : null}
        {otherMembers > 0 ? (
          <p className="company-notice" data-testid="tenant-delete-members" role="status">
            Dostęp do firmy stracą też inne osoby (liczba: {otherMembers}).
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  )
}

function exportError(from: string, to: string, sales: boolean, purchases: boolean): string | null {
  if (Boolean(from) !== Boolean(to)) return 'Podaj obie daty albo zostaw obie puste, aby pobrać wszystkie faktury.'
  if (from > to) return 'Data „od” nie może być późniejsza niż data „do”.'
  if (!sales && !purchases) return 'Wybierz co najmniej jeden rodzaj: Sprzedaż lub Zakup.'
  return null
}

const isoDate = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function ExportSection({ company }: { company: TenantResponse }): ReactElement {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sales, setSales] = useState(true)
  const [purchases, setPurchases] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)

  const download = useMutation({
    mutationFn: () => exportInvoices(company.id, { from: from || undefined, to: to || undefined, sales, purchases }),
    onSuccess: ({ blob, fileName }) => {
      downloadFile(blob, fileName ?? `OpenKSeF_${company.nip}.zip`, 'application/zip')
      setOpen(false)
    },
    onError: (error) => {
      toast.error(error instanceof ApiError && error.status === 400 ? error.message : 'Nie udało się pobrać eksportu faktur.')
    },
  })

  function onConfirm(): void {
    const error = exportError(from, to, sales, purchases)
    setFormError(error)
    if (!error) download.mutate()
  }

  return (
    <section className="ui-card" aria-labelledby="company-export-title">
      <h2 id="company-export-title">Eksport faktur</h2>
      <p className="company-muted">Plik ZIP z XML faktur sprzedaży i zakupu, UPO oraz indeksem CSV.</p>
      <Button
        variant="outline"
        data-testid="invoice-export-open"
        onClick={() => {
          const now = new Date()
          setFrom(isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)))
          setTo(isoDate(new Date(now.getFullYear(), now.getMonth(), 0)))
          setOpen(true)
        }}
      >
        Eksportuj faktury
      </Button>
      <ConfirmDialog
        open={open}
        title="Eksport faktur"
        message="Okres według daty wystawienia, włącznie. Domyślnie poprzedni miesiąc. Wyczyść obie daty, aby pobrać wszystkie faktury."
        confirmLabel="Pobierz ZIP"
        pendingLabel="Przygotowujemy plik…"
        isPending={download.isPending}
        onConfirm={onConfirm}
        onCancel={() => {
          setFormError(null)
          setOpen(false)
        }}
      >
        <div className="ui-form-group">
          <label htmlFor="invoice-export-from">Od</label>
          <input id="invoice-export-from" data-testid="invoice-export-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} data-autofocus />
        </div>
        <div className="ui-form-group">
          <label htmlFor="invoice-export-to">Do</label>
          <input id="invoice-export-to" data-testid="invoice-export-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
        <fieldset className="company-method">
          <legend>Faktury</legend>
          <label className="inv-check">
            <input type="checkbox" data-testid="invoice-export-sales" checked={sales} onChange={(event) => setSales(event.target.checked)} />
            Sprzedaż
          </label>
          <label className="inv-check">
            <input type="checkbox" data-testid="invoice-export-purchases" checked={purchases} onChange={(event) => setPurchases(event.target.checked)} />
            Zakup
          </label>
        </fieldset>
        {formError ? (
          <div className="ui-form-error" role="alert">
            {formError}
          </div>
        ) : null}
      </ConfirmDialog>
    </section>
  )
}

function AddCompanyDialog({ onClose }: { onClose: () => void }): ReactElement {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [nip, setNip] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [claiming, setClaiming] = useState(false)

  useEffect(() => {
    if (claiming) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, claiming])

  const create = useMutation({
    mutationFn: createTenant,
    onSuccess: async (created) => {
      notifyMutationSuccess('created', 'Tenant')
      await queryClient.invalidateQueries({ queryKey: ['tenants'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      await queryClient.invalidateQueries({ queryKey: ['credentials'] })
      void navigate(`/company/token?tenantId=${encodeURIComponent(created.id)}`)
    },
    onError: async (error) => {
      const nameError = await readFieldError(error, 'DisplayName')
      if (nameError) setFormError(nameError)
      else if (error instanceof ApiError && error.status === 409) {
        setFormError(error.message)
        setConflict(true)
      }
      else notifyMutationError('create', 'Tenant', error)
    },
  })

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const error = nipError(nip) ?? (isBadEmail(email) ? EMAIL_ERROR : null)
    setFormError(error)
    setConflict(false)
    if (!error) create.mutate({ nip, displayName: displayName || null, notificationEmail: email || null })
  }

  if (claiming) return <ClaimCompanyForm initialNip={nip} onCancel={() => setClaiming(false)} />

  return (
    <div
      className="ui-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <form className="ui-modal" role="dialog" aria-modal="true" aria-labelledby="add-company-title" onSubmit={onSubmit} noValidate>
        <div className="ui-modal-header">
          <h2 className="ui-modal-title" id="add-company-title">
            Dodaj firmę
          </h2>
        </div>
        <div className="ui-modal-body">
          <div className="ui-form-group">
            <label htmlFor="tenant-form-nip">NIP</label>
            <input
              id="tenant-form-nip"
              data-testid="tenant-form-nip"
              className="mono nip-input"
              type="text"
              inputMode="numeric"
              maxLength={10}
              autoFocus
              value={nip}
              onChange={(event) => setNip(event.target.value)}
            />
          </div>
          <div className="ui-form-group">
            <label htmlFor="tenant-form-display-name">Nazwa wyświetlana</label>
            <input
              id="tenant-form-display-name"
              data-testid="tenant-form-display-name"
              type="text"
              maxLength={200}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </div>
          <div className="ui-form-group">
            <label htmlFor="tenant-form-notification-email">E-mail do powiadomień</label>
            <input
              id="tenant-form-notification-email"
              aria-describedby="tenant-form-notification-email-hint"
              data-testid="tenant-form-notification-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <span className="ui-form-hint" id="tenant-form-notification-email-hint">E-mail wysyłamy tylko wtedy, gdy administrator serwera skonfigurował pocztę.</span>
          </div>
          {formError ? (
            <div className="ui-form-error" role="alert">
              {formError}
            </div>
          ) : null}
        </div>
        <div className="ui-modal-footer">
          <Button variant="outline" onClick={onClose}>
            Anuluj
          </Button>
          {conflict ? (
            <Button variant="secondary" data-testid="tenant-form-claim" onClick={() => setClaiming(true)}>
              Przejmij firmę
            </Button>
          ) : null}
          <Button type="submit" data-testid="tenant-form-submit" disabled={create.isPending}>
            {create.isPending ? 'Zapisywanie…' : 'Zapisz firmę'}
          </Button>
        </div>
      </form>
    </div>
  )
}
