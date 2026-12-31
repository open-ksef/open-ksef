import type { StockCountResponse, StockCountRowResponse } from '@/api/types'
import { formatAmount, formatDate, formatDecimal } from '@/invoicing/format'
import { renderPdf } from '@/invoicing/pdf'
import { basisLabel, sortRows, stateOf } from './rows'

const MUTED = '#5b6474'
const right = (text: string) => ({ text, alignment: 'right' })
const small = (text: string) => ({ text, fontSize: 8, color: MUTED })

// One long word widens the column and pushes quantity, price and value off the page.
const nameText = (name: string) => (/\S{25}/.test(name) ? { text: name, wordBreak: 'break-all' } : name)

function priceCell(row: StockCountRowResponse): object {
  if (row.thirdPartyOwner !== null || row.valuationPrice === null) return right('–')
  if (row.price === null || row.valuationPrice >= row.price) return right(formatAmount(row.valuationPrice))
  return { stack: [formatAmount(row.valuationPrice), small('cena rynkowa'), small(`cena zakupu: ${formatAmount(row.price)}`)], alignment: 'right' }
}

export function buildStockCountDocument(count: StockCountResponse): Record<string, unknown> {
  const items = sortRows(count.rows).filter((row) => stateOf(row) === 'in')
  const draft = count.status === 'Draft'
  const heading = (text: string, alignment = 'left') => ({ text, color: MUTED, alignment })
  const details = [
    ['Firma', count.companyName],
    ['NIP', count.nip],
    ['Data spisu', formatDate(count.countDate)],
  ]

  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 48],
    info: { title: `Remanent na ${formatDate(count.countDate)}` },
    defaultStyle: { font: 'Roboto', fontSize: 9 },
    ...(draft ? { watermark: { text: 'SZKIC', opacity: 0.12 } } : {}),
    footer: (page: number, pages: number) => ({
      text: `${draft ? 'SZKIC · ' : ''}Strona ${page} z ${pages}`,
      fontSize: 8,
      color: MUTED,
      alignment: 'center',
      margin: [36, 12, 36, 0],
    }),
    content: [
      { text: 'Spis z natury (remanent)', fontSize: 16, bold: true, margin: [0, 0, 0, 10] },
      {
        table: { widths: [80, '*'], body: details.map(([label, value]) => [{ text: label, color: MUTED }, { text: value, bold: true }]) },
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingTop: () => 2, paddingBottom: () => 2 },
        margin: [0, 0, 0, 12],
      },
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [24, '*', 40, 52, 78, 70],
          body: [
            [heading('Lp.'), heading('Nazwa towaru'), heading('J.m.'), heading('Ilość', 'right'), heading(`Cena ${basisLabel(count.priceBasis)} (zł)`, 'right'), heading('Wartość (zł)', 'right')],
            ...items.map((row, index) => [
              String(index + 1),
              row.thirdPartyOwner === null ? nameText(row.name) : { stack: [nameText(row.name), small(`Towar obcy, właściciel: ${row.thirdPartyOwner}`)] },
              row.unit ?? '',
              right(formatDecimal(row.quantity ?? 0, 0)),
              priceCell(row),
              right(row.thirdPartyOwner !== null || row.value === null ? '–' : formatAmount(row.value)),
            ]),
          ],
        },
        layout: 'lightHorizontalLines',
      },
      {
        unbreakable: true,
        stack: [
          { columns: [{ text: 'Razem', alignment: 'right' }, { text: `${formatAmount(count.total)} zł`, width: 100, alignment: 'right' }], bold: true, fontSize: 11, margin: [0, 8, 4, 14] },
          `Spis zakończono na pozycji ${items.length}.`,
          { canvas: [{ type: 'line', x1: 303, y1: 0, x2: 523, y2: 0, lineWidth: 0.5 }], margin: [0, 60, 0, 4] },
          { text: 'Podpis właściciela (wspólników)', alignment: 'center', margin: [303, 0, 0, 0] },
        ],
      },
    ],
  }
}

export const renderStockCountPdf = (count: StockCountResponse): Promise<Blob> => renderPdf(buildStockCountDocument(count))
