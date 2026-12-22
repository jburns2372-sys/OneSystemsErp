'use client';

import React, { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { FiSave, FiSend, FiShield, FiAlertTriangle, FiSearch, FiClipboard } from 'react-icons/fi';
import {
  submitProjectAccomplishmentAction,
  checkAccomplishmentValidationAction,
} from '@/app/actions/projectAccomplishmentActions';
import { useUnsavedChangesGuard } from '@/components/navigation/NavigationHistoryProvider';
import type { AccomplishmentValidationResult } from '@/lib/accomplishments/validation-engine';

export interface BoqEncodingItem {
  id: string;
  itemCode: string;
  category: string;
  description: string;
  unit: string;
  measurementMethod: 'UNIT_RATE' | 'LUMP_SUM_PCT';
  originalQuantity: number;
  approvedVoQuantity: number;
  contractQuantity: number;
  previousQuantity: number;
  pendingQuantity: number;
  remainingQuantity: number;
  unitCost: number | null;
  revisedContractAmount: number | null;
  scheduleActivityName: string | null;
}

export interface ExistingDraftData {
  id: string;
  billingPeriod: string;
  accomplishmentDate: string;
  remarks: string;
  claims: Record<string, number>;
}

const php = (val: number | null | undefined) =>
  val === null || val === undefined || !Number.isFinite(val)
    ? 'Restricted'
    : new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(val);

export default function AccomplishmentForm({
  projectId,
  projectName,
  boqItems,
  existingDraft = null,
  canViewRates = true,
}: {
  projectId: string;
  projectName?: string;
  boqItems: BoqEncodingItem[];
  existingDraft?: ExistingDraftData | null;
  canViewRates?: boolean;
}) {
  const router = useRouter();
  const submittingRef = useRef(false);
  const qtyInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const defaultRef = useMemo(() => {
    if (existingDraft?.billingPeriod) return existingDraft.billingPeriod;
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `ACC-${ym}-${rand}`;
  }, [existingDraft]);

  const [billingPeriod, setBillingPeriod] = useState(defaultRef);
  const [accomplishmentDate, setAccomplishmentDate] = useState(
    existingDraft?.accomplishmentDate || new Date().toISOString().split('T')[0]
  );
  const [workZone, setWorkZone] = useState('');
  const [remarks, setRemarks] = useState(existingDraft?.remarks || '');
  const [claims, setClaims] = useState<Record<string, number>>(existingDraft?.claims || {});
  const [lineRemarks, setLineRemarks] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [currentOnly, setCurrentOnly] = useState(false);
  const [showSecondaryCols, setShowSecondaryCols] = useState(true);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [validationResult, setValidationResult] = useState<AccomplishmentValidationResult | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savedSuccessfully, setSavedSuccessfully] = useState(false);

  const hasPositiveClaim = useMemo(
    () => Object.values(claims).some((v) => Number.isFinite(v) && v > 0),
    [claims]
  );

  // Protect unsaved changes with Section 62.18.6 Universal Back Button dialog!
  useUnsavedChangesGuard(
    `accomplishment-form-${projectId}`,
    !savedSuccessfully && (hasPositiveClaim || Boolean(remarks.trim()) || Boolean(workZone.trim()))
  );

  const categories = useMemo(
    () => ['ALL', ...Array.from(new Set(boqItems.map((b) => b.category || 'General Works')))],
    [boqItems]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return boqItems.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (incompleteOnly && item.remainingQuantity <= 0.0001) return false;
      if (currentOnly && !(claims[item.id] > 0)) return false;
      if (!q) return true;
      return (
        item.itemCode.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.scheduleActivityName || '').toLowerCase().includes(q)
      );
    });
  }, [boqItems, search, categoryFilter, incompleteOnly, currentOnly, claims]);

  const handleQtyChange = (id: string, raw: string) => {
    const parsed = parseFloat(raw);
    setClaims((prev) => ({ ...prev, [id]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 }));
    setValidationResult(null);
  };

  // Lump-sum incremental percentage helper (converts % cleanly into proportional qty without double-applying %)
  const handlePercentIncrement = (item: BoqEncodingItem, pctRaw: string) => {
    const incPct = parseFloat(pctRaw);
    if (!Number.isFinite(incPct) || incPct < 0) {
      setClaims((prev) => ({ ...prev, [item.id]: 0 }));
      return;
    }
    const qty = item.contractQuantity > 0 ? Number(((item.contractQuantity * incPct) / 100).toFixed(4)) : 0;
    setClaims((prev) => ({ ...prev, [item.id]: qty }));
    setValidationResult(null);
  };

  const totalCurrentAmount = useMemo(() => {
    if (!canViewRates) return null;
    let total = 0;
    for (const item of boqItems) {
      const q = claims[item.id] || 0;
      if (q > 0 && item.unitCost !== null) {
        total += q * item.unitCost;
      }
    }
    return Number(total.toFixed(2));
  }, [boqItems, claims, canViewRates]);

  const buildPayload = (mode: 'DRAFT' | 'SUBMITTED') => {
    const items = boqItems
      .filter((it) => Number(claims[it.id] || 0) > 0)
      .map((it) => ({
        boqItemId: it.id,
        currentQuantityClaimed: Number(claims[it.id]),
        remarks: lineRemarks[it.id]?.trim() || null,
      }));
    return {
      projectId,
      billingPeriod: billingPeriod.trim(),
      accomplishmentDate,
      workZone: workZone.trim() || null,
      remarks: remarks.trim() || null,
      mode,
      draftId: existingDraft?.id || null,
      items,
    };
  };

  const handleRunValidationCheck = async () => {
    setIsChecking(true);
    try {
      const res = await checkAccomplishmentValidationAction(buildPayload('SUBMITTED'));
      if (!res.success) {
        toast.error(res.error);
      } else {
        setValidationResult(res.validation);
        if (res.validation.overallStatus === 'GREEN') {
          toast.success('CHECK ACCOMPLISHMENT: GREEN — All deterministic checks passed.');
        } else if (res.validation.overallStatus === 'AMBER') {
          toast.warning(`CHECK ACCOMPLISHMENT: AMBER — ${res.validation.summary.amberCount} review item(s).`);
        } else {
          toast.error(`CHECK ACCOMPLISHMENT: RED — ${res.validation.summary.redCount} blocking rule violation(s).`);
        }
      }
    } finally {
      setIsChecking(false);
    }
  };

  const handleSave = async (mode: 'DRAFT' | 'SUBMITTED') => {
    if (submittingRef.current) return;
    if (!billingPeriod.trim()) return toast.error('Enter an accomplishment period / reference.');

    const payload = buildPayload(mode);
    if (payload.items.length === 0) {
      return toast.error('Enter at least one positive quantity on an eligible BOQ line.');
    }

    for (const line of payload.items) {
      const boq = boqItems.find((b) => b.id === line.boqItemId);
      if (!boq) continue;
      const projected = boq.previousQuantity + boq.pendingQuantity + line.currentQuantityClaimed;
      if (boq.contractQuantity > 0 && projected > boq.contractQuantity + 0.0001) {
        return toast.error(
          `${boq.itemCode}: Quantity exceeds remaining eligible balance (max ${boq.remainingQuantity.toFixed(2)} ${boq.unit}).`
        );
      }
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const result = await submitProjectAccomplishmentAction(payload);
      if (!result.success) {
        toast.error(result.error || 'Failed to save accomplishment.');
        return;
      }
      setSavedSuccessfully(true);
      toast.success(
        mode === 'DRAFT'
          ? `Draft saved (${result.itemCount} item(s)). You may safely reload or resume later.`
          : `Accomplishment submitted for independent inspection (${result.itemCount} item(s)).`
      );
      router.push(
        mode === 'DRAFT'
          ? `/accomplishments/${projectId}/new?draftId=${result.accomplishmentId}`
          : `/accomplishments?projectId=${projectId}&tab=inspection`
      );
      router.refresh();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save accomplishment.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleApplyPaste = () => {
    const codeToItem = new Map(boqItems.map((b) => [b.itemCode.trim().toLowerCase(), b]));
    const lines = pasteText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const nextClaims = { ...claims };
    let matched = 0;
    for (const line of lines) {
      const parts = line.split(/\t|,/).map((p) => p.trim());
      if (parts.length < 2) continue;
      const item = codeToItem.get(parts[0].toLowerCase());
      const qty = parseFloat(parts[1]);
      if (item && Number.isFinite(qty) && qty >= 0) {
        nextClaims[item.id] = qty;
        matched++;
      }
    }
    setClaims(nextClaims);
    setShowPasteModal(false);
    setPasteText('');
    toast.success(`Imported ${matched} BOQ quantity row(s) from pasted data.`);
  };

  return (
    <div
      data-testid="boq-accomplishment-worksheet"
      style={{
        background: 'var(--bg-secondary)',
        borderRadius: '14px',
        border: '1px solid var(--glass-border)',
        overflow: 'hidden',
      }}
    >
      {/* Header Metadata Controls */}
      <div
        style={{
          padding: '18px 20px',
          borderBottom: '1px solid var(--glass-border)',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '14px',
          alignItems: 'end',
        }}
      >
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', color: '#94a3b8', marginBottom: '4px' }}>
            Accomplishment Reference / Period *
          </label>
          <input
            data-testid="input-acc-billing-period"
            type="text"
            value={billingPeriod}
            onChange={(e) => setBillingPeriod(e.target.value)}
            placeholder="e.g. Month 2 / Claim 2"
            style={{ width: '100%', minHeight: '44px' }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', color: '#94a3b8', marginBottom: '4px' }}>
            Measurement Cut-Off Date *
          </label>
          <input
            data-testid="input-acc-date"
            type="date"
            value={accomplishmentDate}
            onChange={(e) => setAccomplishmentDate(e.target.value)}
            style={{ width: '100%', minHeight: '44px' }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', color: '#94a3b8', marginBottom: '4px' }}>
            Work Location / Zone
          </label>
          <input
            data-testid="input-acc-zone"
            type="text"
            value={workZone}
            onChange={(e) => setWorkZone(e.target.value)}
            placeholder="e.g. 2F East Wing / Sta. 0+200"
            style={{ width: '100%', minHeight: '44px' }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', color: '#94a3b8', marginBottom: '4px' }}>
            Field Remarks / Evidence Reference
          </label>
          <input
            data-testid="input-acc-remarks"
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Measurement sheet / site log ref"
            style={{ width: '100%', minHeight: '44px' }}
          />
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>Current Claimed Value ({projectName || 'Project'})</div>
          <div data-testid="acc-live-total" style={{ fontSize: '1.45rem', fontWeight: 800, color: '#34d399', marginTop: '4px' }}>
            {php(totalCurrentAmount)}
          </div>
        </div>
      </div>

      {/* Filter & Utility Toolbar */}
      <div
        style={{
          padding: '12px 20px',
          borderBottom: '1px solid var(--glass-border)',
          background: 'rgba(0,0,0,0.2)',
          display: 'flex',
          gap: '10px',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', flex: '1 1 320px' }}>
          <div style={{ position: 'relative', minWidth: '220px', flex: '1 1 220px', maxWidth: '340px' }}>
            <FiSearch style={{ position: 'absolute', left: '12px', top: '13px', color: '#94a3b8' }} />
            <input
              type="text"
              placeholder="Search BOQ code, description, activity..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: '100%', paddingLeft: '36px' }}
            />
          </div>
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} style={{ minHeight: '40px' }}>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'ALL' ? 'All Work Categories' : cat}
              </option>
            ))}
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: '#cbd5e1', cursor: 'pointer' }}>
            <input type="checkbox" checked={incompleteOnly} onChange={(e) => setIncompleteOnly(e.target.checked)} />
            Incomplete only
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: '#cbd5e1', cursor: 'pointer' }}>
            <input type="checkbox" checked={currentOnly} onChange={(e) => setCurrentOnly(e.target.checked)} />
            Current qty only
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: '#cbd5e1', cursor: 'pointer' }}>
            <input type="checkbox" checked={showSecondaryCols} onChange={(e) => setShowSecondaryCols(e.target.checked)} />
            Show secondary columns
          </label>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setShowPasteModal(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              minHeight: '40px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: '1px solid var(--glass-border)',
              background: 'rgba(255,255,255,0.06)',
              color: '#e2e8f0',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <FiClipboard size={14} /> Paste Excel / CSV
          </button>
          <button
            type="button"
            data-testid="btn-check-accomplishment"
            disabled={isChecking}
            onClick={handleRunValidationCheck}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              minHeight: '40px',
              padding: '6px 14px',
              borderRadius: '8px',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              background: 'rgba(14, 165, 233, 0.16)',
              color: '#7dd3fc',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <FiShield size={14} /> {isChecking ? 'Checking...' : 'CHECK ACCOMPLISHMENT'}
          </button>
        </div>
      </div>

      {/* Deterministic Validation Panel (GREEN / AMBER / RED) */}
      {validationResult && (
        <div
          data-testid="acc-validation-result-panel"
          style={{
            margin: '14px 20px 0',
            padding: '14px 16px',
            borderRadius: '10px',
            background:
              validationResult.overallStatus === 'RED'
                ? 'rgba(239, 68, 68, 0.14)'
                : validationResult.overallStatus === 'AMBER'
                ? 'rgba(245, 158, 11, 0.14)'
                : 'rgba(16, 185, 129, 0.14)',
            border:
              validationResult.overallStatus === 'RED'
                ? '1px solid rgba(239, 68, 68, 0.45)'
                : validationResult.overallStatus === 'AMBER'
                ? '1px solid rgba(245, 158, 11, 0.45)'
                : '1px solid rgba(16, 185, 129, 0.45)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <strong style={{ color: '#fff', fontSize: '0.9rem' }}>
              Validation Classification: {validationResult.overallStatus} (RED: {validationResult.summary.redCount} · AMBER: {validationResult.summary.amberCount} · GREEN: {validationResult.summary.greenCount})
            </strong>
            <span style={{ fontSize: '0.75rem', color: '#cbd5e1' }}>{validationResult.aiAdvisoryNote}</span>
          </div>
          <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.82rem', color: '#e2e8f0' }}>
            {validationResult.findings.map((f, idx) => (
              <li key={idx} style={{ marginBottom: '4px' }}>
                <strong>[{f.severity} · {f.code}]</strong> {f.reason} — <em>{f.recommendedAction}</em> ({f.responsibleRole})
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 14-Column BOQ Encoding Worksheet (Sticky Header, Keyboard Nav) */}
      <div style={{ overflowX: 'auto', maxHeight: '62vh' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
          <thead style={{ position: 'sticky', top: 0, zIndex: 5, background: '#0f172a' }}>
            <tr style={{ borderBottom: '1px solid var(--glass-border)', color: '#94a3b8', textAlign: 'left' }}>
              <th style={{ padding: '12px 10px' }}>1. Code</th>
              <th style={{ padding: '12px 10px' }}>2. Description</th>
              <th style={{ padding: '12px 10px' }}>3. Unit</th>
              <th style={{ padding: '12px 10px', textAlign: 'right' }}>4. Revised Qty</th>
              <th style={{ padding: '12px 10px', textAlign: 'right' }}>5. Prev Approved</th>
              {showSecondaryCols && <th style={{ padding: '12px 10px', textAlign: 'right' }}>6. Other Pending</th>}
              <th style={{ padding: '12px 10px', textAlign: 'right', color: '#34d399' }}>7. This Period Qty *</th>
              {showSecondaryCols && <th style={{ padding: '12px 10px', textAlign: 'right' }}>8. Cum. Qty</th>}
              <th style={{ padding: '12px 10px', textAlign: 'right' }}>9. Remaining</th>
              <th style={{ padding: '12px 10px', textAlign: 'right' }}>10. Cum. %</th>
              {canViewRates && showSecondaryCols && <th style={{ padding: '12px 10px', textAlign: 'right' }}>11. Contract Rate</th>}
              {canViewRates && <th style={{ padding: '12px 10px', textAlign: 'right' }}>12. Current Amt</th>}
              {showSecondaryCols && <th style={{ padding: '12px 10px' }}>13. Evidence / Note</th>}
              <th style={{ padding: '12px 10px' }}>14. Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map((item, rowIdx) => {
              const claim = claims[item.id] || 0;
              const cumQty = Number((item.previousQuantity + claim).toFixed(4));
              const remAfter = Math.max(0, Number((item.contractQuantity - item.previousQuantity - item.pendingQuantity - claim).toFixed(4)));
              const cumPct = item.contractQuantity > 0 ? Number(((cumQty / item.contractQuantity) * 100).toFixed(2)) : 0;
              const isOver = item.contractQuantity > 0 && item.previousQuantity + item.pendingQuantity + claim > item.contractQuantity + 0.0001;
              const isScopeException = item.contractQuantity > 0 && item.previousQuantity > item.contractQuantity + 0.0001;
              const currAmt = item.unitCost !== null ? Number((claim * item.unitCost).toFixed(2)) : null;

              return (
                <tr
                  key={item.id}
                  data-testid={`boq-encode-row-${item.itemCode}`}
                  style={{
                    borderBottom: '1px solid rgba(255,255,255,0.06)',
                    background: isOver || isScopeException ? 'rgba(239, 68, 68, 0.12)' : claim > 0 ? 'rgba(16, 185, 129, 0.06)' : 'transparent',
                  }}
                >
                  <td style={{ padding: '10px', fontWeight: 700, color: '#38bdf8', whiteSpace: 'nowrap' }}>{item.itemCode}</td>
                  <td style={{ padding: '10px', color: '#f8fafc', minWidth: '200px', maxWidth: '280px' }}>
                    <div>{item.description}</div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                      {item.category} · {item.measurementMethod === 'LUMP_SUM_PCT' ? 'Lump Sum' : 'Unit Rate'}
                    </div>
                  </td>
                  <td style={{ padding: '10px', color: '#cbd5e1', whiteSpace: 'nowrap' }}>{item.unit}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: '#f8fafc' }}>{item.contractQuantity}</td>
                  <td style={{ padding: '10px', textAlign: 'right', color: '#34d399' }}>{item.previousQuantity}</td>
                  {showSecondaryCols && (
                    <td style={{ padding: '10px', textAlign: 'right', color: item.pendingQuantity > 0 ? '#fbbf24' : '#64748b' }}>
                      {item.pendingQuantity}
                    </td>
                  )}
                  <td style={{ padding: '10px', textAlign: 'right', minWidth: '130px' }}>
                    <input
                      ref={(el) => {
                        qtyInputRefs.current[rowIdx] = el;
                      }}
                      data-testid={`input-qty-${item.itemCode}`}
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={isScopeException || item.remainingQuantity <= 0.0001}
                      value={claim || ''}
                      onChange={(e) => handleQtyChange(item.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'ArrowDown') {
                          e.preventDefault();
                          qtyInputRefs.current[rowIdx + 1]?.focus();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          qtyInputRefs.current[rowIdx - 1]?.focus();
                        }
                      }}
                      style={{
                        width: '100px',
                        minHeight: '44px',
                        textAlign: 'right',
                        borderColor: isOver ? '#ef4444' : claim > 0 ? '#10b981' : undefined,
                      }}
                    />
                    {item.measurementMethod === 'LUMP_SUM_PCT' && item.remainingQuantity > 0 && (
                      <div style={{ marginTop: '4px', fontSize: '0.7rem', color: '#94a3b8' }}>
                        or %:{' '}
                        <input
                          data-testid={`input-pct-${item.itemCode}`}
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          placeholder="%"
                          onChange={(e) => handlePercentIncrement(item, e.target.value)}
                          style={{ width: '58px', padding: '3px 6px', fontSize: '0.75rem', textAlign: 'right' }}
                        />
                      </div>
                    )}
                  </td>
                  {showSecondaryCols && <td style={{ padding: '10px', textAlign: 'right', color: '#e2e8f0' }}>{cumQty}</td>}
                  <td style={{ padding: '10px', textAlign: 'right', color: isOver ? '#fca5a5' : '#cbd5e1', fontWeight: 600 }}>{remAfter}</td>
                  <td style={{ padding: '10px', textAlign: 'right', fontWeight: 700, color: isOver ? '#fca5a5' : '#38bdf8' }}>{cumPct}%</td>
                  {canViewRates && showSecondaryCols && (
                    <td style={{ padding: '10px', textAlign: 'right', color: '#cbd5e1', whiteSpace: 'nowrap' }}>{php(item.unitCost)}</td>
                  )}
                  {canViewRates && (
                    <td style={{ padding: '10px', textAlign: 'right', fontWeight: 700, color: '#4ade80', whiteSpace: 'nowrap' }}>
                      {php(currAmt)}
                    </td>
                  )}
                  {showSecondaryCols && (
                    <td style={{ padding: '10px', minWidth: '140px' }}>
                      <input
                        type="text"
                        placeholder="Photo / log note"
                        value={lineRemarks[item.id] || ''}
                        onChange={(e) => setLineRemarks((p) => ({ ...p, [item.id]: e.target.value }))}
                        style={{ width: '100%', padding: '6px 8px', fontSize: '0.76rem' }}
                      />
                    </td>
                  )}
                  <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                    {isScopeException ? (
                      <span style={{ color: '#fca5a5', fontWeight: 700 }}>RED · Scope Exception</span>
                    ) : isOver ? (
                      <span style={{ color: '#fca5a5', fontWeight: 700 }}>
                        <FiAlertTriangle style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                        RED · Over 100%
                      </span>
                    ) : item.remainingQuantity <= 0.0001 ? (
                      <span style={{ color: '#64748b' }}>100% Complete</span>
                    ) : claim > 0 ? (
                      <span style={{ color: '#34d399', fontWeight: 700 }}>GREEN · Ready</span>
                    ) : (
                      <span style={{ color: '#94a3b8' }}>Eligible</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footer Actions */}
      <div
        style={{
          padding: '16px 20px',
          borderTop: '1px solid var(--glass-border)',
          background: 'rgba(0,0,0,0.3)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ fontSize: '0.82rem', color: '#94a3b8' }}>
          Only changed or claimed BOQ rows need entry. Server independently validates all ceilings, pending claims, and rates.
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="btn-save-acc-draft"
            disabled={isSubmitting}
            onClick={() => handleSave('DRAFT')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              minHeight: '44px',
              padding: '10px 18px',
              borderRadius: '10px',
              border: '1px solid rgba(148, 163, 184, 0.4)',
              background: 'rgba(15, 23, 42, 0.8)',
              color: '#e2e8f0',
              fontWeight: 700,
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
            }}
          >
            <FiSave size={16} /> Save Draft
          </button>
          <button
            type="button"
            data-testid="btn-submit-acc-inspection"
            disabled={isSubmitting}
            onClick={() => handleSave('SUBMITTED')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              minHeight: '44px',
              padding: '10px 20px',
              borderRadius: '10px',
              border: 'none',
              background: 'linear-gradient(135deg, #059669, #10b981)',
              color: '#fff',
              fontWeight: 700,
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
              opacity: isSubmitting ? 0.65 : 1,
            }}
          >
            <FiSend size={16} /> {isSubmitting ? 'Submitting...' : 'Submit for Inspection'}
          </button>
        </div>
      </div>

      {/* Controlled Excel Paste Modal */}
      {showPasteModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
          }}
        >
          <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '14px', padding: '22px', width: 'min(520px, 95vw)' }}>
            <h3 style={{ margin: '0 0 8px', color: '#fff' }}>Paste BOQ Quantities (Excel TSV / CSV)</h3>
            <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: '#94a3b8' }}>
              Paste two columns: <code>BOQ_CODE</code> and <code>THIS_PERIOD_QTY</code> separated by tab or comma (one item per line).
            </p>
            <textarea
              rows={7}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'CGRP-001\t5\nCGRP-002\t10'}
              style={{ width: '100%', fontFamily: 'monospace', marginBottom: '14px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid var(--glass-border)', background: 'transparent', color: '#cbd5e1', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyPaste}
                style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
              >
                Apply to Worksheet
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
