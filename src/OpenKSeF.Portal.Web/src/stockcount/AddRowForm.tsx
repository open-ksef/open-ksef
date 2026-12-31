import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react'

import { addStockCountRow } from '@/api/endpoints/stockCounts'
import { ApiError, readValidationEnvelope } from '@/api/errors'
import type { PriceBasis, StockCountRowResponse } from '@/api/types'
import { Button } from '@/components/Button'
import { basisLabel, parsePrice, parseQuantity, type Parsed } from './rows'
import { NEW_ROW, type RowSaver } from './RowSaver'

const NOT_STORED = [400, 403, 404, 409, 413, 422, 429]
const EMPTY = { name: '', unit: '', quantity: '', price: '', owner: '' }
type FormField = keyof typeof EMPTY

interface AddRowFormProps {
  tenantId: string
  countId: string
  basis: PriceBasis
  disabled: boolean
  saver: RowSaver
  onAdded: (row: StockCountRowResponse) => void
  onClose: (uncertain: boolean) => void
}

export function AddRowForm({ tenantId, countId, basis, disabled, saver, onAdded, onClose }: AddRowFormProps): ReactElement {
  const [form, setForm] = useState(EMPTY)
  const [foreign, setForeign] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<FormField | 'form', string>>>({})
  const [rowId, setRowId] = useState(() => crypto.randomUUID())
  const [added, setAdded] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    nameRef.current?.focus()
    return () => saver.forget(NEW_ROW, 'form')
  }, [saver])

  const add = useMutation({
    mutationFn: (request: Parameters<typeof addStockCountRow>[2]) => saver.hold(() => addStockCountRow(tenantId, countId, request).then(onAdded)),
    onSuccess: (_, request) => {
      setAdded(request.name)
      setForm(EMPTY)
      setRowId(crypto.randomUUID())
      setUncertain(false)
      saver.forget(NEW_ROW, 'form')
      nameRef.current?.focus()
    },
    onError: async (error) => {
      const issues = (await readValidationEnvelope(error))?.errors
      // The first try may have stored the row, and a retry with its id returns that row, not text changed since.
      const locked = uncertain || !(error instanceof ApiError) || !NOT_STORED.includes(error.status)
      setUncertain(locked)
      if (!locked) setRowId(crypto.randomUUID())
      setErrors({
        form: locked
          ? 'Nie wiemy, czy pozycja została dodana. Kliknij Spróbuj ponownie: nie dodamy jej drugi raz.'
          : `Nie udało się dodać pozycji. ${issues?.map((issue) => issue.message).join(' ') ?? error.message}`,
      })
    },
  })

  function change(field: FormField, value: string): void {
    const next = { ...form, [field]: value }
    setForm(next)
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }))
    if (Object.values(next).some((text) => text.trim())) saver.type({ rowId: NEW_ROW, name: next.name, field: 'form', text: next.quantity })
    else saver.forget(NEW_ROW, 'form')
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (add.isPending || disabled) return
    const quantity = parseQuantity(form.quantity)
    const price: Parsed = foreign ? { value: null } : parsePrice(form.price)
    const found = {
      name: form.name.trim() ? undefined : 'Wpisz nazwę',
      unit: form.unit.trim() ? undefined : 'Wpisz jednostkę',
      quantity: 'error' in quantity ? (quantity.error.startsWith('Wpisz') ? 'Wpisz liczbę większą od 0' : quantity.error) : quantity.value ? undefined : 'Wpisz liczbę większą od 0',
      price: 'error' in price ? price.error : undefined,
      owner: !foreign || form.owner.trim() ? undefined : 'Wpisz właściciela towaru',
    }
    setErrors(found)
    const firstWrong = (Object.keys(found) as FormField[]).find((field) => found[field])
    if (firstWrong) document.getElementById(`stock-count-new-${firstWrong}`)?.focus()
    if (firstWrong || 'error' in quantity || 'error' in price) return
    add.mutate({
      id: rowId,
      name: form.name.trim(),
      unit: form.unit.trim(),
      quantity: Number(quantity.value),
      ...(foreign ? { thirdPartyOwner: form.owner.trim() } : { price: price.value as number | null }),
    })
  }

  const input = (field: FormField, label: string, className: string, attributes: object = {}): ReactElement => (
    <div className={`ui-form-group ${className}`}>
      <label htmlFor={`stock-count-new-${field}`}>{label}</label>
      <input
        id={`stock-count-new-${field}`}
        ref={field === 'name' ? nameRef : undefined}
        type="text"
        autoComplete="off"
        value={form[field]}
        readOnly={add.isPending || uncertain}
        aria-invalid={errors[field] ? true : undefined}
        aria-describedby={errors[field] ? `stock-count-new-${field}-error` : undefined}
        onChange={(event) => change(field, event.target.value)}
        {...attributes}
      />
      {errors[field] ? (
        <span className="rem-error" id={`stock-count-new-${field}-error`} role="alert">
          {errors[field]}
        </span>
      ) : null}
    </div>
  )

  return (
    <form
      className="rem-add"
      aria-label="Nowa pozycja"
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose(uncertain)
      }}
    >
      {input('name', 'Nazwa', 'rem-add__name', { maxLength: 512 })}
      {input('unit', 'J.m.', 'rem-add__s', { maxLength: 256 })}
      {input('quantity', 'Ilość', 'rem-add__s', { inputMode: 'decimal' })}
      {foreign ? null : input('price', `Cena ${basisLabel(basis)} (zł)`, 'rem-add__s', { inputMode: 'decimal' })}
      <label className="inv-check rem-add__check">
        <input type="checkbox" checked={foreign} disabled={add.isPending || uncertain} onChange={(event) => setForeign(event.target.checked)} /> Towar obcy
      </label>
      {foreign ? input('owner', 'Właściciel towaru', 'rem-add__owner', { maxLength: 512 }) : null}
      <Button type="submit" disabled={add.isPending || disabled}>
        {add.isPending ? 'Dodawanie…' : uncertain ? 'Spróbuj ponownie' : 'Dodaj'}
      </Button>
      <Button variant="outline" onClick={() => onClose(uncertain)}>
        Zamknij
      </Button>
      {errors.form ? (
        <p className="rem-error rem-add__wide" role="alert">
          {errors.form}
        </p>
      ) : null}
      <p className="inv-help rem-add__wide">
        <b role="status">{added ? `Dodano: ${added}. ` : ''}</b>
        {foreign ? 'Towar obcy wejdzie do spisu bez ceny i nie zmieni sumy. ' : ''}Enter dodaje pozycję i wraca do pola Nazwa.
      </p>
    </form>
  )
}
