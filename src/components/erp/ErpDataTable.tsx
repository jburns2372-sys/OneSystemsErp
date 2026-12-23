'use client';

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';

export interface ErpColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'center' | 'right';
  sortable?: boolean;
  sortValue?: (row: T) => string | number | null | undefined;
  render: (row: T) => React.ReactNode;
  minWidth?: string;
  width?: string;
  className?: string;
}

export default function ErpDataTable<T extends { id?: string | number }>({
  columns,
  rows,
  rowKey,
  emptyMessage = 'No records match the current scope and filters.',
  footer,
  onRowClick,
  pageSize = 25,
  showPagination = true,
  initialSortKey,
  initialSortDir = 'asc',
  testId,
}: {
  columns: ErpColumn<T>[];
  rows: T[];
  rowKey?: (row: T, idx: number) => string;
  emptyMessage?: string;
  footer?: React.ReactNode;
  onRowClick?: (row: T) => void;
  pageSize?: number;
  showPagination?: boolean;
  initialSortKey?: string;
  initialSortDir?: 'asc' | 'desc';
  testId?: string;
}) {
  const [sortKey, setSortKey] = useState<string | null>(initialSortKey || null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialSortDir);
  const [page, setPage] = useState(1);

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return rows;
    const getter = col.sortValue || ((r: any) => r[sortKey]);
    return [...rows].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const as = String(av).toLowerCase();
      const bs = String(bv).toLowerCase();
      return sortDir === 'asc' ? as.localeCompare(bs) : bs.localeCompare(as);
    });
  }, [rows, sortKey, sortDir, columns]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = showPagination
    ? sortedRows.slice((safePage - 1) * pageSize, safePage * pageSize)
    : sortedRows;

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  return (
    <div className="erp-table-wrap" data-testid={testId}>
      <div className="erp-table-scroll">
        <table className="erp-table">
          <thead>
            <tr>
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    style={{
                      textAlign: col.align || 'left',
                      minWidth: col.minWidth,
                      width: col.width,
                    }}
                    className={col.sortable ? 'sortable' : undefined}
                    onClick={col.sortable ? () => toggleSort(col.key) : undefined}
                  >
                    <span className="erp-th-inner" style={{ justifyContent: col.align === 'right' ? 'flex-end' : col.align === 'center' ? 'center' : 'flex-start' }}>
                      <span>{col.label}</span>
                      {col.sortable && (
                        <span className="erp-sort-icon" aria-hidden="true">
                          {isSorted ? (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} />}
                        </span>
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="erp-table-empty">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              pageRows.map((row, idx) => (
                <tr
                  key={rowKey ? rowKey(row, idx) : String(row.id ?? idx)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={onRowClick ? 'clickable' : undefined}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      style={{ textAlign: col.align || 'left' }}
                      className={col.className}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {footer && <tfoot>{footer}</tfoot>}
        </table>
      </div>

      {showPagination && sortedRows.length > 0 && (
        <div className="erp-pagination">
          <span className="erp-muted-count">
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, sortedRows.length)} of {sortedRows.length} record{sortedRows.length === 1 ? '' : 's'}
          </span>
          {totalPages > 1 && (
            <div className="erp-pagination-controls">
              <button
                type="button"
                className="erp-btn erp-btn-secondary erp-btn-xs"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={13} /> Prev
              </button>
              <span className="erp-page-indicator">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                className="erp-btn erp-btn-secondary erp-btn-xs"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next <ChevronRight size={13} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
