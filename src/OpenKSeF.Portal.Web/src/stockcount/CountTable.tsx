import { useQuery } from '@tanstack/react-query'
import { memo, useId, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'

import { listStockCountPurchases } from '@/api/endpoints/stockCounts'
import type { PriceBasis, StockCountRowResponse } from '@/api/types'
import { Button } from '@/components/Button'
import { ErrorBanner } from '@/components/ErrorBanner'
import { Icon } from '@/components/Icon'
import { formatDate, formatDecimal } from '@/invoicing/format'
import { Field } from './Field'
import { focusCell, SEARCH_ID, stepCell } from './focus'
import type { RowEdits, RowSaver, SaverState } from './RowSaver'
import {
  basisLabel,
  boughtQuantity,
  countedByGroup,
  formatPrice,
  lacksPrice,
  lacksUnit,
  parseMarketPrice,
  parsePrice,
  parseQuantity,
  parseText,
  plainText,
  priceText,
  quantityText,
  stateOf,
} from './rows'

type ColumnKey = 'exp' | 'name' | 'bought' | 'qty' | 'act' | 'state' | 'price' | 'value' | 'notes' | 'vendor' | 'date'

const BREAKPOINTS = [820, 1240, 1500]
const NUMERIC: ColumnKey[] = ['bought', 'price', 'value']
const parseName = parseText('Wpisz nazwę')
const parseUnit = parseText('Wpisz jednostkę')
const parseOwner = parseText('Wpisz właściciela towaru')
const parseMissingUnit = (text: string) => (text.trim() ? parseUnit(text) : { value: null })

const onResize = (listener: () => void): (() => void) => {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

function useColumns(closed: boolean): ColumnKey[] {
  const size = useSyncExternalStore(onResize, () => BREAKPOINTS.filter((width) => window.innerWidth > width).length)
  const columns: (ColumnKey | false)[] = [
    'exp',
    'name',
    size !== 1 && 'bought',
    'qty',
    closed ? size > 1 && 'state' : 'act',
    'price',
    size > 0 && 'value',
    'notes',
    size > 2 && 'vendor',
    size > 2 && 'date',
  ]
  return columns.filter((column) => column !== false)
}

interface CountTableProps {
  countId: string
  tenantId: string
  basis: PriceBasis
  closed: boolean
  rows: StockCountRowResponse[]
  allRows: StockCountRowResponse[]
  saver: RowSaver
  edits: SaverState['rows']
  failing: boolean
  openRows: ReadonlySet<string>
  onToggle: (rowId: string) => void
}

export const CountTable = memo(function CountTable({ countId, tenantId, basis, closed, rows, allRows, saver, edits, failing, openRows, onToggle }: CountTableProps): ReactElement {
  const columns = useColumns(closed)
  const columnKey = columns.join()
  const groups = countedByGroup(allRows)
  const labels: Record<ColumnKey, ReactNode> = {
    exp: <span className="visually-hidden">Szczegóły</span>,
    name: 'Nazwa',
    bought: 'Kupiono',
    qty: 'Na stanie',
    act: 'Oznacz',
    state: 'Stan',
    price: `Cena ${basisLabel(basis)}`,
    value: 'Wartość',
    notes: 'Uwagi',
    vendor: 'Dostawca',
    date: 'Ost. zakup',
  }
  const seen = new Set<string>()
  const siblings = new Set(allRows.filter(({ groupKey }) => groupKey !== null && (seen.has(groupKey) || !seen.add(groupKey))).map((row) => row.id))

  return (
    <div className="ui-table-wrap">
      <table className="ui-table" data-testid="stock-count-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className={cellClass(column)}>
                {labels[column]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const group = row.groupKey === null ? undefined : groups.get(row.groupKey)
            const next = rows[index + 1]
            return (
              <CountRow
                key={row.id}
                countId={countId}
                tenantId={tenantId}
                basis={basis}
                closed={closed}
                columnKey={columnKey}
                row={row}
                edits={edits.get(row.id)}
                failing={failing && edits.has(row.id)}
                sibling={siblings.has(row.id)}
                siblingNext={next !== undefined && next.groupKey === row.groupKey && siblings.has(next.id)}
                shared={(group?.rows ?? 0) > 1}
                countedBeside={row.quantity === null ? (group?.quantity ?? 0) : 0}
                open={openRows.has(row.id)}
                saver={saver}
                onToggle={onToggle}
              />
            )
          })}
        </tbody>
      </table>
    </div>
  )
})

const cellClass = (column: ColumnKey): string => `rem-c-${column}${NUMERIC.includes(column) ? ' received-num' : ''}`

interface CountRowProps {
  countId: string
  tenantId: string
  basis: PriceBasis
  closed: boolean
  columnKey: string
  row: StockCountRowResponse
  edits: RowEdits | undefined
  failing: boolean
  sibling: boolean
  siblingNext: boolean
  shared: boolean
  countedBeside: number
  open: boolean
  saver: RowSaver
  onToggle: (rowId: string) => void
}

const STATE_BADGES = {
  in: <span className="inv-badge inv-badge--success">Na stanie</span>,
  gone: <span className="inv-badge inv-badge--neutral">Poszło</span>,
  unmarked: <span className="rem-sub">Nieoznaczone</span>,
}

const CountRow = memo(function CountRow(props: CountRowProps): ReactElement {
  const { closed, columnKey, row, edits, sibling, siblingNext, open, saver, onToggle } = props
  const priceId = useId()
  // A save or reload that fills the value in must not remove the inline field while the user types in it.
  const [focused, setFocused] = useState<string>()
  const columns = columnKey.split(',') as ColumnKey[]
  const state = stateOf(row)
  const bought = boughtQuantity(row)
  const unit = row.unit ?? ''
  const boughtText = row.boughtQuantity === null ? '—' : `${formatDecimal(row.boughtQuantity, 0)} ${unit}`.trim()
  const field = { saver, rowId: row.id, rowName: row.name, edits }

  function mark(quantity: number): void {
    const value = row.quantity === quantity ? null : quantity
    saver.accept({ rowId: row.id, name: row.name, field: 'quantity', text: quantityText(value), value }, false)
  }

  function onShortcut(key: string, commit: () => boolean): boolean {
    if (key === '/') {
      document.getElementById(SEARCH_ID)?.focus()
      return true
    }
    if (key !== 'e') return false
    if (!commit()) return true
    if (!open) onToggle(row.id)
    requestAnimationFrame(() => document.getElementById(priceId)?.focus())
    return true
  }

  const cells: Record<ColumnKey, () => ReactNode> = {
    exp: () => (
      <button type="button" className="ui-button rem-exp" aria-expanded={open} aria-label={`Szczegóły: ${row.name}`} onClick={() => onToggle(row.id)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} />
      </button>
    ),
    name: () => (
      <span className="rem-name" title={row.name}>
        {row.name}
      </span>
    ),
    bought: () => boughtText,
    qty: () =>
      closed ? (
        row.quantity ? (
          <>
            <b>{formatDecimal(row.quantity, 0)}</b> {unit}
          </>
        ) : (
          '—'
        )
      ) : (
        <div className="rem-qty">
          <Field
            {...field}
            field="quantity"
            value={row.quantity}
            parse={parseQuantity}
            format={quantityText}
            fill={bought}
            onStep={(input, direction) => stepCell(input, 'quantity', direction)}
            onShortcut={onShortcut}
            inputMode="decimal"
            data-cell="quantity"
            aria-label={`Na stanie: ${row.name}, ${row.isManual ? 'dodana ręcznie' : bought === null ? 'kupiona ilość nieznana' : `kupiono ${boughtText}`}`}
          />
          {focused === 'unit' || lacksUnit(row) || edits?.invalid.unit || 'unit' in (edits?.patch ?? {}) ? (
            <Field
              {...field}
              field="unit"
              value={row.unit}
              parse={parseMissingUnit}
              format={plainText}
              onStep={(input, direction) => stepCell(input, 'unit', direction)}
              className="rem-unit-input"
              data-cell="unit"
              maxLength={256}
              placeholder="j.m."
              aria-label={`Jednostka miary: ${row.name}`}
              aria-invalid={state === 'in' && lacksUnit(row) ? true : undefined}
            />
          ) : (
            <span className="rem-sub">{unit}</span>
          )}
        </div>
      ),
    act: () => (
      <div className="rem-act">
        {bought === null ? null : (
          <button type="button" className="ui-button ui-button--outline" aria-pressed={row.quantity === bought} aria-label={`Całość: ${row.name}`} onClick={() => mark(bought)}>
            Całość
          </button>
        )}
        <button type="button" className="ui-button ui-button--outline" aria-pressed={row.quantity === 0} aria-label={`Poszło: ${row.name}`} onClick={() => mark(0)}>
          Poszło
        </button>
      </div>
    ),
    state: () => STATE_BADGES[state],
    price: () =>
      row.thirdPartyOwner !== null ? (
        '—'
      ) : !closed && (focused === 'price' || row.price === null || edits?.invalid.price || 'price' in (edits?.patch ?? {})) ? (
        <Field
          {...field}
          field="price"
          value={row.price}
          parse={parsePrice}
          format={priceText}
          onStep={(input, direction) => stepCell(input, 'price', direction)}
          className="rem-price-input"
          inputMode="decimal"
          data-cell="price"
          placeholder="Wpisz zł"
          aria-label={`Cena zakupu w PLN: ${row.name}`}
        />
      ) : (
        <span className="rem-muted">{formatPrice(row.price)}</span>
      ),
    value: () => (state === 'in' && row.value !== null && row.thirdPartyOwner === null ? <b>{formatPrice(row.value)}</b> : '—'),
    notes: () => <Notes {...props} />,
    vendor: () => <span title={row.supplierName ?? undefined}>{row.supplierName ?? '—'}</span>,
    date: () => formatDate(row.lastPurchaseOn),
  }

  return (
    <>
      <tr className={[state === 'unmarked' ? '' : `is-${state}`, sibling ? 'is-sib' : '', siblingNext ? 'has-sib' : ''].filter(Boolean).join(' ') || undefined} data-row={row.id} onFocus={(event) => setFocused(event.target.dataset.cell)} onBlur={() => setFocused(undefined)}>
        {columns.map((column) => (
          <td key={column} className={cellClass(column)}>
            {cells[column]()}
          </td>
        ))}
      </tr>
      {open ? <Details {...props} columnCount={columns.length} priceId={priceId} /> : null}
    </>
  )
})

function Notes({ row, closed, edits, failing, countedBeside }: CountRowProps): ReactElement {
  const inStock = stateOf(row) === 'in'
  const bought = boughtQuantity(row)
  const notes: [string, string | false | null][] = [
    ['error', (failing || Object.keys(edits?.invalid ?? {}).length > 0) && 'Nie zapisano'],
    ['warning', countedBeside > 0 && `Już policzono ${formatDecimal(countedBeside, 0)} ${row.unit ?? ''} w wierszu obok`.replace('  ', ' ')],
    ['error', inStock && lacksUnit(row) && 'Brak jednostki'],
    ['error', inStock && lacksPrice(row) && 'Brak ceny'],
    ['warning', row.priceJump && 'Skok ceny'],
    ['warning', row.correctionHint && 'Korekta - sprawdź cenę'],
    ['neutral', row.originalPrice !== null && `Cena z faktury: ${formatPrice(row.originalPrice)} ${row.currency}`],
    ['info', !closed && row.newerPrice !== null && `Nowsza cena: ${formatPrice(row.newerPrice)}`],
    ['info', row.marketPrice !== null && `Cena rynkowa: ${formatPrice(row.marketPrice)}`],
    ['neutral', bought !== null && (row.quantity ?? 0) > bought && 'Więcej niż kupiono w okresie'],
    ['neutral', row.thirdPartyOwner !== null && `Towar obcy: ${row.thirdPartyOwner}`],
    ['neutral', row.isManual && row.thirdPartyOwner === null && 'Dodana ręcznie'],
  ]
  return (
    <div className="rem-notes">
      {notes.map(([kind, text]) =>
        text ? (
          <span key={text} className={`inv-badge inv-badge--${kind}`}>
            {text}
          </span>
        ) : null,
      )}
    </div>
  )
}

function Details({ countId, tenantId, basis, closed, row, edits, shared, saver, onToggle, columnCount, priceId }: CountRowProps & { columnCount: number; priceId: string }): ReactElement {
  const id = useId()
  const purchases = useQuery({
    queryKey: ['stock-count-purchases', tenantId, countId, row.id],
    queryFn: () => listStockCountPurchases(tenantId, countId, row.id),
    enabled: !row.isManual,
  })
  const label = basisLabel(basis)

  function close(): void {
    const own = document.querySelector(`tr[data-row="${row.id}"]`)
    if (!focusCell(own, 'quantity')) own?.querySelector<HTMLElement>('.rem-exp')?.focus()
    onToggle(row.id)
  }

  const field = { saver, rowId: row.id, rowName: row.name, edits, onEscape: close }
  const group = (name: string, text: string, control: (controlId: string) => ReactNode, hint?: string, className = ''): ReactElement => (
    <div className={`ui-form-group ${className}`.trim()}>
      <label htmlFor={`${id}-${name}`}>{text}</label>
      {control(`${id}-${name}`)}
      {hint ? <p className="ui-form-hint">{hint}</p> : null}
    </div>
  )

  return (
    <tr className="rem-panelrow">
      <td className="rem-panel" colSpan={columnCount}>
        <div className="rem-panel__grid">
          <div>
            {row.isManual ? (
              <p className="inv-help">Pozycja dodana ręcznie, bez zakupów z faktur.</p>
            ) : (
              <>
                <b>Zakupy w tym wierszu</b>
                {purchases.error ? <ErrorBanner message="Nie udało się wczytać zakupów." onRetry={() => void purchases.refetch()} /> : null}
                <table aria-label={`Zakupy: ${row.name}`} aria-busy={purchases.isLoading}>
                  <thead>
                    <tr>
                      <th scope="col">Data</th>
                      <th scope="col">Faktura</th>
                      <th scope="col">Dostawca</th>
                      <th scope="col" className="received-num">Ilość</th>
                      <th scope="col" className="received-num">Cena {label}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.data?.map((purchase, index) => (
                      <tr key={index}>
                        <td>{formatDate(purchase.issueDate)}</td>
                        <td>{purchase.invoiceNumber}</td>
                        <td>{purchase.supplierName}</td>
                        <td className="received-num">{purchase.quantity === null ? '—' : `${formatDecimal(purchase.quantity, 0)} ${row.boughtQuantity === null ? '' : (row.unit ?? '')}`.trim()}</td>
                        <td className="received-num">
                          {formatPrice(purchase.unitPrice)}
                          {purchase.unitPrice !== null && purchase.currency !== 'PLN' ? ` ${purchase.currency}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {!row.isManual && boughtQuantity(row) === null ? <p className="inv-help">Nie znamy kupionej ilości w tej jednostce, dlatego przycisk Całość jest niedostępny.</p> : null}
            {row.priceJump ? (
              <p className="inv-help">Skok ceny: ten towar kupiono w cenach różniących się o ponad 20%, dlatego ma osobne wiersze. Podziel ilość między nie.</p>
            ) : shared ? (
              <p className="inv-help">Ten sam towar jest w kilku wierszach. Podziel ilość między nie, nie wpisuj całości w każdym.</p>
            ) : null}
          </div>
          <div className="rem-panel__fields">
            {closed ? null : (
              <>
                {group('name', 'Nazwa', (controlId) => <Field {...field} id={controlId} field="name" value={row.name} parse={parseName} format={plainText} maxLength={512} />, undefined, 'wide')}
                {group(
                  'unit',
                  'J.m.',
                  (controlId) => <Field {...field} id={controlId} field="unit" value={row.unit} parse={row.unit ? parseUnit : parseMissingUnit} format={plainText} maxLength={256} />,
                  !row.unit || row.thirdPartyOwner !== null
                    ? undefined
                    : row.isManual
                      ? 'Zmiana jednostki usuwa cenę zakupu i cenę rynkową.'
                      : 'Zmiana jednostki usuwa cenę zakupu, cenę rynkową i kupioną ilość.',
                )}
                {row.thirdPartyOwner !== null ? (
                  <div className="ui-form-group">
                    <label htmlFor={priceId}>Właściciel towaru</label>
                    <Field {...field} id={priceId} field="thirdPartyOwner" value={row.thirdPartyOwner} parse={parseOwner} format={plainText} maxLength={512} />
                  </div>
                ) : (
                  <>
                    <div className="ui-form-group">
                      <label htmlFor={priceId}>Cena zakupu {label} (zł)</label>
                      <Field {...field} id={priceId} field="price" value={row.price} parse={parsePrice} format={priceText} inputMode="decimal" />
                    </div>
                    {group(
                      'market',
                      'Cena rynkowa (zł)',
                      (controlId) => (
                        <Field {...field} id={controlId} field="marketPrice" value={row.marketPrice} parse={(text) => parseMarketPrice(text, row.price)} format={priceText} inputMode="decimal" />
                      ),
                      'Wpisz, jeśli jest niższa od ceny zakupu.',
                    )}
                  </>
                )}
              </>
            )}
            <div className="rem-panel__fold">
              <Button variant="outline" size="sm" onClick={close}>
                Zwiń
              </Button>
            </div>
          </div>
        </div>
      </td>
    </tr>
  )
}

