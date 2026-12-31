import { useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { listStockCounts } from '@/api/endpoints/stockCounts'
import type { StockCountListItemResponse } from '@/api/types'
import { useCompany } from '@/company/useCompany'
import { CompanyStateCard } from '@/components/CompanyStateCard'
import { EmptyState } from '@/components/EmptyState'
import { ErrorBanner } from '@/components/ErrorBanner'
import { Icon } from '@/components/Icon'
import '@/components/invoicing/invoicing.css'
import { Skeleton } from '@/components/Skeleton'
import { Table, type TableColumn } from '@/components/Table'
import { useCompanyState } from '@/hooks/useCompanyState'
import { selectWordAt, useRowOpen } from '@/hooks/useRowOpen'
import { formatDate, formatDateTime, formatMoney } from '@/invoicing/format'
import '@/stockcount/stockcount.css'

export function StockCountListPage(): ReactElement {
  const { tenantId } = useCompany()
  const list = useQuery({ queryKey: ['stock-counts', tenantId], queryFn: () => listStockCounts(tenantId), enabled: Boolean(tenantId), staleTime: 0 })
  const { state, summary, credential } = useCompanyState()
  const pathOf = (row: StockCountListItemResponse): string => `/remanent/${encodeURIComponent(row.id)}?tenantId=${encodeURIComponent(tenantId)}`
  const onRowClick = useRowOpen(pathOf)
  const waitingForInvoices = state === 'no-token' || state === 'first-fetch' || state === 'first-fetch-late'

  const columns: TableColumn<StockCountListItemResponse>[] = [
    {
      key: 'countDate',
      label: 'Data spisu',
      render: (row) => (
        <Link
          to={pathOf(row)}
          className="rowlink"
          aria-label={`Remanent na ${formatDate(row.countDate)}, utworzono ${formatDateTime(row.createdAt)}`}
          onClick={(event) => event.preventDefault()}
          onDoubleClick={selectWordAt}
        >
          {formatDate(row.countDate)}
        </Link>
      ),
    },
    { key: 'createdAt', label: 'Utworzono', className: 'rem-w-created', render: (row) => formatDateTime(row.createdAt) },
    {
      key: 'status',
      label: 'Status',
      className: 'rem-w-status',
      render: (row) =>
        row.status === 'Closed' ? (
          <span className="inv-badge inv-badge--success">
            <Icon name="lock" size={14} /> Zamknięty
          </span>
        ) : (
          <span className="inv-badge inv-badge--info">Szkic</span>
        ),
    },
    { key: 'itemCount', label: 'Pozycje na stanie', className: 'received-num rem-w-items' },
    { key: 'total', label: 'Wartość', className: 'received-num rem-w-total', render: (row) => <b>{formatMoney(row.total, 'zł')}</b> },
  ]

  const create = (
    <Link to={`/remanent/new?tenantId=${encodeURIComponent(tenantId)}`} className="ui-button ui-button--primary ui-button--md">
      <Icon name="plus" /> Nowy remanent
    </Link>
  )
  const empty = list.data?.length === 0

  return (
    <section>
      <header className="page-header received-head">
        <h1>Remanent</h1>
        {empty && !waitingForInvoices ? null : create}
      </header>
      {list.error ? (
        <ErrorBanner message="Nie udało się wczytać listy remanentów." onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton variant="table" columns={columns} label="Wczytywanie remanentów…" />
      ) : empty && waitingForInvoices ? (
        <CompanyStateCard state={state} place="list" summary={summary} credential={credential} />
      ) : empty ? (
        <EmptyState
          icon="clipboard-list"
          title="Nie masz jeszcze remanentu"
          message="Wczytaj pozycje z faktur zakupu, oznacz co zostało na stanie i wydrukuj spis do podpisu."
          actions={<div className="ui-empty-state__actions">{create}</div>}
        />
      ) : (
        <section className="received-list rem-counts" aria-label="Lista remanentów">
          <Table testId="stock-count-list" columns={columns} data={list.data} onRowClick={onRowClick} />
        </section>
      )}
    </section>
  )
}
