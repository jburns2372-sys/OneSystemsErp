'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, MoreHorizontal } from 'lucide-react';

export interface ErpActionMenuItem {
  id: string;
  label: string;
  href?: string;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  badge?: string;
}

export default function ErpActionMenu({
  label,
  items,
  variant = 'secondary',
  size = 'sm',
  iconOnly = false,
  align = 'right',
  testId,
}: {
  label: string;
  items: ErpActionMenuItem[];
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'xs' | 'sm';
  iconOnly?: boolean;
  align?: 'left' | 'right';
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const computePos = () => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 228;
    const estHeight = Math.min(340, items.length * 36 + 24);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openAbove = spaceBelow < estHeight && rect.top > estHeight;
    const top = openAbove ? Math.max(8, rect.top - estHeight - 6) : Math.min(window.innerHeight - 40, rect.bottom + 6);
    const rawLeft = align === 'right' ? rect.right - menuWidth : rect.left;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rawLeft));
    setMenuPos({ top, left });
  };

  useEffect(() => {
    if (!open) return;
    computePos();
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScrollResize = () => computePos();
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', onScrollResize);
    window.addEventListener('scroll', onScrollResize, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
      window.removeEventListener('resize', onScrollResize);
      window.removeEventListener('scroll', onScrollResize, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, align, items.length]);

  if (!items || items.length === 0) return null;

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-block' }} data-testid={testId}>
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`erp-btn erp-btn-${variant} erp-btn-${size}`}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap' }}
      >
        {iconOnly ? (
          <MoreHorizontal size={15} />
        ) : (
          <>
            <span>{label}</span>
            <ChevronDown size={13} />
          </>
        )}
      </button>

      {open && (
        <div
          role="menu"
          style={{
            position: 'fixed',
            top: menuPos ? `${menuPos.top}px` : undefined,
            left: menuPos ? `${menuPos.left}px` : undefined,
            width: '228px',
            maxHeight: '70vh',
            overflowY: 'auto',
            backgroundColor: '#0f172a',
            border: '1px solid rgba(148, 163, 184, 0.3)',
            borderRadius: '10px',
            padding: '6px',
            boxShadow: '0 16px 36px rgba(0, 0, 0, 0.65)',
            zIndex: 120,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
        >
          {items.map((item) => {
            const commonStyle: React.CSSProperties = {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              width: '100%',
              padding: '7px 10px',
              borderRadius: '6px',
              fontSize: '0.8rem',
              fontWeight: 600,
              textAlign: 'left',
              textDecoration: 'none',
              background: 'transparent',
              border: 'none',
              cursor: item.disabled ? 'not-allowed' : 'pointer',
              opacity: item.disabled ? 0.5 : 1,
              color: item.danger ? '#fca5a5' : '#e2e8f0',
              whiteSpace: 'nowrap',
            };
            return (
              <React.Fragment key={item.id}>
                {item.dividerBefore && (
                  <div style={{ height: '1px', background: 'rgba(148, 163, 184, 0.16)', margin: '4px 0' }} />
                )}
                {item.href && !item.disabled ? (
                  <Link
                    href={item.href}
                    role="menuitem"
                    onClick={() => setOpen(false)}
                    style={commonStyle}
                  >
                    <span>{item.label}</span>
                    {item.badge && (
                      <span style={{ fontSize: '0.68rem', color: '#67e8f9', background: 'rgba(34,211,238,0.12)', padding: '1px 6px', borderRadius: '999px' }}>
                        {item.badge}
                      </span>
                    )}
                  </Link>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(false);
                      item.onClick?.();
                    }}
                    style={commonStyle}
                  >
                    <span>{item.label}</span>
                    {item.badge && (
                      <span style={{ fontSize: '0.68rem', color: '#67e8f9', background: 'rgba(34,211,238,0.12)', padding: '1px 6px', borderRadius: '999px' }}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
