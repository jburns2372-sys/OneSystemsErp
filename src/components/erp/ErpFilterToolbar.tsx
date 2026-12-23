'use client';

import React from 'react';
import { Search, X } from 'lucide-react';

export interface ErpFilterOption {
  value: string;
  label: string;
}

export interface ErpFilterDef {
  id: string;
  label: string;
  value: string;
  options: ErpFilterOption[];
  onChange: (value: string) => void;
}

export default function ErpFilterToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search records…',
  filters = [],
  rightSlot,
  resultCount,
  onReset,
}: {
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filters?: ErpFilterDef[];
  rightSlot?: React.ReactNode;
  resultCount?: string;
  onReset?: () => void;
}) {
  const hasActiveFilters =
    Boolean(searchValue && searchValue.trim()) ||
    filters.some((f) => f.value && f.value !== 'ALL' && f.value !== '');

  return (
    <div className="erp-toolbar">
      <div className="erp-toolbar-left">
        {onSearchChange && (
          <div className="erp-search-box">
            <Search size={14} className="erp-search-icon" aria-hidden="true" />
            <input
              type="search"
              value={searchValue || ''}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="erp-search-input"
            />
            {searchValue && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => onSearchChange('')}
                className="erp-search-clear"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}
        {filters.map((f) => (
          <select
            key={f.id}
            aria-label={f.label}
            value={f.value}
            onChange={(e) => f.onChange(e.target.value)}
            className="erp-filter-select"
          >
            {f.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ))}
        {onReset && hasActiveFilters && (
          <button type="button" onClick={onReset} className="erp-btn erp-btn-ghost erp-btn-xs">
            Reset filters
          </button>
        )}
        {resultCount && <span className="erp-muted-count">{resultCount}</span>}
      </div>
      {rightSlot && <div className="erp-toolbar-right">{rightSlot}</div>}
    </div>
  );
}
