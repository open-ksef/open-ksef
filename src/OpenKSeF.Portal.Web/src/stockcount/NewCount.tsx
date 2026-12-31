import { useMutation } from '@tanstack/react-query'
import { useState, type ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { createStockCount } from '@/api/endpoints/stockCounts'
import { readValidationEnvelope } from '@/api/errors'
import type { PriceBasis } from '@/api/types'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { ErrorBanner } from '@/components/ErrorBanner'
import { Icon } from '@/components/Icon'
import { Skeleton } from '@/components/Skeleton'
import { todayIso } from '@/invoicing/format'
import { BackLink } from './BackLink'
import { LoadBar } from './LoadBar'
import { validDays } from './rows'

const COLUMNS = ['Nazwa', 'Kupiono', 'Na stanie', 'Cena', 'Wartość'].map((label) => ({ label }))

export function NewCount({ tenantId }: { tenantId: string }): ReactElement {
  const navigate = useNavigate()
  const [countDate, setCountDate] = useState(() => todayIso())
  const [days, setDays] = useState(90)
  const [basis, setBasis] = useState<PriceBasis>('Net')
  const dateError = !countDate ? 'Podaj datę spisu' : countDate > todayIso() ? 'Data nie może być z przyszłości' : null

  const create = useMutation({
    mutationFn: async () => {
      try {
        return await createStockCount(tenantId, { countDate, days, priceBasis: basis })
      } catch (error) {
        const reason = (await readValidationEnvelope(error))?.errors.map((issue) => issue.message).join(' ')
        throw new Error(['Nie udało się wczytać zakupów. Szkic nie powstał.', reason].filter(Boolean).join(' '), { cause: error })
      }
    },
    onSuccess: (count) => navigate(`/remanent/${encodeURIComponent(count.id)}?tenantId=${encodeURIComponent(tenantId)}`, { replace: true }),
  })

  return (
    <section>
      <header className="page-header received-head">
        <div className="rem-head">
          <BackLink />
          <h1>Nowy remanent</h1>
        </div>
      </header>
      <LoadBar countDate={countDate} dateError={dateError} onDateChange={setCountDate} days={days} onDaysChange={setDays} basis={basis} onBasisChange={setBasis} disabled={create.isPending}>
        <Button data-testid="stock-count-create" disabled={create.isPending || dateError !== null || !validDays(days)} onClick={() => create.mutate()}>
          {create.isPending ? (
            <>
              <span className="inv-spinner" aria-hidden="true" /> Wczytywanie…
            </>
          ) : (
            <>
              <Icon name="download" /> Wczytaj zakupy
            </>
          )}
        </Button>
      </LoadBar>
      {create.isPending ? (
        <Skeleton variant="table" columns={COLUMNS} label="Wczytywanie zakupów…" />
      ) : create.error ? (
        <ErrorBanner message={create.error.message} onRetry={() => create.mutate()} />
      ) : (
        <EmptyState icon="clipboard-list" title="Tu pojawią się pozycje z faktur zakupu" message="Wybierz datę spisu i okres, potem kliknij Wczytaj zakupy. Szkic zapisze się sam." />
      )}
    </section>
  )
}
