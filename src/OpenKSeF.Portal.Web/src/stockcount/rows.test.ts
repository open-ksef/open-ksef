import { describe, expect, it } from 'vitest'

import { countRow } from '@/test/stockCount'
import { matchingIds, NO_FILTERS, parseMarketPrice, parsePrice, parseQuantity, sortRows, totalOf } from './rows'

describe('parseQuantity', () => {
  it.each([
    ['', null],
    ['  ', null],
    ['0', 0],
    ['0,000', 0],
    ['2,5', 2.5],
    ['2.5', 2.5],
    ['1 200', 1200],
    ['1 200,125', 1200.125],
  ])('reads "%s"', (text, value) => expect(parseQuantity(text)).toEqual({ value }))

  it.each([
    ['abc', 'Wpisz liczbę od 0'],
    ['-1', 'Wpisz liczbę od 0'],
    ['1,2,3', 'Wpisz liczbę od 0'],
    ['1e3', 'Wpisz liczbę od 0'],
    ['1,2345', 'Do 3 miejsc po przecinku'],
    ['1000000000', 'Za duża liczba'],
  ])('refuses "%s" instead of reading it as 0', (text, error) => expect(parseQuantity(text)).toEqual({ error }))
})

it('reads prices', () => {
  expect(parsePrice('12,50')).toEqual({ value: 12.5 })
  expect(parsePrice('0')).toEqual({ value: null })
  expect(parsePrice('1,234')).toEqual({ error: 'Wpisz kwotę, do 2 miejsc po przecinku' })
  expect(parseMarketPrice('5', 5)).toEqual({ error: 'Cena rynkowa musi być niższa od ceny zakupu' })
  expect(parseMarketPrice('5', null)).toEqual({ error: 'Najpierw wpisz cenę zakupu' })
  expect(parseMarketPrice('4,99', 5)).toEqual({ value: 4.99 })
})

it('keeps rows of one product together, newest first, manual rows last', () => {
  const rows = [
    countRow('m', { name: 'Aaa', groupKey: null, isManual: true, lastPurchaseOn: null }),
    countRow('old', { name: 'Kawa', lastPurchaseOn: '2026-09-15' }),
    countRow('z', { name: 'Żel' }),
    countRow('carton', { name: 'Kawa', unit: 'kg', groupKey: 'KAWA\nKG\nPLN' }),
    countRow('new', { name: 'Kawa', lastPurchaseOn: '2026-12-10' }),
    countRow('l', { name: 'Łyżka' }),
    countRow('m1', { name: 'Mąka' }),
  ]
  expect(sortRows(rows).map((row) => row.id)).toEqual(['carton', 'new', 'old', 'l', 'm1', 'z', 'm'])
})

it('AC31 "Bez ceny lub j.m." shows only rows that still need a price or a unit', () => {
  const rows = [
    countRow('price', { price: null, quantity: 1 }),
    countRow('unit', { unit: null }),
    countRow('full', { quantity: 1 }),
    countRow('gone', { price: null, quantity: 0 }),
    countRow('foreign', { price: null, quantity: 1, thirdPartyOwner: 'Palarnia Testowa', isManual: true, groupKey: null }),
  ]
  expect([...matchingIds(rows, { ...NO_FILTERS, incomplete: true })!]).toEqual(['price', 'unit'])
})

it('adds values without float drift', () => {
  expect(totalOf(Array.from({ length: 10 }, (_, index) => ({ ...countRow(String(index)), value: 0.1 })))).toBe(1)
})
