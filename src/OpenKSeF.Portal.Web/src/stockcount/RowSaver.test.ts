import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import { RowSaver, type Change } from './RowSaver'

const change = (rowId: string, field: string, value: number | string | null): Change => ({ rowId, name: `Towar ${rowId}`, field, value, text: String(value ?? '') })
const limited = (seconds: string | null) =>
  new ApiError('Za dużo żądań.', 429, new Response(null, { status: 429, headers: seconds ? { 'Retry-After': seconds } : {} }))

describe('RowSaver', () => {
  const send = vi.fn<(item: Change) => Promise<void>>()
  const onGone = vi.fn()
  let saver: RowSaver
  const sent = () => send.mock.calls.map(([item]) => [item.rowId, item.field, item.value])
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

  beforeEach(() => {
    vi.useFakeTimers()
    send.mockReset().mockResolvedValue(undefined)
    onGone.mockReset()
    saver = new RowSaver(send, onGone)
    saver.start()
  })

  afterEach(() => {
    saver.stop()
    vi.useRealTimers()
  })

  it('sends one request at a time and only the newest waiting value of a row', async () => {
    const replies: (() => void)[] = []
    send.mockImplementation(() => new Promise((resolve) => replies.push(resolve)))
    saver.accept(change('a', 'quantity', 1), false)
    saver.accept(change('a', 'quantity', 2), false)
    saver.accept(change('a', 'quantity', 3), false)
    expect(sent()).toEqual([['a', 'quantity', 1]])
    expect(saver.getState().rows.get('a')?.patch).toEqual({ quantity: 3 })
    replies[0]()
    await tick()
    expect(sent()).toEqual([['a', 'quantity', 1], ['a', 'quantity', 3]])
    replies[1]()
    await tick()
    expect(saver.dirty).toBe(false)
  })

  it('keeps the order of unit and price of one row', async () => {
    send.mockRejectedValueOnce(new ApiError('down', 503))
    saver.accept(change('a', 'price', 1), false)
    await tick()
    saver.accept(change('a', 'unit', 'karton'), false)
    saver.accept(change('a', 'price', 9), false)
    await tick(2000)
    expect(sent().slice(1)).toEqual([['a', 'price', 1], ['a', 'unit', 'karton'], ['a', 'price', 9]])
  })

  it('429 shows the change as not saved, waits for Retry-After, then sends it again', async () => {
    send.mockRejectedValueOnce(limited('12'))
    saver.accept(change('a', 'quantity', 7), false)
    await tick()
    expect(saver.getState()).toMatchObject({ unsaved: 1, failing: true, saving: false })
    expect(saver.getState().rows.get('a')?.patch).toEqual({ quantity: 7 })
    await tick(11_900)
    expect(send).toHaveBeenCalledTimes(1)
    await tick(200)
    expect(sent()).toEqual([['a', 'quantity', 7], ['a', 'quantity', 7]])
    expect(saver.getState()).toMatchObject({ unsaved: 0, failing: false })
  })

  it('backs off longer after each failure and lets another row pass a failing one', async () => {
    send.mockImplementation((item) => (item.rowId === 'a' ? Promise.reject(new ApiError('down', 500)) : Promise.resolve()))
    saver.accept(change('a', 'quantity', 1), false)
    await tick()
    saver.accept(change('b', 'quantity', 2), false)
    await tick(2000)
    expect(send).toHaveBeenCalledTimes(2)
    await tick(3900)
    expect(send).toHaveBeenCalledTimes(2)
    await tick(200)
    expect(sent()).toContainEqual(['b', 'quantity', 2])
    expect(saver.getState().rows.has('b')).toBe(false)
    expect(saver.getState().rows.has('a')).toBe(true)
  })

  it('a refused value stays in the field with the reason and is not sent again', async () => {
    send.mockRejectedValueOnce(new ApiError('Podaj ilość.', 400))
    saver.accept(change('a', 'quantity', 7), false)
    await tick(60_000)
    expect(send).toHaveBeenCalledTimes(1)
    expect(saver.getState().rows.get('a')?.invalid).toEqual({ quantity: { text: '7', message: 'Podaj ilość.' } })
    expect(saver.getState().unsaved).toBe(1)
  })

  it('names what was typed when the row or the open count is gone', async () => {
    send.mockRejectedValueOnce(new ApiError('Nie znaleziono.', 404))
    saver.accept(change('a', 'quantity', 12), false)
    await tick()
    expect(saver.getState().lost).toEqual([{ rowId: 'a', name: 'Towar a', field: 'quantity', text: '12', closed: false }])
    expect(onGone).toHaveBeenCalledOnce()

    send.mockRejectedValueOnce(new ApiError('Zamknięty', 409))
    saver.accept(change('b', 'quantity', 1), false)
    saver.accept(change('c', 'quantity', 2), false)
    await tick()
    expect(saver.getState().lost.slice(1).map(({ rowId, closed }) => [rowId, closed])).toEqual([['b', true], ['c', true]])
    expect(saver.dirty).toBe(false)
  })

  it('text typed in a row that a reload removed is reported, the new row form is left alone', () => {
    saver.type({ rowId: 'a', name: 'Towar a', field: 'quantity', text: '4' })
    saver.type({ rowId: 'new', name: 'Nóż', field: 'form', text: '1' })
    saver.keepRows(new Set(['b']), false)
    expect(saver.getState().lost.map((entry) => entry.rowId)).toEqual(['a'])
    expect(saver.dirty).toBe(true)
  })

  it('a reload waits for the running save and holds later ones', async () => {
    let reply = () => {}
    send.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)))
    let finish = () => {}
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    saver.accept(change('a', 'quantity', 1), false)
    const done = saver.exclusive(run)
    await tick()
    expect(run).not.toHaveBeenCalled()
    reply()
    await tick()
    expect(run).toHaveBeenCalledOnce()
    saver.accept(change('b', 'quantity', 2), false)
    await tick()
    expect(send).toHaveBeenCalledTimes(1)
    finish()
    await done
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('a reload does not start while text is invalid', async () => {
    const run = vi.fn()
    saver.reject({ rowId: 'a', name: 'Towar a', field: 'quantity', text: 'abc' }, 'Wpisz liczbę od 0')
    await saver.exclusive(run)
    expect(run).not.toHaveBeenCalled()
  })
})
