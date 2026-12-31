import { useQueryClient } from '@tanstack/react-query'
import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { flushSync } from 'react-dom'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'

import { closeStockCount, deleteStockCount, loadStockCount, markStockCountRowsGone, reopenStockCount, updateStockCount } from '@/api/endpoints/stockCounts'
import { ApiError, readErrorCode } from '@/api/errors'
import type { PriceBasis, StockCountResponse, StockCountRowResponse } from '@/api/types'
import { can } from '@/company/CompanyContext'
import { useCompany } from '@/company/useCompany'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { ErrorBanner } from '@/components/ErrorBanner'
import { Icon } from '@/components/Icon'
import { addDaysIso, formatAmount, formatDate, polishPlural } from '@/invoicing/format'
import { downloadFile } from '@/invoicing/status'
import { AddRowForm } from './AddRowForm'
import { BackLink } from './BackLink'
import { CountTable } from './CountTable'
import { Field } from './Field'
import { focusCell, SEARCH_ID } from './focus'
import { LoadBar } from './LoadBar'
import { Notices } from './Notices'
import { basisLabel, gapsOf, matchingIds, NO_FILTERS, parseText, plainText, sortRows, stateOf, totalOf, validDays, withEdits, type Filters, type Gaps } from './rows'
import { COUNT_ROW, type RowSaver, type SaverState } from './RowSaver'
import { renderStockCountPdf } from './stockCountPrint'

const COMPANY_ID = 'stock-count-company'
const CLOSE_GAPS = ['REM-PRICE-MISSING', 'REM-UNIT-MISSING', 'REM-COMPANY-MISSING']
const STATES: [Filters['state'], string][] = [
  ['all', 'Wszystkie'],
  ['unmarked', 'Nieoznaczone'],
  ['in', 'Na stanie'],
  ['gone', 'Poszło'],
]
const KEYS: [string[], string][] = [
  [['Enter'], 'zapisz, następny wiersz'],
  [['Shift', 'Enter'], 'poprzedni'],
  [['0'], 'poszło'],
  [['C'], 'całość'],
  [['E'], 'szczegóły i cena'],
  [['/'], 'szukaj'],
  [['Esc'], 'cofnij wpis'],
]
const parseCompany = parseText('Wpisz nazwę firmy')
const positions = (count: number): string => `${count} ${polishPlural(count, ['pozycja', 'pozycje', 'pozycji'])}`

type Dialog = { kind: 'bulk' | 'reopen' | 'delete' } | { kind: 'gaps'; gaps: Gaps } | { kind: 'close'; count: StockCountResponse }
type Work = 'load' | 'basis' | 'bulk' | 'check' | 'close' | 'reopen' | 'delete' | 'print'

interface CountScreenProps {
  tenantId: string
  count: StockCountResponse
  saver: RowSaver
  saverState: SaverState
  reload: () => Promise<StockCountResponse>
}

export function CountScreen({ tenantId, count, saver, saverState, reload }: CountScreenProps): ReactElement {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { company } = useCompany()
  const closed = count.status === 'Closed'
  const mayClose = can(company, 'stockCounts.close')
  const mayEdit = can(company, 'stockCounts.edit')
  const label = basisLabel(count.priceBasis)
  const date = formatDate(count.countDate)

  const [filters, setFilters] = useState<Filters>(closed ? { ...NO_FILTERS, state: 'in' } : NO_FILTERS)
  const [visible, setVisible] = useState(() => matchingIds(count.rows, filters))
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set())
  const [days, setDays] = useState(count.days)
  const [adding, setAdding] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [work, setWork] = useState<Work | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const listRef = useRef<HTMLElement>(null)

  const sorted = useMemo(() => sortRows(count.rows), [count.rows])
  const rows = useMemo(() => sorted.map((row) => withEdits(row, saverState.rows.get(row.id))), [sorted, saverState.rows])
  const shown = useMemo(() => (visible ? rows.filter((row) => visible.has(row.id)) : rows), [rows, visible])
  const suppliers = useMemo(() => [...new Set(count.rows.map((row) => row.supplierName).filter((name) => name !== null))].sort((a, b) => a.localeCompare(b, 'pl')), [count.rows])
  const unmarked = rows.filter((row) => stateOf(row) === 'unmarked').length
  const inStock = rows.filter((row) => stateOf(row) === 'in').length
  const toMark = shown.filter((row) => stateOf(row) === 'unmarked')
  const blocked = work !== null || saverState.unsaved > 0

  useEffect(() => {
    if (closed || window.innerWidth <= 820) return
    const first = [...(listRef.current?.querySelectorAll<HTMLInputElement>('[data-cell="quantity"]') ?? [])].find((input) => !input.value)
    focusCell(first?.closest('tr'), 'quantity')
  }, [closed])

  const toggleRow = useCallback((rowId: string) => {
    setOpenRows((current) => {
      const next = new Set(current)
      if (!next.delete(rowId)) next.add(rowId)
      return next
    })
  }, [])

  function applyFilters(next: Filters, source: StockCountRowResponse[] = rows): void {
    setFilters(next)
    setVisible(matchingIds(source, next))
  }

  function searchFor(text: string): void {
    const next = { ...filters, text }
    setFilters(next)
    startTransition(() => setVisible(matchingIds(rows, next)))
  }

  function adopt(fresh: StockCountResponse): void {
    queryClient.setQueryData(['stock-count', tenantId, count.id], fresh)
    saver.keepRows(new Set(fresh.rows.map((row) => row.id)), fresh.status === 'Closed')
    applyFilters(filters, fresh.rows)
  }

  async function run(kind: Work, failed: string, action: () => Promise<unknown>): Promise<void> {
    if (work) return
    setWork(kind)
    setFailure(null)
    try {
      let started = false
      await saver.exclusive(() => {
        started = true
        return action()
      })
      if (!started) setDialog(null)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 409 || error.status === 404)) void saver.hold(reload).catch(() => undefined)
      const reason = error instanceof ApiError && [403, 409, 429].includes(error.status) ? ` ${error.message}` : ''
      setFailure(`${failed}${reason}`)
    } finally {
      setWork(null)
    }
  }

  const load = () =>
    run('load', 'Nie udało się wczytać zakupów. Twoje oznaczenia są bez zmian.', async () => {
      adopt(await loadStockCount(tenantId, count.id, days))
      void queryClient.invalidateQueries({ queryKey: ['stock-count-notices', tenantId, count.id] })
      void queryClient.invalidateQueries({ queryKey: ['stock-count-purchases', tenantId, count.id] })
      toast.success('Wczytano zakupy. Oznaczone pozycje są bez zmian.')
    })

  const changeBasis = (priceBasis: PriceBasis) =>
    run('basis', 'Nie udało się przeliczyć cen.', async () => {
      adopt(await updateStockCount(tenantId, count.id, { priceBasis }))
      void queryClient.invalidateQueries({ queryKey: ['stock-count-purchases', tenantId, count.id] })
      toast.success('Przeliczono ceny. Ceny wpisane ręcznie są bez zmian.')
    })

  const markGone = () =>
    run('bulk', 'Nie udało się oznaczyć pozycji.', async () => {
      try {
        await markStockCountRowsGone(
          tenantId,
          count.id,
          toMark.map((row) => row.id),
        )
        await reload()
      } finally {
        setDialog(null)
      }
    })

  const checkClose = () =>
    run('check', 'Nie udało się sprawdzić remanentu przed zamknięciem.', async () => {
      const fresh = await reload()
      if (fresh.status === 'Closed') return
      const gaps = gapsOf(fresh)
      setDialog(gaps ? { kind: 'gaps', gaps } : { kind: 'close', count: fresh })
    })

  const close = () =>
    run('close', 'Nie udało się zamknąć remanentu.', async () => {
      try {
        const fresh = await closeStockCount(tenantId, count.id)
        setDialog(null)
        adopt(fresh)
      } catch (error) {
        setDialog(null)
        if (!CLOSE_GAPS.includes((await readErrorCode(error)) ?? '')) throw error
        const gaps = gapsOf(await reload())
        if (gaps) setDialog({ kind: 'gaps', gaps })
      }
    })

  const reopen = () =>
    run('reopen', 'Nie udało się otworzyć remanentu.', async () => {
      try {
        adopt(await reopenStockCount(tenantId, count.id))
      } finally {
        setDialog(null)
      }
    })

  async function remove(): Promise<void> {
    if (work) return
    setWork('delete')
    setFailure(null)
    try {
      await saver.hold(() => deleteStockCount(tenantId, count.id))
      saver.discardAll()
      toast.success('Usunięto szkic remanentu.')
      void navigate('/remanent')
    } catch (error) {
      setDialog(null)
      setWork(null)
      setFailure(`Nie udało się usunąć szkicu. ${error instanceof Error ? error.message : ''}`)
    }
  }

  const print = () =>
    run('print', 'Nie udało się przygotować wydruku.', async () => {
      const fresh = await reload()
      const draft = fresh.status === 'Draft'
      downloadFile(await renderStockCountPdf(fresh), `remanent_${fresh.countDate}${draft ? '_szkic' : ''}.pdf`, 'application/pdf')
    })

  function showGaps(gaps: Gaps): void {
    const rowsMissing = gaps.units + gaps.prices > 0
    flushSync(() => {
      setDialog(null)
      if (rowsMissing) applyFilters({ ...NO_FILTERS, incomplete: true })
    })
    if (!rowsMissing) document.getElementById(COMPANY_ID)?.focus()
    else {
      const cell = listRef.current?.querySelector<HTMLElement>('tr.is-in [data-cell="unit"], tr.is-in [data-cell="price"]')
      focusCell(cell?.closest('tr'), cell?.dataset.cell ?? '')
    }
  }

  function onAdded(row: StockCountRowResponse): void {
    queryClient.setQueryData<StockCountResponse>(['stock-count', tenantId, count.id], (current) => current && { ...current, rows: [...current.rows.filter((item) => item.id !== row.id), row] })
    setVisible((current) => current && new Set([...current, row.id]))
  }

  function closeForm(uncertain: boolean): void {
    setAdding(false)
    if (uncertain) void saver.hold(reload).catch(() => undefined)
  }

  const addButton = (
    <Button variant="outline" onClick={() => setAdding(true)}>
      <Icon name="plus" /> Dodaj pozycję
    </Button>
  )

  return (
    <>
      <header className="page-header received-head">
        <div className="rem-head">
          <BackLink />
          <h1>
            Remanent na {date}{' '}
            {closed ? (
              <span className="inv-badge inv-badge--success">
                <Icon name="lock" size={14} /> Zamknięty
              </span>
            ) : (
              <span className="inv-badge inv-badge--info">Szkic</span>
            )}
          </h1>
          <span className="rem-head-sub">
            {closed ? `Pozycji: ${inStock}. Ceny ${label}. Remanentu nie można zmieniać.` : `Wycenę zakończ do ${formatDate(addDaysIso(count.countDate, 14))}`}
          </span>
        </div>
        {!closed && mayClose ? (
          <Button variant="outline" className="ui-button--danger-outline" disabled={work !== null} onClick={() => setDialog({ kind: 'delete' })}>
            <Icon name="trash-2" /> Usuń szkic
          </Button>
        ) : null}
      </header>

      {closed ? null : (
        <>
          <LoadBar
            countDate={count.countDate}
            days={days}
            onDaysChange={setDays}
            basis={count.priceBasis}
            onBasisChange={(basis) => void changeBasis(basis)}
            disabled={blocked || !mayEdit}
          >
            <div className="ui-form-group">
              <label htmlFor={COMPANY_ID}>Nazwa firmy na wydruku</label>
              <Field
                saver={saver}
                rowId={COUNT_ROW}
                rowName="Nazwa firmy na wydruku"
                field="companyName"
                value={(saverState.rows.get(COUNT_ROW)?.patch.companyName as string | undefined) ?? count.companyName}
                edits={saverState.rows.get(COUNT_ROW)}
                parse={parseCompany}
                format={plainText}
                id={COMPANY_ID}
                className="rem-company"
                maxLength={512}
              />
            </div>
            <Button variant="outline" disabled={blocked || !validDays(days)} onClick={() => void load()}>
              {work === 'load' ? 'Wczytywanie…' : 'Wczytaj ponownie'}
            </Button>
          </LoadBar>
          <Notices tenantId={tenantId} countId={count.id} />
        </>
      )}

      {failure ? <ErrorBanner message={failure} /> : null}

      {count.rows.length === 0 ? (
        <>
          {adding ? (
            <AddRowForm tenantId={tenantId} countId={count.id} basis={count.priceBasis} disabled={work !== null} saver={saver} onAdded={onAdded} onClose={closeForm} />
          ) : null}
          <EmptyState
            icon="inbox"
            title="Brak zakupów w tym okresie"
            message={`W okresie ${formatDate(addDaysIso(count.countDate, -count.days))} – ${date} nie ma faktur otrzymanych z pozycjami. Wybierz dłuższy okres albo dodaj pozycje ręcznie.`}
            actions={closed || adding ? null : <div className="ui-empty-state__actions">{addButton}</div>}
          />
        </>
      ) : (
        <>
          {closed ? null : (
            <p className="rem-keys">
              {KEYS.map(([keys, text]) => (
                <span key={text}>
                  {keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}{' '}
                  {text}
                </span>
              ))}
            </p>
          )}
          <div className="rem-tools received-tools">
            <label htmlFor={SEARCH_ID} className="visually-hidden">
              Szukaj towaru lub dostawcy
            </label>
            <input
              id={SEARCH_ID}
              type="search"
              placeholder="Towar lub dostawca"
              value={filters.text}
              onFocus={(event) => event.target.select()}
              onChange={(event) => searchFor(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') searchFor('')
                if (event.key !== 'Enter') return
                event.preventDefault()
                flushSync(() => applyFilters(filters))
                focusCell(listRef.current?.querySelector('[data-cell="quantity"]')?.closest('tr'), 'quantity')
              }}
            />
            <div className="inv-chips" role="group" aria-label="Stan">
              {STATES.map(([state, text]) => (
                <button key={state} type="button" aria-pressed={filters.state === state} onClick={() => applyFilters({ ...filters, state })}>
                  {text}
                </button>
              ))}
            </div>
            <label htmlFor="stock-count-supplier" className="visually-hidden">
              Dostawca
            </label>
            <select id="stock-count-supplier" value={filters.supplier} onChange={(event) => applyFilters({ ...filters, supplier: event.target.value })}>
              <option value="">Wszyscy dostawcy</option>
              {suppliers.map((supplier) => (
                <option key={supplier}>{supplier}</option>
              ))}
            </select>
            {closed ? null : (
              <>
                <div className="inv-chips">
                  <button type="button" aria-pressed={filters.incomplete} onClick={() => applyFilters({ ...filters, incomplete: !filters.incomplete })}>
                    Bez ceny lub j.m.
                  </button>
                </div>
                <div className="rem-tools__end">
                  <Button variant="outline" disabled={blocked || toMark.length === 0} onClick={() => setDialog({ kind: 'bulk' })}>
                    Oznacz widoczne jako Poszło ({toMark.length})
                  </Button>
                  {addButton}
                </div>
              </>
            )}
          </div>
          {adding ? (
            <AddRowForm tenantId={tenantId} countId={count.id} basis={count.priceBasis} disabled={work !== null} saver={saver} onAdded={onAdded} onClose={closeForm} />
          ) : null}
          <section ref={listRef} className="received-list rem-list" aria-label="Pozycje remanentu">
            <CountTable
              countId={count.id}
              tenantId={tenantId}
              basis={count.priceBasis}
              closed={closed}
              rows={shown}
              allRows={rows}
              saver={saver}
              edits={saverState.rows}
              failing={saverState.failing}
              openRows={openRows}
              onToggle={toggleRow}
            />
            {shown.length === 0 ? (
              <EmptyState
                title="Brak pozycji dla tych filtrów"
                message={closed ? 'Zmień filtry.' : 'Zmień filtry albo dodaj pozycję ręcznie.'}
                action={{ label: 'Wyczyść filtry', onClick: () => applyFilters(NO_FILTERS) }}
              />
            ) : null}
          </section>
        </>
      )}

      <div className="rem-dock" data-testid="stock-count-dock">
        <span>
          Nieoznaczone: <b>{unmarked}</b> z {rows.length}
        </span>
        <span>
          Na stanie: <b>{inStock}</b>
        </span>
        <span>
          Poszło: <b>{rows.length - unmarked - inStock}</b>
        </span>
        <span className="rem-dock__total">
          Razem {label}: <b>{formatAmount(totalOf(rows))} zł</b>
        </span>
        {closed ? null : saverState.unsaved > 0 ? (
          <>
            <span className="rem-dock__save rem-dock__save--error" role="alert">
              <Icon name="circle-alert" /> Nie zapisano: {saverState.unsaved} {polishPlural(saverState.unsaved, ['zmiana', 'zmiany', 'zmian'])}
            </span>
            {saverState.failing ? (
              <Button variant="outline" size="sm" onClick={() => saver.retry()}>
                Spróbuj ponownie
              </Button>
            ) : null}
          </>
        ) : (
          <span className="rem-dock__save">{saverState.saving ? 'Zapisywanie…' : <><Icon name="check" /> Zapisano</>}</span>
        )}
        <div className="rem-dock__end">
          <Button variant={closed ? 'primary' : 'outline'} disabled={blocked} onClick={() => void print()}>
            <Icon name="printer" /> {work === 'print' ? 'Przygotowujemy…' : closed ? 'Drukuj' : 'Drukuj szkic'}
          </Button>
          {closed && mayClose ? (
            <Button variant="outline" disabled={work !== null} onClick={() => setDialog({ kind: 'reopen' })}>
              Otwórz ponownie
            </Button>
          ) : null}
          {!closed && mayClose ? (
            <Button disabled={blocked} onClick={() => void checkClose()}>
              Zamknij remanent
            </Button>
          ) : null}
          {!closed && !mayClose ? <span className="rem-head-sub">Zamknąć może właściciel, administrator lub księgowy.</span> : null}
        </div>
      </div>

      <CountDialog
        dialog={dialog}
        date={date}
        label={label}
        markCount={toMark.length}
        pending={work !== null}
        onCancel={() => setDialog(null)}
        onConfirm={(confirmed) => {
          if (confirmed.kind === 'gaps') showGaps(confirmed.gaps)
          else void { bulk: markGone, close, reopen, delete: remove }[confirmed.kind]()
        }}
      />
    </>
  )
}

interface CountDialogProps {
  dialog: Dialog | null
  date: string
  label: string
  markCount: number
  pending: boolean
  onCancel: () => void
  onConfirm: (dialog: Dialog) => void
}

function CountDialog({ dialog, date, label, markCount, pending, onCancel, onConfirm }: CountDialogProps): ReactElement | null {
  if (!dialog) return null
  const common = { open: true, isPending: pending, onCancel, onConfirm: () => onConfirm(dialog) }

  switch (dialog.kind) {
    case 'bulk':
      return (
        <ConfirmDialog
          {...common}
          title={`Oznaczyć ${markCount} ${polishPlural(markCount, ['pozycję', 'pozycje', 'pozycji'])} jako Poszło?`}
          message={`${markCount === 1 ? 'Zmieni się tylko nieoznaczona pozycja widoczna teraz na liście.' : 'Zmienią się tylko nieoznaczone pozycje widoczne teraz na liście.'} Pozycje już oznaczone zostają bez zmian.`}
          confirmLabel="Oznacz jako Poszło"
          pendingLabel="Oznaczanie…"
        />
      )
    case 'gaps':
      return (
        <ConfirmDialog {...common} title="Nie można zamknąć remanentu" message="Spis musi zawierać te dane. Uzupełnij:" confirmLabel="Pokaż braki" pendingLabel="Pokaż braki">
          <ul className="rem-gaps">
            {dialog.gaps.units ? <li>jednostka miary: {positions(dialog.gaps.units)}</li> : null}
            {dialog.gaps.prices ? <li>cena: {positions(dialog.gaps.prices)}</li> : null}
            {dialog.gaps.company ? <li>nazwa firmy na wydruku</li> : null}
          </ul>
        </ConfirmDialog>
      )
    case 'close': {
      const { itemCount, unmarkedCount, total } = dialog.count
      const unmarkedText = unmarkedCount
        ? `${unmarkedCount} ${polishPlural(unmarkedCount, ['pozycja nie jest oznaczona. Nie wejdzie do remanentu.', 'pozycje nie są oznaczone. Nie wejdą do remanentu.', 'pozycji nie jest oznaczonych. Nie wejdą do remanentu.'])}`
        : 'Wszystkie pozycje są oznaczone.'
      return (
        <ConfirmDialog
          {...common}
          title={`Zamknąć remanent na ${date}?`}
          message={`${unmarkedText}${itemCount === 0 ? ' Remanent nie ma pozycji na stanie. Wydruk będzie miał wartość 0,00 zł.' : ''}`}
          confirmLabel="Zamknij remanent"
          pendingLabel="Zamykanie…"
          cancelLabel="Wróć do spisu"
        >
          <dl className="inv-readonly rem-dialog-note">
            <dt>Pozycji na stanie</dt>
            <dd>{itemCount}</dd>
            <dt>Razem {label}</dt>
            <dd>{formatAmount(total)} zł</dd>
          </dl>
          <p className="inv-help rem-dialog-note">Po zamknięciu nowe faktury i korekty nie zmienią remanentu.</p>
        </ConfirmDialog>
      )
    }
    case 'reopen':
      return (
        <ConfirmDialog
          {...common}
          title="Otworzyć remanent ponownie?"
          message="Wróci do szkicu i będzie można go zmieniać. Jeśli masz podpisany wydruk, po zmianach wydrukuj i podpisz nowy."
          confirmLabel="Otwórz ponownie"
          pendingLabel="Otwieranie…"
        />
      )
    case 'delete':
      return (
        <ConfirmDialog
          {...common}
          title={`Usunąć szkic remanentu na ${date}?`}
          message="Usuniemy wszystkie oznaczenia i pozycje dodane ręcznie. Tego nie można cofnąć."
          confirmLabel="Usuń szkic"
          variant="danger"
        />
      )
  }
}
