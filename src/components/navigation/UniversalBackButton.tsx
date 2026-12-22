'use client';

import React, { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  useNavigationHistory,
  inferParentFallback,
  isSafeInternalUrl,
} from './NavigationHistoryProvider';

export interface UniversalBackButtonProps {
  /** Optional explicit fallback URL when no safe previous screen exists in tab history. */
  fallbackHref?: string;
  /** Optional explicit label suffix (e.g. "Main ERP", "Projects", "Purchase Orders"). */
  fallbackLabel?: string;
  /** Force navigating to fallbackHref instead of previous history entry (e.g. Executive "← Back to Main ERP"). */
  forceFallback?: boolean;
  /** Theme surface variant. */
  variant?: 'dark' | 'light';
  /** Optional custom click handler for modals/drawers/full-screen views. */
  onCustomBack?: () => void;
  /** Custom data-testid for automated verification. */
  testId?: string;
}

export default function UniversalBackButton({
  fallbackHref,
  fallbackLabel,
  forceFallback = false,
  variant = 'dark',
  onCustomBack,
  testId = 'universal-back-button',
}: UniversalBackButtonProps) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { previousEntry, popAndResolvePrevious, getActiveDirtyForm } = useNavigationHistory();
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  const inferred = inferParentFallback(pathname);
  const resolvedFallbackHref = isSafeInternalUrl(fallbackHref) ? fallbackHref! : inferred.href;
  const resolvedFallbackLabel = fallbackLabel || inferred.label;

  const useHistory = !forceFallback && Boolean(previousEntry && isSafeInternalUrl(previousEntry.url));
  const targetLabel = forceFallback
    ? resolvedFallbackLabel
    : useHistory && previousEntry
    ? previousEntry.label
    : resolvedFallbackLabel;

  const buttonText = `← Back to ${targetLabel}`;

  const executeNavigation = () => {
    if (onCustomBack) {
      onCustomBack();
      return;
    }
    if (forceFallback) {
      router.push(resolvedFallbackHref);
      return;
    }
    const popped = popAndResolvePrevious();
    if (popped && isSafeInternalUrl(popped.url)) {
      router.push(popped.url);
      return;
    }
    router.push(resolvedFallbackHref);
  };

  const handleClick = () => {
    const dirty = getActiveDirtyForm();
    if (dirty) {
      setShowUnsavedDialog(true);
      return;
    }
    executeNavigation();
  };

  const activeDirty = showUnsavedDialog ? getActiveDirtyForm() : null;

  const handleSaveAndReturn = async () => {
    if (!activeDirty?.onSaveDraft) return;
    setSavingDraft(true);
    try {
      const ok = await activeDirty.onSaveDraft();
      if (ok !== false) {
        setShowUnsavedDialog(false);
        executeNavigation();
      }
    } finally {
      setSavingDraft(false);
    }
  };

  const handleDiscardAndReturn = () => {
    setShowUnsavedDialog(false);
    executeNavigation();
  };

  const isLight = variant === 'light';

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        aria-label={buttonText}
        onClick={handleClick}
        className="no-print-nav"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          minHeight: '44px',
          minWidth: '44px',
          padding: '8px 14px',
          borderRadius: '8px',
          fontSize: '0.88rem',
          fontWeight: 600,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          transition: 'all 0.15s ease',
          backgroundColor: isLight ? '#f1f5f9' : 'rgba(15, 23, 42, 0.72)',
          color: isLight ? '#0f172a' : '#e2e8f0',
          border: isLight ? '1px solid #cbd5e1' : '1px solid rgba(148, 163, 184, 0.35)',
        }}
      >
        <span>{buttonText}</span>
      </button>

      {showUnsavedDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unsaved-changes-title"
          data-testid="unsaved-changes-dialog"
          className="no-print-nav"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              backgroundColor: '#0f172a',
              color: '#f8fafc',
              border: '1px solid rgba(245, 158, 11, 0.5)',
              borderRadius: '12px',
              padding: '24px',
              width: 'min(460px, 94vw)',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
            }}
          >
            <h3 id="unsaved-changes-title" style={{ margin: '0 0 10px 0', color: '#fde68a', fontSize: '1.1rem' }}>
              UNSAVED CHANGES
            </h3>
            <p style={{ margin: '0 0 20px 0', color: '#cbd5e1', fontSize: '0.92rem', lineHeight: 1.5 }}>
              You have unsaved changes. What would you like to do?
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'flex-end' }}>
              {activeDirty?.onSaveDraft && (
                <button
                  type="button"
                  data-testid="btn-unsaved-save-draft"
                  disabled={savingDraft}
                  onClick={handleSaveAndReturn}
                  style={{
                    minHeight: '44px',
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#10b981',
                    color: '#000',
                    fontWeight: 700,
                    cursor: savingDraft ? 'not-allowed' : 'pointer',
                  }}
                >
                  {savingDraft ? 'Saving Draft...' : 'Save Draft and Return'}
                </button>
              )}
              <button
                type="button"
                data-testid="btn-unsaved-discard"
                onClick={handleDiscardAndReturn}
                style={{
                  minHeight: '44px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: '1px solid #f59e0b',
                  backgroundColor: 'rgba(245, 158, 11, 0.14)',
                  color: '#fde68a',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Discard Changes and Return
              </button>
              <button
                type="button"
                data-testid="btn-unsaved-continue"
                onClick={() => setShowUnsavedDialog(false)}
                style={{
                  minHeight: '44px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#3b82f6',
                  color: '#fff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Continue Editing
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
