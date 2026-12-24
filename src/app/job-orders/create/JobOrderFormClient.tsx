// @ts-nocheck
'use client';

import React, { useState, useEffect } from 'react';
import { createJobOrder, updateJobOrder, getConsolidatedBoqItemsByProjectId } from '@/app/actions/jobOrderActions';
import { InheritedProjectField } from '@/components/project-scope/ProjectContextBanner';
import { useRouter } from 'next/navigation';
import { ErpFormSection, ErpFormField, ErpFormActions, formatPhp } from '@/components/erp';

interface SelectedBoqItem {
  id: string;
  joCost: number;
}

export default function JobOrderFormClient({
  projects,
  subcontractors,
  initialData,
  activeProject = null,
}: {
  projects: any[];
  subcontractors: any[];
  initialData?: any;
  activeProject?: { id: string; name: string; status?: string | null; contractNumber?: string | null } | null;
}) {
  const router = useRouter();
  const [scopeDrifted, setScopeDrifted] = useState(false);

  const defaultFormState = {
    projectId: activeProject?.id || '',
    subcontractorId: '',
    jobNumber: '',
    boqReferenceIds: [] as string[],
    description: '',
    jobOrderType: 'LABOR_ONLY',
    location: '',
    contractAmount: 0,
    paymentBasis: 'MILESTONE',
    materialResponsibility: 'COMPANY_SUPPLIED',
    startDate: '',
    durationDays: '',
    completionDate: '',
  };

  const [formData, setFormData] = useState(() => {
    if (initialData) {
      const start = initialData.startDate ? new Date(initialData.startDate) : null;
      const end = initialData.completionDate ? new Date(initialData.completionDate) : null;

      let duration = '';
      if (start && end && !isNaN(start.getTime()) && !isNaN(end.getTime())) {
        const diffTime = Math.abs(end.getTime() - start.getTime());
        duration = Math.ceil(diffTime / (1000 * 60 * 60 * 24)).toString();
      }

      return {
        ...defaultFormState,
        ...initialData,
        boqReferenceIds: initialData.boqReferenceIds || [],
        startDate: start && !isNaN(start.getTime()) ? start.toISOString().split('T')[0] : '',
        completionDate: end && !isNaN(end.getTime()) ? end.toISOString().split('T')[0] : '',
        durationDays: duration,
      };
    }
    return defaultFormState;
  });

  const [isOneLot, setIsOneLot] = useState(() => initialData?.boqReferenceIds?.includes('1_LOT') || false);
  const [lumpSumValue, setLumpSumValue] = useState(initialData?.contractAmount || 0);
  const [selectedBoqItems, setSelectedBoqItems] = useState<SelectedBoqItem[]>([]);

  useEffect(() => {
    if (!initialData) {
      setFormData((prev) => ({ ...prev, jobNumber: `JO-${Math.floor(Date.now() / 1000)}` }));
    }
  }, [initialData]);

  useEffect(() => {
    if (formData.startDate && formData.durationDays) {
      const start = new Date(formData.startDate);
      if (!isNaN(start.getTime())) {
        const duration = parseInt(formData.durationDays.toString(), 10);
        if (!isNaN(duration) && duration > 0) {
          const completion = new Date(start);
          completion.setDate(completion.getDate() + duration);

          const yyyy = completion.getFullYear();
          const mm = String(completion.getMonth() + 1).padStart(2, '0');
          const dd = String(completion.getDate()).padStart(2, '0');

          setFormData((prev) => ({
            ...prev,
            completionDate: `${yyyy}-${mm}-${dd}`,
          }));
        }
      }
    }
  }, [formData.startDate, formData.durationDays]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [boqItems, setBoqItems] = useState<any[]>([]);

  const JOB_ORDER_THRESHOLD = 250000;

  useEffect(() => {
    async function fetchBoqItems() {
      if (formData.projectId) {
        const res = await getConsolidatedBoqItemsByProjectId(formData.projectId);
        if (res.success && res.items) {
          setBoqItems(res.items);
        } else {
          setBoqItems([]);
        }
      } else {
        setBoqItems([]);
      }
    }
    fetchBoqItems();
  }, [formData.projectId]);

  useEffect(() => {
    if (isOneLot) {
      setFormData((prev) => ({ ...prev, contractAmount: lumpSumValue }));
    } else if (selectedBoqItems.length > 0) {
      const total = selectedBoqItems.reduce((sum, item) => sum + (item.joCost || 0), 0);
      setFormData((prev) => ({ ...prev, contractAmount: total }));
    }
  }, [selectedBoqItems, isOneLot, lumpSumValue]);

  useEffect(() => {
    const uniqueIds = new Set();
    const deduped = selectedBoqItems.filter((item) => {
      if (uniqueIds.has(item.id)) return false;
      uniqueIds.add(item.id);
      return true;
    });
    if (deduped.length !== selectedBoqItems.length) {
      setSelectedBoqItems(deduped);
    }
  }, [selectedBoqItems]);

  useEffect(() => {
    const ids = selectedBoqItems.map((s) => s.id);
    if (isOneLot) {
      setFormData((prev) => ({ ...prev, boqReferenceIds: ['1_LOT', ...Array.from(new Set(ids))] }));
    } else if (ids.length > 0) {
      setFormData((prev) => ({ ...prev, boqReferenceIds: Array.from(new Set(ids)) }));
    } else {
      setFormData((prev) => ({ ...prev, boqReferenceIds: [] }));
    }
  }, [selectedBoqItems, isOneLot]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: name === 'contractAmount' ? parseFloat(value) || 0 : value,
    }));
  };

  const handleToggleBoqItem = (itemId: string, checked: boolean) => {
    if (checked) {
      const masterItem = boqItems.find((b) => b.id === itemId);
      const masterCost = masterItem ? (parseFloat(masterItem.quantity) || 0) * (parseFloat(masterItem.combinedUnitCost) || 0) : 0;

      setSelectedBoqItems((prev) => {
        if (prev.some((s) => s.id === itemId)) return prev;
        return [...prev, { id: itemId, joCost: masterCost }];
      });
    } else {
      setSelectedBoqItems((prev) => prev.filter((s) => s.id !== itemId));
    }
  };

  const handleJoCostChange = (itemId: string, value: number) => {
    setSelectedBoqItems((prev) => prev.map((s) => (s.id === itemId ? { ...s, joCost: value } : s)));
  };

  const getAllocatedCosts = () => {
    if (!isOneLot || selectedBoqItems.length === 0 || lumpSumValue <= 0) return {};

    let grandMasterTotal = 0;
    const masterTotals: Record<string, number> = {};

    selectedBoqItems.forEach((sel) => {
      const masterItem = boqItems.find((a) => a.id === sel.id);
      if (masterItem) {
        const cost = (parseFloat(masterItem.quantity) || 0) * (parseFloat(masterItem.combinedUnitCost) || 0);
        masterTotals[sel.id] = cost;
        grandMasterTotal += cost;
      }
    });

    const lumpSumPercentage = grandMasterTotal > 0 ? (lumpSumValue / grandMasterTotal) * 100 : 0;
    const allocations: Record<string, { total: number; percentage: number; shareOfLumpSum: number }> = {};

    selectedBoqItems.forEach((sel) => {
      const masterCost = masterTotals[sel.id] || 0;
      const percentage = grandMasterTotal > 0 ? masterCost / grandMasterTotal : 0;
      const allocatedTotal = lumpSumValue * percentage;
      const shareOfLumpSum = lumpSumValue > 0 ? (allocatedTotal / lumpSumValue) * 100 : 0;

      allocations[sel.id] = {
        total: allocatedTotal,
        percentage: percentage * 100,
        shareOfLumpSum,
      };
    });

    return { allocations, grandMasterTotal, lumpSumPercentage };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scopeDrifted) {
      setError('Active project scope changed in another tab. Refresh this page before submitting.');
      return;
    }
    if (!formData.projectId) {
      setError('Please select a target project before creating this Job Order.');
      return;
    }
    setLoading(true);
    setError('');

    const res = initialData?.id ? await updateJobOrder(initialData.id, formData) : await createJobOrder(formData);

    if (res.success) {
      router.push('/job-orders/dashboard');
    } else {
      setError(res.error || `Failed to ${initialData ? 'update' : 'create'} Job Order`);
    }
    setLoading(false);
  };

  const allocData = getAllocatedCosts();
  const allocations = allocData && 'allocations' in allocData ? allocData.allocations : {};
  const grandMasterTotal = allocData && 'grandMasterTotal' in allocData ? allocData.grandMasterTotal : 0;
  const lumpSumPercentage = allocData && 'lumpSumPercentage' in allocData ? allocData.lumpSumPercentage : 0;

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%' }} data-testid="job-order-form">
      {error && (
        <div className="erp-alert erp-alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {formData.contractAmount > JOB_ORDER_THRESHOLD && (
        <div className="erp-alert erp-alert-warning" role="alert">
          <span>
            <strong>Threshold Exceeded:</strong> The Job Order amount ({formatPhp(formData.contractAmount)}) exceeds the standard limit of{' '}
            {formatPhp(JOB_ORDER_THRESHOLD)}. Consider issuing a full Subcontract Package instead.
          </span>
        </div>
      )}

      <ErpFormSection
        title="Job Order Details"
        subtitle="Define the reference number, subcontractor assignment, work classification, and execution window."
      >
        {!initialData && activeProject && (
          <InheritedProjectField
            projectId={activeProject.id}
            projectName={activeProject.name}
            projectStatus={activeProject.status}
            contractNumber={activeProject.contractNumber}
            variant="dark"
            formKey="job-order-create"
            formLabel="Create Job Order"
            isDirty={Boolean(formData.description.trim() || formData.subcontractorId)}
            onScopeDrift={setScopeDrifted}
          />
        )}

        <div className="erp-form-grid-2">
          <ErpFormField label="Job Order Number" htmlFor="jo-number" help="Auto-generated unique sequence">
            <input
              id="jo-number"
              type="text"
              name="jobNumber"
              value={formData.jobNumber}
              readOnly
              disabled
              className="erp-form-input"
            />
          </ErpFormField>

          {(!activeProject || initialData) && (
            <ErpFormField label="Project" htmlFor="jo-project" required>
              <select
                id="jo-project"
                name="projectId"
                value={formData.projectId}
                onChange={handleChange}
                required
                className="erp-form-select"
              >
                <option value="">Select Project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.contractNumber ? `${p.contractNumber} — ` : ''}
                    {p.name}
                  </option>
                ))}
              </select>
            </ErpFormField>
          )}

          <ErpFormField label="Subcontractor" htmlFor="jo-subcontractor" required>
            <select
              id="jo-subcontractor"
              name="subcontractorId"
              value={formData.subcontractorId}
              onChange={handleChange}
              required
              className="erp-form-select"
            >
              <option value="">Select Subcontractor</option>
              {subcontractors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.tradeCategory ? ` (${s.tradeCategory})` : ''}
                </option>
              ))}
            </select>
          </ErpFormField>
        </div>

        <div className="erp-form-grid-3">
          <ErpFormField label="Job Order Type" htmlFor="jo-type">
            <select
              id="jo-type"
              name="jobOrderType"
              value={formData.jobOrderType}
              onChange={handleChange}
              className="erp-form-select"
            >
              <option value="LABOR_ONLY">Labor Only</option>
              <option value="LABOR_AND_MATERIALS">Labor &amp; Materials</option>
              <option value="EQUIPMENT_RENTAL">Equipment Rental</option>
              <option value="RECTIFICATION_WORKS">Rectification / Punchlist</option>
            </select>
          </ErpFormField>

          <ErpFormField label="Material Responsibility" htmlFor="jo-material-resp">
            <select
              id="jo-material-resp"
              name="materialResponsibility"
              value={formData.materialResponsibility}
              onChange={handleChange}
              className="erp-form-select"
            >
              <option value="COMPANY_SUPPLIED">Company Supplied</option>
              <option value="CONTRACTOR_SUPPLIED">Contractor Supplied</option>
              <option value="MIXED">Mixed</option>
            </select>
          </ErpFormField>

          <ErpFormField label="Specific Location / Area" htmlFor="jo-location" required>
            <input
              id="jo-location"
              type="text"
              name="location"
              value={formData.location}
              onChange={handleChange}
              required
              placeholder="e.g. Ground Floor, Zone 1"
              className="erp-form-input"
            />
          </ErpFormField>

          <ErpFormField label="Start Date" htmlFor="jo-start" required>
            <input
              id="jo-start"
              type="date"
              name="startDate"
              value={formData.startDate}
              onChange={handleChange}
              required
              className="erp-form-input"
            />
          </ErpFormField>

          <ErpFormField label="Duration (Calendar Days)" htmlFor="jo-duration">
            <input
              id="jo-duration"
              type="number"
              name="durationDays"
              value={formData.durationDays}
              onChange={handleChange}
              min="1"
              placeholder="e.g. 30"
              className="erp-form-input"
            />
          </ErpFormField>

          <ErpFormField label="Target Completion" htmlFor="jo-completion" required>
            <input
              id="jo-completion"
              type="date"
              name="completionDate"
              value={formData.completionDate}
              onChange={handleChange}
              required
              className="erp-form-input"
            />
          </ErpFormField>
        </div>
      </ErpFormSection>

      {/* BOQ / SCOPE REFERENCE SECTION */}
      <ErpFormSection
        title="BOQ / Scope Reference"
        subtitle="Select BOQ items and enter individual Job Order costs, or price as 1 Lot (Lump Sum) to allocate proportionally."
      >
        <div
          style={{
            padding: '14px 16px',
            borderRadius: '10px',
            background: 'rgba(0, 240, 255, 0.06)',
            border: '1px solid rgba(0, 240, 255, 0.25)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '10px',
              fontWeight: 700,
              cursor: 'pointer',
              color: '#67e8f9',
              fontSize: '0.88rem',
            }}
          >
            <input
              type="checkbox"
              checked={isOneLot}
              onChange={(e) => {
                setIsOneLot(e.target.checked);
                if (!e.target.checked) {
                  setSelectedBoqItems((prev) =>
                    prev.map((s) => {
                      const masterItem = boqItems.find((b) => b.id === s.id);
                      const masterCost = masterItem
                        ? (parseFloat(masterItem.quantity) || 0) * (parseFloat(masterItem.combinedUnitCost) || 0)
                        : 0;
                      return { ...s, joCost: masterCost };
                    })
                  );
                }
              }}
              style={{ width: '16px', height: '16px', accentColor: '#22d3ee' }}
            />
            Price as 1 Lot (Lump Sum Works)
          </label>
          <p style={{ margin: 0, fontSize: '0.8rem', color: '#94a3b8' }}>
            {isOneLot
              ? 'Enter a lump sum value below. It will be proportionally distributed to all selected items based on their Master BOQ weights.'
              : 'Each selected item carries its own editable Job Order cost.'}
          </p>

          {isOneLot && (
            <div style={{ maxWidth: '300px', marginTop: '4px' }}>
              <ErpFormField label="Lump Sum Value (PHP)" htmlFor="jo-lump-sum">
                <input
                  id="jo-lump-sum"
                  type="number"
                  value={lumpSumValue}
                  onChange={(e) => setLumpSumValue(parseFloat(e.target.value) || 0)}
                  min="0"
                  step="0.01"
                  placeholder="e.g. 50000"
                  className="erp-form-input"
                  style={{ fontWeight: 700 }}
                />
              </ErpFormField>
            </div>
          )}
        </div>

        {selectedBoqItems.length > 0 && (
          <div
            className="erp-alert erp-alert-info"
            style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
          >
            <span>
              <strong>{selectedBoqItems.length}</strong> item{selectedBoqItems.length !== 1 ? 's' : ''} selected
              {isOneLot ? ` — Lump Sum: ${formatPhp(lumpSumValue)}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setSelectedBoqItems([])}
              className="erp-btn erp-btn-danger erp-btn-xs"
            >
              Clear All
            </button>
          </div>
        )}

        {formData.projectId ? (
          boqItems.length === 0 ? (
            <div className="erp-state-box" style={{ padding: '20px' }}>
              <span className="erp-state-desc">No Awarded BOQ items found for this project.</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '420px', overflowY: 'auto', paddingRight: '4px' }}>
              {boqItems.map((item) => {
                const isSelected = selectedBoqItems.some((s) => s.id === item.id);
                const selectedItem = selectedBoqItems.find((s) => s.id === item.id);
                const masterCost = (parseFloat(item.quantity) || 0) * (parseFloat(item.combinedUnitCost) || 0);
                const alloc = allocations?.[item.id];

                return (
                  <div
                    key={item.id}
                    onClick={() => handleToggleBoqItem(item.id, !isSelected)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '14px',
                      padding: '12px 14px',
                      borderRadius: '10px',
                      border: isSelected ? '1px solid rgba(0, 240, 255, 0.48)' : '1px solid var(--glass-border)',
                      background: isSelected ? 'rgba(0, 240, 255, 0.06)' : 'rgba(9, 13, 22, 0.65)',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={(e) => {
                        e.stopPropagation();
                        handleToggleBoqItem(item.id, e.target.checked);
                      }}
                      style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#22d3ee', flexShrink: 0 }}
                    />

                    <div style={{ flex: 1, minWidth: '220px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.86rem' }}>{item.itemCode}</span>
                        <span style={{ color: '#94a3b8', fontSize: '0.78rem', fontVariantNumeric: 'tabular-nums' }}>
                          Master: {formatPhp(masterCost)}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', flexWrap: 'wrap' }}>
                        {item.category && (
                          <span
                            className="erp-badge"
                            style={{
                              fontSize: '0.68rem',
                              padding: '2px 7px',
                              background: 'rgba(56, 189, 248, 0.15)',
                              color: '#67e8f9',
                              borderColor: 'rgba(56, 189, 248, 0.35)',
                            }}
                          >
                            {item.category}
                          </span>
                        )}
                        <span style={{ color: '#cbd5e1', fontSize: '0.82rem' }}>{item.description}</span>
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {item.quantity} {item.unit} @ {formatPhp(item.combinedUnitCost || 0)}
                      </div>
                    </div>

                    {isSelected && (
                      <div style={{ flexShrink: 0, textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        {isOneLot ? (
                          <div>
                            <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                              Share: {alloc ? alloc.percentage.toFixed(2) : '0.00'}%
                            </div>
                            <div style={{ fontWeight: 700, color: '#34d399', fontSize: '0.94rem', fontVariantNumeric: 'tabular-nums' }}>
                              {formatPhp(alloc ? alloc.total : 0)}
                            </div>
                          </div>
                        ) : (
                          <div style={{ width: '140px' }}>
                            <label className="erp-form-label" style={{ fontSize: '0.72rem', justifyContent: 'flex-end' }}>
                              JO Cost (PHP)
                            </label>
                            <input
                              type="number"
                              value={selectedItem?.joCost || 0}
                              onChange={(e) => handleJoCostChange(item.id, parseFloat(e.target.value) || 0)}
                              min="0"
                              step="0.01"
                              className="erp-form-input"
                              style={{ height: '34px', padding: '0 8px', textAlign: 'right', fontWeight: 600 }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="erp-alert erp-alert-warning">
            <span>Select a Project above to load Awarded BOQ items.</span>
          </div>
        )}

        {selectedBoqItems.length > 0 && (
          <div className="erp-summary-highlight" style={{ borderColor: 'rgba(16, 185, 129, 0.35)' }}>
            {isOneLot && grandMasterTotal > 0 && (
              <div style={{ marginBottom: '8px' }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#6ee7b7', marginBottom: '8px' }}>
                  Lump Sum Distribution Breakdown
                </div>
                <div className="erp-table-scroll">
                  <table className="erp-table erp-table-compact">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th style={{ textAlign: 'right' }}>Master BOQ Value</th>
                        <th style={{ textAlign: 'right' }}>Share %</th>
                        <th style={{ textAlign: 'right' }}>Allocated (PHP)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedBoqItems.map((sel, index) => {
                        const masterItem = boqItems.find((b) => b.id === sel.id);
                        const alloc = allocations?.[sel.id];
                        const masterCost = masterItem
                          ? (parseFloat(masterItem.quantity) || 0) * (parseFloat(masterItem.combinedUnitCost) || 0)
                          : 0;
                        return (
                          <tr key={`${sel.id}-${index}`}>
                            <td style={{ fontWeight: 600 }}>{masterItem?.itemCode || sel.id}</td>
                            <td style={{ textAlign: 'right' }}>{formatPhp(masterCost)}</td>
                            <td style={{ textAlign: 'right', color: '#67e8f9' }}>{alloc ? alloc.percentage.toFixed(2) : '0.00'}%</td>
                            <td style={{ textAlign: 'right', color: '#34d399', fontWeight: 700 }}>
                              {formatPhp(alloc ? alloc.total : 0)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>TOTALS ({selectedBoqItems.length} items)</td>
                        <td style={{ textAlign: 'right' }}>{formatPhp(grandMasterTotal)}</td>
                        <td style={{ textAlign: 'right' }}>100.00%</td>
                        <td style={{ textAlign: 'right', color: '#34d399' }}>{formatPhp(lumpSumValue)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <div className="erp-summary-row" style={{ marginTop: '8px', fontSize: '0.8rem' }}>
                  <span className="erp-summary-row-label">
                    Lump Sum as % of Master BOQ Grand Total
                  </span>
                  <span className="erp-summary-row-value" style={{ color: '#67e8f9' }}>
                    {lumpSumPercentage.toFixed(2)}%
                  </span>
                </div>
              </div>
            )}

            <div className="erp-summary-row">
              <span className="erp-summary-row-label" style={{ color: '#f8fafc', fontWeight: 700 }}>
                Job Order Contract Amount
              </span>
              <span className="erp-summary-row-value" style={{ color: '#34d399', fontSize: '1.08rem', fontWeight: 800 }}>
                {formatPhp(formData.contractAmount)}
              </span>
            </div>
          </div>
        )}
      </ErpFormSection>

      <ErpFormSection title="Scope of Work & Submission" subtitle="Document exact site instructions and deliverables.">
        <ErpFormField label="Scope of Work / Description" htmlFor="jo-description" required>
          <textarea
            id="jo-description"
            name="description"
            value={formData.description}
            onChange={handleChange}
            required
            rows={4}
            placeholder="Detailed description of the short-duration works..."
            className="erp-form-textarea"
          />
        </ErpFormField>

        <ErpFormActions>
          <button
            type="button"
            onClick={() => router.back()}
            disabled={loading}
            className="erp-btn erp-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading || scopeDrifted}
            className="erp-btn erp-btn-primary"
          >
            {loading ? 'Saving...' : initialData ? 'Update Job Order' : 'Create Job Order'}
          </button>
        </ErpFormActions>
      </ErpFormSection>
    </form>
  );
}
