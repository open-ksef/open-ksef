import { useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { getStockCountNotices } from '@/api/endpoints/stockCounts'
import type { StockCountNoticeInvoiceResponse } from '@/api/types'
import { ErrorBanner } from '@/components/ErrorBanner'
import { formatDate, polishPlural } from '@/invoicing/format'

export function Notices({ tenantId, countId }: { tenantId: string; countId: string }): ReactElement | null {
  const { data, error, refetch } = useQuery({
    queryKey: ['stock-count-notices', tenantId, countId],
    queryFn: () => getStockCountNotices(tenantId, countId),
  })
  if (error) return <ErrorBanner message="Nie udało się sprawdzić korekt i faktur bez pozycji." onRetry={() => void refetch()} />
  if (!data) return null

  const { corrections, notLoaded, negativeLines, oldestInvoiceDate } = data
  const invoices = (kind: 'warning' | 'info', summary: string, list: StockCountNoticeInvoiceResponse[]): ReactElement => (
    <details className={`inv-alert inv-alert--${kind}`}>
      <summary>{summary}</summary>
      <ul>
        {list.map((invoice) => (
          <li key={invoice.ksefInvoiceNumber}>
            <Link to={`/invoices/${encodeURIComponent(invoice.ksefInvoiceNumber)}?tenantId=${encodeURIComponent(tenantId)}`}>{invoice.invoiceNumber || invoice.ksefInvoiceNumber}</Link>,{' '}
            {invoice.supplierName}, {formatDate(invoice.issueDate)}
          </li>
        ))}
      </ul>
    </details>
  )

  return (
    <div className="rem-notices" data-testid="stock-count-notices">
      {corrections.length
        ? invoices(
            'warning',
            `${corrections.length} ${polishPlural(corrections.length, ['korekta w tym okresie. Nie zmienia ilości ani cen, sprawdź ją ręcznie.', 'korekty w tym okresie. Nie zmieniają ilości ani cen, sprawdź je ręcznie.', 'korekt w tym okresie. Nie zmieniają ilości ani cen, sprawdź je ręcznie.'])}`,
            corrections,
          )
        : null}
      {notLoaded.length
        ? invoices(
            'warning',
            `${notLoaded.length} ${polishPlural(notLoaded.length, ['faktura', 'faktury', 'faktur'])} bez wczytanych pozycji. Sprawdź, czy te towary są na stanie i czy nie ma ich już na liście.`,
            notLoaded,
          )
        : null}
      {negativeLines.lineCount
        ? invoices(
            'info',
            `${negativeLines.lineCount} ${polishPlural(negativeLines.lineCount, ['pozycja z ilością lub kwotą poniżej zera pominięta', 'pozycje z ilością lub kwotą poniżej zera pominięte', 'pozycji z ilością lub kwotą poniżej zera pominiętych'])} (rabaty, zwroty).`,
            negativeLines.invoices,
          )
        : null}
      {oldestInvoiceDate ? (
        <div className="inv-alert inv-alert--info">
          <b>Najstarsza faktura w OpenKSeF: {formatDate(oldestInvoiceDate)}.</b> Wcześniejsze zakupy dodaj ręcznie.
        </div>
      ) : null}
    </div>
  )
}
