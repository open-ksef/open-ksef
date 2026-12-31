import { useState, type ReactElement, type ReactNode } from 'react'

import type { PriceBasis } from '@/api/types'
import { addDaysIso, formatDate } from '@/invoicing/format'
import { validDays } from './rows'

const PERIODS = [30, 90, 180, 365]
const DAYS_ERROR = 'Wpisz od 1 do 730 dni'

interface LoadBarProps {
  countDate: string
  dateError?: string | null
  onDateChange?: (value: string) => void
  days: number
  onDaysChange: (days: number) => void
  basis: PriceBasis
  onBasisChange: (basis: PriceBasis) => void
  disabled: boolean
  children: ReactNode
}

export function LoadBar({ countDate, dateError, onDateChange, days, onDaysChange, basis, onBasisChange, disabled, children }: LoadBarProps): ReactElement {
  const [custom, setCustom] = useState(PERIODS.includes(days) ? '' : String(days))
  const daysError = validDays(days) ? null : DAYS_ERROR

  return (
    <section className="ui-card rem-load" aria-label="Zakres remanentu">
      <div className="ui-form-group">
        <label htmlFor="stock-count-date">Data spisu</label>
        <input
          id="stock-count-date"
          type="date"
          value={countDate}
          disabled={!onDateChange || disabled}
          aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? 'stock-count-date-error' : undefined}
          onChange={(event) => onDateChange?.(event.target.value)}
        />
        {dateError ? (
          <span className="rem-error" id="stock-count-date-error" role="alert">
            {dateError}
          </span>
        ) : null}
      </div>
      <div>
        <span className="rem-load__label">Zakupy z ostatnich</span>
        <div className="inv-chips" role="group" aria-label="Zakupy z ostatnich">
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              disabled={disabled}
              aria-pressed={!custom && days === period}
              onClick={() => {
                setCustom('')
                onDaysChange(period)
              }}
            >
              {period} dni
            </button>
          ))}
          <input
            className="rem-days num"
            type="text"
            inputMode="numeric"
            aria-label="Własna liczba dni, od 1 do 730"
            placeholder="Inna"
            disabled={disabled}
            value={custom}
            aria-invalid={daysError ? true : undefined}
            aria-describedby={daysError ? 'stock-count-days-error' : undefined}
            onChange={(event) => {
              const text = event.target.value.trim()
              setCustom(text)
              onDaysChange(text === '' ? 90 : /^\d+$/.test(text) ? Number(text) : Number.NaN)
            }}
          />
        </div>
        {daysError ? (
          <span className="rem-error" id="stock-count-days-error" role="alert">
            {daysError}
          </span>
        ) : null}
      </div>
      <div>
        <span className="rem-load__label">Ceny zakupu</span>
        <div className="inv-chips" role="group" aria-label="Ceny zakupu">
          {(['Net', 'Gross'] as const).map((value) => (
            <button key={value} type="button" disabled={disabled} aria-pressed={basis === value} onClick={() => (basis === value ? undefined : onBasisChange(value))}>
              {value === 'Net' ? 'Netto' : 'Brutto'}
            </button>
          ))}
        </div>
      </div>
      {children}
      <p className="inv-help rem-load__help">
        {countDate && !daysError ? `Okres ${formatDate(addDaysIso(countDate, -days))} – ${formatDate(countDate)}. ` : ''}Brutto wybierz, jeśli nie odliczasz VAT.
      </p>
    </section>
  )
}
