import { ApiError } from '@/api/errors'

const FIRST_RETRY_MS = 2_000
const MAX_RETRY_MS = 30_000
const REFUSED = [400, 403, 413, 422]
export const COUNT_ROW = 'count'
export const NEW_ROW = 'new'

export type FieldValue = string | number | null

export interface Entry {
  rowId: string
  name: string
  field: string
  text: string
}

export interface Change extends Entry {
  value: FieldValue
}

export interface RowEdits {
  patch: Record<string, FieldValue>
  invalid: Record<string, { text: string; message: string }>
}

export interface LostEntry extends Entry {
  closed: boolean
}

export interface Unsent {
  changes: Change[]
  texts: Entry[]
}

export interface SaverState {
  rows: ReadonlyMap<string, RowEdits>
  failing: boolean
  saving: boolean
  unsaved: number
  lost: readonly LostEntry[]
}

const keyOf = (entry: Pick<Entry, 'rowId' | 'field'>): string => `${entry.rowId}:${entry.field}`

function retryAfterMs(error: unknown): number {
  const response = error instanceof ApiError ? error.originalError : null
  const seconds = response instanceof Response ? Number(response.headers.get('Retry-After')) : 0
  return Number.isFinite(seconds) ? seconds * 1000 : 0
}

/** Sends committed fields one at a time, in the order the user made them, and keeps every text the server has not confirmed. */
export class RowSaver {
  private changes: Change[] = []
  private readonly invalid = new Map<string, Entry & { message: string }>()
  private readonly typed = new Map<string, Entry>()
  private lost: LostEntry[] = []
  private sending: Change | null = null
  private attempt = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private holds = 0
  private active = false
  private state: SaverState = { rows: new Map(), failing: false, saving: false, unsaved: 0, lost: [] }
  private readonly listeners = new Set<() => void>()
  private readonly send: (change: Change) => Promise<void>
  private readonly onGone: () => void

  constructor(send: (change: Change) => Promise<void>, onGone: () => void) {
    this.send = send
    this.onGone = onGone
  }

  start(): void {
    this.active = true
    void this.pump()
  }

  stop(): void {
    this.active = false
    this.clearTimer()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getState = (): SaverState => this.state

  get dirty(): boolean {
    return this.changes.length > 0 || this.invalid.size > 0 || this.typed.size > 0
  }

  unsent(): Unsent {
    return { changes: this.changes, texts: [...this.invalid.values(), ...this.typed.values()].filter((entry) => entry.rowId !== NEW_ROW) }
  }

  resume({ changes, texts }: Unsent): void {
    changes.forEach((change) => this.accept(change, false))
    texts.forEach((entry) => this.reject(entry, 'Nie zapisano. Naciśnij Enter, aby zapisać.'))
  }

  type(entry: Entry): void {
    this.typed.set(keyOf(entry), entry)
  }

  typedText(rowId: string, field: string): string | null {
    return this.typed.get(keyOf({ rowId, field }))?.text ?? null
  }

  forget(rowId: string, field: string): void {
    this.typed.delete(keyOf({ rowId, field }))
  }

  reject(entry: Entry, message: string): void {
    this.typed.delete(keyOf(entry))
    this.invalid.set(keyOf(entry), { ...entry, message })
    this.publish(entry.rowId)
  }

  accept(change: Change, unchanged: boolean): void {
    const key = keyOf(change)
    this.typed.delete(key)
    const wasInvalid = this.invalid.delete(key)
    if (unchanged) {
      if (wasInvalid) this.publish(change.rowId)
      return
    }
    // Only the newest change of a row may be replaced: a unit change clears the price on the server, so their order matters.
    const last = this.changes.filter((item) => item.rowId === change.rowId).at(-1)
    this.changes =
      last && last !== this.sending && last.field === change.field ? this.changes.map((item) => (item === last ? change : item)) : [...this.changes, change]
    this.publish(change.rowId)
    void this.pump()
  }

  restore(rowId: string, field: string): void {
    const key = keyOf({ rowId, field })
    this.typed.delete(key)
    this.invalid.delete(key)
    this.changes = this.changes.filter((item) => item === this.sending || keyOf(item) !== key)
    if (!this.changes.length) this.recovered()
    this.publish(rowId)
  }

  retry(): void {
    this.clearTimer()
    void this.pump()
  }

  keepRows(ids: ReadonlySet<string>, closed: boolean): void {
    const missing = (entry: Entry): boolean => closed || (![COUNT_ROW, NEW_ROW].includes(entry.rowId) && !ids.has(entry.rowId))
    this.lose([...this.changes, ...this.invalid.values(), ...this.typed.values()].filter(missing), closed)
  }

  dismissLost(): void {
    this.lost = []
    this.publish()
  }

  discardAll(): void {
    this.changes = []
    this.invalid.clear()
    this.typed.clear()
    this.recovered()
    this.publish()
  }

  async settle(): Promise<boolean> {
    await this.until(() => !this.changes.length || this.state.unsaved > 0)
    return !this.changes.length && !this.invalid.size
  }

  /** Runs with no save in flight, so a full reload never overwrites a newer row. Changes made meanwhile wait. */
  async exclusive<T>(run: () => Promise<T>): Promise<T | undefined> {
    return (await this.settle()) ? this.hold(run) : undefined
  }

  /** As exclusive, but unsent changes stay queued instead of blocking the run. */
  async hold<T>(run: () => Promise<T>): Promise<T> {
    this.holds++
    try {
      await this.until(() => !this.sending)
      return await run()
    } finally {
      this.holds--
      void this.pump()
    }
  }

  private until(done: () => boolean): Promise<void> {
    if (done()) return Promise.resolve()
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (!done()) return
        unsubscribe()
        resolve()
      })
    })
  }

  private async pump(): Promise<void> {
    const change = this.changes[0]
    if (!change || this.sending || this.holds || this.timer || !this.active) return
    this.sending = change
    try {
      await this.send(change)
      this.changes = this.changes.filter((item) => item !== change)
      this.attempt = 0
    } catch (error) {
      this.fail(change, error)
    }
    this.sending = null
    this.publish(change.rowId)
    void this.pump()
  }

  private fail(change: Change, error: unknown): void {
    if (!this.changes.includes(change)) return
    const status = error instanceof ApiError ? error.status : 500
    if (status === 404 || status === 409) {
      this.lose(this.changes.filter((item) => status === 409 || item.rowId === change.rowId), status === 409)
      this.onGone()
      return
    }
    if (REFUSED.includes(status)) {
      this.attempt = 0
      this.changes = this.changes.filter((item) => item !== change)
      if (!this.changes.some((item) => keyOf(item) === keyOf(change))) {
        this.invalid.set(keyOf(change), { ...change, message: error instanceof Error ? error.message : '' })
      }
      return
    }
    this.attempt++
    const ofRow = (item: Change): boolean => item.rowId === change.rowId
    this.changes = [...this.changes.filter((item) => !ofRow(item)), ...this.changes.filter(ofRow)]
    this.timer = setTimeout(() => this.retry(), Math.max(retryAfterMs(error), Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.attempt - 1))))
  }

  private lose(entries: Entry[], closed: boolean): void {
    if (!entries.length) return
    const newest = new Map(entries.map((entry) => [keyOf(entry), entry]))
    this.lost = [...this.lost, ...[...newest.values()].map(({ rowId, name, field, text }) => ({ rowId, name, field, text, closed }))]
    for (const key of newest.keys()) {
      this.typed.delete(key)
      this.invalid.delete(key)
    }
    this.changes = this.changes.filter((item) => !newest.has(keyOf(item)))
    if (!this.changes.length) this.recovered()
    this.publish(...entries.map((entry) => entry.rowId))
  }

  private recovered(): void {
    this.attempt = 0
    this.clearTimer()
  }

  private clearTimer(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private publish(...rowIds: string[]): void {
    const rows = new Map(this.state.rows)
    for (const rowId of rowIds.length ? rowIds : [...rows.keys()]) {
      const patch = Object.fromEntries(this.changes.filter((item) => item.rowId === rowId).map((item) => [item.field, item.value]))
      const invalid = Object.fromEntries([...this.invalid.values()].filter((item) => item.rowId === rowId).map(({ field, text, message }) => [field, { text, message }]))
      if (Object.keys(patch).length || Object.keys(invalid).length) rows.set(rowId, { patch, invalid })
      else rows.delete(rowId)
    }
    const failing = this.attempt > 0
    this.state = {
      rows,
      failing,
      saving: this.changes.length > 0 && !failing,
      unsaved: this.invalid.size + (failing ? this.changes.length : 0),
      lost: this.lost,
    }
    this.listeners.forEach((listener) => listener())
  }
}
