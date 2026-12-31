import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react'
import { useBlocker, useParams } from 'react-router-dom'

import { getStockCount, updateStockCount, updateStockCountRow } from '@/api/endpoints/stockCounts'
import { ApiError, readValidationEnvelope } from '@/api/errors'
import type { StockCountResponse } from '@/api/types'
import { getAccessToken } from '@/auth/accessToken'
import { useAuth } from '@/auth/useAuth'
import { useCompany } from '@/company/useCompany'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ErrorBanner } from '@/components/ErrorBanner'
import { Icon } from '@/components/Icon'
import '@/components/invoicing/invoicing.css'
import { Skeleton } from '@/components/Skeleton'
import { BackLink } from '@/stockcount/BackLink'
import { CountScreen } from '@/stockcount/CountScreen'
import { NewCount } from '@/stockcount/NewCount'
import { COUNT_ROW, RowSaver, type Change, type LostEntry, type Unsent } from '@/stockcount/RowSaver'
import '@/stockcount/stockcount.css'

const LOADING_COLUMNS = ['Nazwa', 'Kupiono', 'Na stanie', 'Cena', 'Wartość'].map((label) => ({ label }))

export function StockCountPage(): ReactElement {
  const { id } = useParams()
  const { tenantId } = useCompany()
  if (!tenantId) return <Skeleton variant="table" columns={LOADING_COLUMNS} label="Wczytywanie remanentu…" />
  return id ? <ExistingCount key={`${tenantId}:${id}`} tenantId={tenantId} id={id} /> : <NewCount key={tenantId} tenantId={tenantId} />
}

function lostText({ name, field, text, closed }: LostEntry): string {
  const what = `${name || 'Nowa pozycja'}, wpisano ${text || 'puste pole'}`
  if (closed) return `Remanent został w międzyczasie zamknięty. Nie zapisano: ${what}.`
  return `Tej pozycji nie ma już na liście: ${what}. Sprawdź listę i wpisz ${field === 'quantity' ? 'ilość' : 'zmianę'} ponownie.`
}

function ExistingCount({ tenantId, id }: { tenantId: string; id: string }): ReactElement {
  const queryClient = useQueryClient()
  const { setSwitchGuard } = useCompany()
  const queryKey = ['stock-count', tenantId, id]
  const queryFn = () => getStockCount(tenantId, id)
  const { data: count, error, refetch } = useQuery({ queryKey, queryFn, staleTime: Infinity, gcTime: 0, refetchOnReconnect: false })

  const [saver] = useState(() => {
    async function send({ rowId, field, value }: Change): Promise<void> {
      try {
        if (rowId === COUNT_ROW) {
          const { companyName } = await updateStockCount(tenantId, id, { [field]: value })
          queryClient.setQueryData<StockCountResponse>(queryKey, (current) => current && { ...current, companyName })
          return
        }
        const saved = await updateStockCountRow(tenantId, id, rowId, { [field]: value })
        queryClient.setQueryData<StockCountResponse>(queryKey, (current) => current && { ...current, rows: current.rows.map((row) => (row.id === rowId ? saved : row)) })
      } catch (failure) {
        const reason = (await readValidationEnvelope(failure))?.errors.map((issue) => issue.message).join(' ')
        throw reason ? new ApiError(reason, 400) : failure
      }
    }
    const created: RowSaver = new RowSaver(send, () => {
      created.hold(reload).catch(() => undefined)
    })
    async function reload(): Promise<StockCountResponse> {
      const fresh = await queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 })
      created.keepRows(new Set(fresh.rows.map((row) => row.id)), fresh.status === 'Closed')
      return fresh
    }
    return Object.assign(created, { reload })
  })
  const state = useSyncExternalStore(saver.subscribe, saver.getState)
  const { user } = useAuth()
  const [unsentKey] = useState(`openksef.stock-count.${user?.profile.sub}.${tenantId}.${id}`)

  useEffect(() => {
    const unsent = count && sessionStorage.getItem(unsentKey)
    if (!unsent) return
    sessionStorage.removeItem(unsentKey)
    saver.resume(JSON.parse(unsent) as Unsent)
    saver.keepRows(new Set(count.rows.map((row) => row.id)), count.status === 'Closed')
  }, [count, saver, unsentKey])

  useEffect(() => {
    saver.start()
    const warn = (event: BeforeUnloadEvent): void => {
      if (saver.dirty) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    setSwitchGuard({
      get dirty() {
        return saver.dirty
      },
      busy: false,
      environment: null,
      save: async () => {
        if (!(await saver.settle())) throw new Error('Nie zapisano wszystkich zmian')
      },
    })
    return () => {
      saver.stop()
      // The end of the session unmounts the page without a question; the rows are sent after the next login.
      if (saver.dirty && !getAccessToken()) sessionStorage.setItem(unsentKey, JSON.stringify(saver.unsent()))
      window.removeEventListener('beforeunload', warn)
      setSwitchGuard(null)
    }
  }, [saver, setSwitchGuard, unsentKey])

  const blocker = useBlocker(
    ({ currentLocation, nextLocation, historyAction }) =>
      saver.dirty &&
      currentLocation.pathname !== nextLocation.pathname &&
      (historyAction === 'POP' || !(nextLocation.state as { companySwitch?: boolean } | null)?.companySwitch),
  )
  const blocked = blocker.state === 'blocked'
  useEffect(() => {
    if (blocked && document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
  }, [blocked])
  useEffect(() => {
    if (blocker.state === 'blocked' && !saver.dirty) blocker.proceed()
  }, [blocker, saver, state])

  const missing = error instanceof ApiError && error.status === 404

  return (
    <section>
      {state.lost.length ? (
        <div className="inv-alert inv-alert--warning rem-lost" role="alert" data-testid="stock-count-lost">
          <ul>
            {state.lost.map((entry, index) => (
              <li key={index}>{lostText(entry)}</li>
            ))}
          </ul>
          <button type="button" className="ui-button ui-button--outline ui-button--sm" onClick={() => saver.dismissLost()}>
            <Icon name="x" /> Zamknij komunikat
          </button>
        </div>
      ) : null}
      {count && !missing ? (
        <CountScreen key={count.status} tenantId={tenantId} count={count} saver={saver} saverState={state} reload={saver.reload} />
      ) : (
        <>
          <BackLink />
          {error ? (
            <ErrorBanner message={missing ? 'Nie znaleziono tego remanentu.' : 'Nie udało się wczytać remanentu.'} onRetry={missing ? undefined : () => void refetch()} />
          ) : (
            <Skeleton variant="table" columns={LOADING_COLUMNS} label="Wczytywanie remanentu…" />
          )}
        </>
      )}
      <ConfirmDialog
        open={blocked && !state.saving}
        title="Opuścić remanent?"
        message="Masz niezapisane zmiany. Po wyjściu z tej strony przepadną."
        confirmLabel="Opuść bez zapisu"
        cancelLabel="Zostań"
        variant="danger"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </section>
  )
}
