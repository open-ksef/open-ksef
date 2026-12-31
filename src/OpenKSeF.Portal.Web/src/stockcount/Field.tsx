import { useId, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactElement } from 'react'
import { flushSync } from 'react-dom'

import type { FieldValue, RowEdits, RowSaver } from './RowSaver'
import type { Parsed } from './rows'

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'name'> {
  saver: RowSaver
  rowId: string
  rowName: string
  field: string
  value: FieldValue
  edits: RowEdits | undefined
  parse: (text: string) => Parsed
  format: (value: FieldValue) => string
  onStep?: (input: HTMLInputElement, step: 1 | -1) => void
  onEscape?: () => void
  onShortcut?: (key: string, commit: () => boolean) => boolean
  fill?: number | null
}

export function Field({ saver, rowId, rowName, field, value, edits, parse, format, onStep, onEscape, onShortcut, fill, ...input }: FieldProps): ReactElement {
  const [text, setText] = useState(() => saver.typedText(rowId, field))
  const errorId = useId()
  const invalid = text === null ? edits?.invalid[field] : undefined

  function type(next: string): void {
    saver.type({ rowId, name: rowName, field, text: next })
    setText(next)
  }

  function commit(typed: string): boolean {
    setText(null)
    const entry = { rowId, name: rowName, field, text: typed }
    const unchanged = typed === format(value)
    const parsed = unchanged ? { value } : parse(typed)
    if ('error' in parsed) {
      saver.reject(entry, parsed.error)
      return false
    }
    saver.accept({ ...entry, value: parsed.value }, unchanged || parsed.value === value)
    return true
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const target = event.currentTarget
    if (event.ctrlKey || event.altKey || event.metaKey) return
    if (event.key === 'Enter' || (onStep && (event.key === 'ArrowDown' || event.key === 'ArrowUp'))) {
      event.preventDefault()
      if (commit(target.value)) onStep?.(target, event.key === 'ArrowUp' || event.shiftKey ? -1 : 1)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (onEscape) {
        if (commit(target.value)) onEscape()
        return
      }
      flushSync(() => {
        saver.restore(rowId, field)
        setText(null)
      })
      target.select()
    } else if (event.key.toLowerCase() === 'c' && fill !== undefined) {
      event.preventDefault()
      if (fill === null) return
      flushSync(() => type(format(fill)))
      target.select()
    } else if (onShortcut?.(event.key.toLowerCase(), () => commit(target.value))) {
      event.preventDefault()
    }
  }

  return (
    <>
      <input
        type="text"
        autoComplete="off"
        {...input}
        aria-invalid={invalid ? true : input['aria-invalid']}
        aria-describedby={invalid ? errorId : input['aria-describedby']}
        value={text ?? invalid?.text ?? format(value)}
        onChange={(event) => type(event.target.value)}
        onBlur={(event) => {
          if (saver.typedText(rowId, field) !== null) commit(event.target.value)
        }}
        onFocus={(event) => event.target.select()}
        onMouseDown={(event) => {
          if (document.activeElement === event.currentTarget) return
          event.preventDefault()
          event.currentTarget.focus()
        }}
        onKeyDown={onKeyDown}
      />
      {invalid ? (
        <span className="rem-error" id={errorId} role="alert">
          {invalid.message}
        </span>
      ) : null}
    </>
  )
}
