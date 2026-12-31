import { describe, expect, it } from 'vitest'

import { countRow, stockCount } from '@/test/stockCount'
import { buildStockCountDocument } from './stockCountPrint'

interface Doc {
  watermark?: { text: string }
  footer: (page: number, pages: number) => { text: string }
  content: [unknown, { table: { body: unknown[][] } }, { table: { headerRows: number; body: unknown[][] } }, unknown]
}
const build = (...args: Parameters<typeof stockCount>): Doc => buildStockCountDocument(stockCount(...args)) as unknown as Doc

describe('wydruk remanentu', () => {
  it('AC14 values a row at the market price and shows both prices', () => {
    const row = build([countRow('a', { price: 50, marketPrice: 30, quantity: 2 })]).content[2].table.body[1]
    expect(JSON.stringify(row[4])).toContain('30,00')
    expect(JSON.stringify(row[4])).toContain('cena zakupu: 50,00')
    expect(row[5]).toMatchObject({ text: '60,00' })
  })

  it('leaves out a market price that no longer values the row', () => {
    const row = build([countRow('a', { price: 80, marketPrice: 90, quantity: 1 })]).content[2].table.body[1]
    expect(row[4]).toEqual({ text: '80,00', alignment: 'right' })
  })

  it('AC15 prints towar obcy with quantity and owner, without price or value', () => {
    const doc = build([
      countRow('a', { quantity: 2, price: 5 }),
      countRow('b', { name: 'Ekspres', groupKey: null, isManual: true, price: null, quantity: 1, thirdPartyOwner: 'Palarnia Testowa D' }),
    ])
    const row = doc.content[2].table.body[2]
    expect(JSON.stringify(row[1])).toContain('Towar obcy, właściciel: Palarnia Testowa D')
    expect(row.slice(3)).toEqual([{ text: '1', alignment: 'right' }, { text: '–', alignment: 'right' }, { text: '–', alignment: 'right' }])
    expect(JSON.stringify(doc.content[3])).toContain('10,00 zł')
  })

  it('AC18 numbers 60 items, repeats the header and ends with position 60', () => {
    const rows = [
      ...Array.from({ length: 60 }, (_, index) => countRow(`r${String(index).padStart(2, '0')}`, { name: `Żółć ${String(index).padStart(2, '0')}`, quantity: 1, price: 1.5 })),
      countRow('gone', { quantity: 0 }),
      countRow('unmarked'),
    ]
    const doc = build(rows, { status: 'Closed', closedAt: '2026-12-31T12:00:00Z' })
    const [header, ...lines] = doc.content[2].table.body
    expect(header.map((cell) => (cell as { text: string }).text)).toEqual(['Lp.', 'Nazwa towaru', 'J.m.', 'Ilość', 'Cena netto (zł)', 'Wartość (zł)'])
    expect(lines.map((line) => line[0])).toEqual(Array.from({ length: 60 }, (_, index) => String(index + 1)))
    expect(lines.every((line) => line[2] === 'szt.')).toBe(true)
    expect(JSON.stringify(doc.content[1])).toMatch(/Sklep Testowy Sp. z o.o..*1111111111.*31\.12\.2026/)
    const end = JSON.stringify(doc.content[3])
    expect(end).toContain('90,00 zł')
    expect(end).toContain('Spis zakończono na pozycji 60.')
    expect(end).toContain('Podpis właściciela (wspólników)')
    expect(doc.content[2].table.headerRows).toBe(1)
    expect(doc.footer(2, 3).text).toBe('Strona 2 z 3')
    expect(doc.watermark).toBeUndefined()
  })

  it('marks every page of a draft with SZKIC', () => {
    const doc = build([], { priceBasis: 'Gross' })
    expect(doc.watermark?.text).toBe('SZKIC')
    expect(doc.footer(1, 1).text).toBe('SZKIC · Strona 1 z 1')
    expect(JSON.stringify(doc.content[3])).toContain('Spis zakończono na pozycji 0.')
    expect(JSON.stringify(doc.content[2])).toContain('Cena brutto (zł)')
  })

  it('breaks a long name without spaces, so the other columns stay on the page', () => {
    const name = 'PRZEWOD_YDYP_3X2.5_450/750V_BIALY_KRAZEK_100M'
    expect(build([countRow('a', { name, quantity: 1 })]).content[2].table.body[1][1]).toEqual({ text: name, wordBreak: 'break-all' })
  })
})
