// @ts-nocheck
'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getAwardedBoqItemsByProjectId, createFullSubcontractPackage, updateFullSubcontractPackage } from '@/app/actions/subcontractingActions';
import { InheritedProjectField } from '@/components/project-scope/ProjectContextBanner';
import { ErpFormSection, ErpFormField, ErpFormActions, formatPhp } from '@/components/erp';

export default function UnifiedSubcontractWizard({
  projects,
  subcontractors,
  initialData,
  isEdit = false,
  activeProject = null,
}: {
  projects: any[];
  subcontractors: any[];
  initialData?: any;
  isEdit?: boolean;
  activeProject?: { id: string; name: string; status?: string | null; contractNumber?: string | null } | null;
}) {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [scopeDrifted, setScopeDrifted] = useState(false);
  const [isOneLot, setIsOneLot] = useState(false);
  const [lotPriceStr, setLotPriceStr] = useState(initialData?.contractAmount ? initialData.contractAmount.toString() : '');

  // --- STATE: Step 1 (Package Details) ---
  const [packageData, setPackageData] = useState({
    projectId: initialData?.projectId || activeProject?.id || '',
    subcontractorId: initialData?.subcontractorId || '',
    workCategory: initialData?.workCategory || '',
    contractType: initialData?.contractType || 'SUPPLY_INSTALL',
    scopeOfWork: initialData?.scopeOfWork || '',
    location: initialData?.location || '',
    quantity: initialData?.quantity || 1,
    unit: initialData?.unit || 'LOT',
    unitCost: initialData?.unitCost || 0,
    contractAmount: initialData?.contractAmount || 0,
    costType: initialData?.costType || 'DIRECT',
    paymentTerms: initialData?.paymentTerms || 'PROGRESS',
    startDate: initialData?.startDate ? new Date(initialData.startDate).toISOString().split('T')[0] : '',
    targetCompletion: initialData?.targetCompletion ? new Date(initialData.targetCompletion).toISOString().split('T')[0] : '',
  });

  // --- STATE: Step 2 (BOQ Items) ---
  const [awardedBoqItems, setAwardedBoqItems] = useState<any[]>([]);
  const [selectedBoqItems, setSelectedBoqItems] = useState<any[]>([]);

  useEffect(() => {
    async function fetchBoq() {
      if (packageData.projectId) {
        const res = await getAwardedBoqItemsByProjectId(packageData.projectId);
        if (res.success && res.items) {
          setAwardedBoqItems(res.items);

          if (isEdit && initialData?.subcontractor?.subcontractorBOQItems) {
            const existingBoqs = initialData.subcontractor.subcontractorBOQItems.map((sbi: any) => ({
              id: sbi.awardedBoqItemId,
              subcontractorQuantity: sbi.quantity,
              subcontractorUnitCost: sbi.unitCost,
            }));
            setSelectedBoqItems(existingBoqs);

            const sumCosts = existingBoqs.reduce((s: number, b: any) => s + b.subcontractorUnitCost, 0);
            if (sumCosts === 0 && initialData.contractAmount > 0 && existingBoqs.length > 0) {
              setIsOneLot(true);
            }
          }
        } else {
          setAwardedBoqItems([]);
        }
      } else {
        setAwardedBoqItems([]);
      }
    }
    fetchBoq();
  }, [packageData.projectId, isEdit]);

  const handleBoqSelection = (item: any, isSelected: boolean) => {
    if (isSelected) {
      setSelectedBoqItems((prev) => [...prev, { ...item, subcontractorQuantity: item.quantity, subcontractorUnitCost: item.combinedUnitCost }]);
    } else {
      setSelectedBoqItems((prev) => prev.filter((i) => i.id !== item.id));
    }
  };

  const updateSelectedBoqValue = (id: string, field: string, value: string) => {
    setSelectedBoqItems((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          return { ...item, [field]: value };
        }
        return item;
      })
    );
  };

  // --- STATE: Step 3 (Program of Works) ---
  const powInitial = initialData?.programOfWorks?.[0] || {};
  const [powData, setPowData] = useState({
    title: powInitial.title || 'Initial Program of Works',
    description: powInitial.description || '',
    startDate: powInitial.startDate ? new Date(powInitial.startDate).toISOString().split('T')[0] : '',
    endDate: powInitial.endDate ? new Date(powInitial.endDate).toISOString().split('T')[0] : '',
  });

  useEffect(() => {
    setPowData((prev) => ({
      ...prev,
      startDate: packageData.startDate,
      endDate: packageData.targetCompletion,
    }));
  }, [packageData.startDate, packageData.targetCompletion]);

  const handlePackageChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target;
    setPackageData((prev) => ({
      ...prev,
      [name]: type === 'number' ? parseFloat(value) || 0 : value,
    }));
  };

  const handlePowChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setPowData((prev) => ({ ...prev, [name]: value }));
  };

  const calculateTotalContractAmount = () => {
    if (isOneLot) return packageData.contractAmount;
    if (selectedBoqItems.length > 0) {
      return selectedBoqItems.reduce(
        (sum, item) => sum + (parseFloat(item.subcontractorQuantity) || 0) * (parseFloat(item.subcontractorUnitCost) || 0),
        0
      );
    }
    return packageData.contractAmount;
  };

  const getAllocatedCosts = () => {
    if (!isOneLot || selectedBoqItems.length === 0) return {};

    let grandMasterTotal = 0;
    const masterTotals: Record<string, number> = {};

    selectedBoqItems.forEach((sel) => {
      const masterItem = awardedBoqItems.find((a) => a.id === sel.id);
      if (masterItem) {
        const cost = (parseFloat(masterItem.quantity) || 0) * (parseFloat(masterItem.combinedUnitCost) || 0);
        masterTotals[sel.id] = cost;
        grandMasterTotal += cost;
      }
    });

    const allocations: Record<string, { total: number; unit: number; percentage: number }> = {};

    selectedBoqItems.forEach((sel) => {
      const masterCost = masterTotals[sel.id] || 0;
      const percentage = grandMasterTotal > 0 ? masterCost / grandMasterTotal : 0;
      const allocatedTotal = (packageData.contractAmount || 0) * percentage;
      const subQty = parseFloat(sel.subcontractorQuantity) || 1;

      allocations[sel.id] = {
        total: allocatedTotal,
        unit: allocatedTotal / subQty,
        percentage: percentage * 100,
      };
    });

    return allocations;
  };

  const handleSubmit = async () => {
    if (scopeDrifted) {
      setError('Active project scope changed in another tab. Refresh this wizard before submitting.');
      return;
    }
    if (!packageData.projectId) {
      setError('Please select a target project before creating a subcontract package.');
      return;
    }
    setLoading(true);
    setError('');

    const finalAmount = calculateTotalContractAmount();
    const finalPackageData = { ...packageData, contractAmount: finalAmount };

    const allocations = getAllocatedCosts();
    const finalBoqItems = isOneLot
      ? selectedBoqItems.map((b) => {
          const alloc = allocations[b.id];
          return { ...b, subcontractorUnitCost: alloc ? alloc.unit : 0 };
        })
      : selectedBoqItems;

    let res;
    if (isEdit && initialData?.id) {
      res = await updateFullSubcontractPackage(initialData.id, finalPackageData, finalBoqItems, powData);
    } else {
      res = await createFullSubcontractPackage(finalPackageData, finalBoqItems, powData);
    }

    if (res.success) {
      router.push('/subcontracting/dashboard');
    } else {
      setError(res.error || `Failed to ${isEdit ? 'update' : 'create'} Subcontract Package.`);
      setLoading(false);
    }
  };

  const steps = ['1. Package Details', '2. BOQ Assignment', '3. Schedule (POW)', '4. Review & Submit'];
  const selectedProjectName =
    projects.find((p) => p.id === packageData.projectId)?.name || activeProject?.name || 'Not selected';
  const selectedSubconName =
    subcontractors.find((s) => s.id === packageData.subcontractorId)?.name || 'Not selected';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '100%' }} data-testid="subcontract-wizard">
      {/* Stepper Bar */}
      <div
        role="tablist"
        aria-label="Subcontract wizard steps"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '8px',
        }}
      >
        {steps.map((label, index) => {
          const step = index + 1;
          const isActive = currentStep === step;
          const isCompleted = currentStep > step;
          return (
            <button
              key={step}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setCurrentStep(step)}
              style={{
                padding: '10px 14px',
                borderRadius: '10px',
                textAlign: 'center',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                background: isActive
                  ? 'rgba(0, 240, 255, 0.16)'
                  : isCompleted
                    ? 'rgba(16, 185, 129, 0.12)'
                    : 'var(--bg-secondary)',
                color: isActive ? '#67e8f9' : isCompleted ? '#6ee7b7' : '#94a3b8',
                border: isActive
                  ? '1px solid rgba(0, 240, 255, 0.5)'
                  : isCompleted
                    ? '1px solid rgba(16, 185, 129, 0.35)'
                    : '1px solid var(--glass-border)',
              }}
            >
              {isCompleted ? `✓ ${label}` : label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="erp-alert erp-alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {/* STEP 1: Package Details */}
      {currentStep === 1 && (
        <ErpFormSection
          title="Step 1 — Package Commercial Details"
          subtitle="Identify the target project, accredited subcontractor, work category, scope, and schedule window."
        >
          <div className="erp-form-grid-2">
            {!isEdit && activeProject ? (
              <div className="erp-form-span-full">
                <InheritedProjectField
                  projectId={activeProject.id}
                  projectName={activeProject.name}
                  projectStatus={activeProject.status}
                  contractNumber={activeProject.contractNumber}
                  variant="dark"
                  formKey="subcontract-create"
                  formLabel="Create Subcontract Package"
                  isDirty={Boolean(packageData.scopeOfWork.trim() || packageData.subcontractorId)}
                  onScopeDrift={setScopeDrifted}
                />
              </div>
            ) : (
              <ErpFormField label="Project" htmlFor="subcon-pkg-project" required>
                <select
                  id="subcon-pkg-project"
                  name="projectId"
                  value={packageData.projectId}
                  onChange={handlePackageChange}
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

            <ErpFormField label="Subcontractor" htmlFor="subcon-pkg-vendor" required>
              <select
                id="subcon-pkg-vendor"
                name="subcontractorId"
                value={packageData.subcontractorId}
                onChange={handlePackageChange}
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

            <ErpFormField label="Work Category" htmlFor="subcon-pkg-category">
              <input
                id="subcon-pkg-category"
                type="text"
                name="workCategory"
                value={packageData.workCategory}
                onChange={handlePackageChange}
                placeholder="e.g. MEPF Works, Structural Steel, Painting"
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Contract Type" htmlFor="subcon-pkg-type">
              <select
                id="subcon-pkg-type"
                name="contractType"
                value={packageData.contractType}
                onChange={handlePackageChange}
                className="erp-form-select"
              >
                <option value="SUPPLY_INSTALL">Supply and Install</option>
                <option value="LABOR_ONLY">Labor Only</option>
                <option value="LUMP_SUM">Lump Sum</option>
              </select>
            </ErpFormField>

            <ErpFormField label="Target Start Date" htmlFor="subcon-pkg-start">
              <input
                id="subcon-pkg-start"
                type="date"
                name="startDate"
                value={packageData.startDate}
                onChange={handlePackageChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Target Completion" htmlFor="subcon-pkg-end">
              <input
                id="subcon-pkg-end"
                type="date"
                name="targetCompletion"
                value={packageData.targetCompletion}
                onChange={handlePackageChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Scope of Work" htmlFor="subcon-pkg-scope" spanFull>
              <textarea
                id="subcon-pkg-scope"
                name="scopeOfWork"
                value={packageData.scopeOfWork}
                onChange={handlePackageChange}
                rows={3}
                placeholder="Describe technical deliverables, exclusions, and handover standards..."
                className="erp-form-textarea"
              />
            </ErpFormField>
          </div>
        </ErpFormSection>
      )}

      {/* STEP 2: BOQ Assignment */}
      {currentStep === 2 && (
        <ErpFormSection
          title="Step 2 — Assign Awarded BOQ Items"
          subtitle="Select Awarded BOQ line items executed by this subcontractor and configure unit-rate or One-Lot lump-sum pricing."
          headerRight={
            packageData.projectId && awardedBoqItems.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const container = document.getElementById('boq-list-container');
                  if (container) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
                }}
                className="erp-btn erp-btn-secondary erp-btn-xs"
              >
                Scroll to Bottom ↓
              </button>
            ) : undefined
          }
        >
          {packageData.projectId ? (
            awardedBoqItems.length === 0 ? (
              <div
                style={{
                  padding: '18px',
                  borderRadius: '10px',
                  background: 'rgba(15, 23, 42, 0.55)',
                  border: '1px solid var(--glass-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <p style={{ margin: 0, color: '#cbd5e1', fontSize: '0.86rem' }}>
                  No Awarded BOQ items found for this project. Enter a lump-sum contract amount below.
                </p>
                <div style={{ maxWidth: '320px' }}>
                  <ErpFormField label="Lump-Sum Contract Amount (PHP)" htmlFor="subcon-lump-fallback">
                    <input
                      id="subcon-lump-fallback"
                      type="number"
                      name="contractAmount"
                      min={0}
                      step="0.01"
                      value={packageData.contractAmount || ''}
                      onChange={handlePackageChange}
                      placeholder="0.00"
                      className="erp-form-input"
                    />
                  </ErpFormField>
                </div>
              </div>
            ) : (
              <>
                <div
                  style={{
                    padding: '14px 16px',
                    borderRadius: '10px',
                    background: 'rgba(0, 240, 255, 0.06)',
                    border: '1px solid rgba(0, 240, 255, 0.25)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                  }}
                >
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '10px',
                      fontWeight: 700,
                      color: '#67e8f9',
                      cursor: 'pointer',
                      fontSize: '0.88rem',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isOneLot}
                      onChange={(e) => setIsOneLot(e.target.checked)}
                      style={{ width: '16px', height: '16px', accentColor: '#22d3ee' }}
                    />
                    Price selected items as One Lot (Lump Sum)
                  </label>

                  {isOneLot && (
                    <div style={{ maxWidth: '320px' }}>
                      <ErpFormField label="Total Subcontracting Lot Price (PHP)" htmlFor="subcon-lot-price">
                        <input
                          id="subcon-lot-price"
                          type="text"
                          value={
                            lotPriceStr
                              ? lotPriceStr.split('.')[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
                                (lotPriceStr.includes('.') ? '.' + lotPriceStr.split('.')[1] : '')
                              : ''
                          }
                          onChange={(e) => {
                            let val = e.target.value.replace(/,/g, '');
                            val = val.replace(/[^0-9.]/g, '');
                            const parts = val.split('.');
                            if (parts.length > 2) val = parts[0] + '.' + parts.slice(1).join('');
                            setLotPriceStr(val);
                            setPackageData((prev) => ({ ...prev, contractAmount: parseFloat(val) || 0 }));
                          }}
                          className="erp-form-input"
                          style={{ fontWeight: 700 }}
                        />
                      </ErpFormField>
                    </div>
                  )}
                </div>

                <div
                  id="boq-list-container"
                  style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '460px', overflowY: 'auto', paddingRight: '4px' }}
                >
                  {awardedBoqItems.map((item) => {
                    const isSelected = selectedBoqItems.some((i) => i.id === item.id);
                    const selectedItem = selectedBoqItems.find((i) => i.id === item.id);

                    const allocations = getAllocatedCosts();
                    const alloc = allocations[item.id];

                    const displayUnitCost = isOneLot ? alloc?.unit || 0 : selectedItem?.subcontractorUnitCost || 0;
                    const displayTotal = isOneLot
                      ? alloc?.total || 0
                      : (parseFloat(selectedItem?.subcontractorQuantity) || 0) * (parseFloat(selectedItem?.subcontractorUnitCost) || 0);

                    return (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '14px',
                          padding: '14px 16px',
                          borderRadius: '10px',
                          border: isSelected ? '1px solid rgba(0, 240, 255, 0.48)' : '1px solid var(--glass-border)',
                          background: isSelected ? 'rgba(0, 240, 255, 0.06)' : 'rgba(9, 13, 22, 0.65)',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => handleBoqSelection(item, e.target.checked)}
                          style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#22d3ee', flexShrink: 0 }}
                        />
                        <div style={{ flex: 1, minWidth: '220px' }}>
                          <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.88rem' }}>
                            {item.category ? `[${item.category}] ` : ''}
                            {item.itemCode}
                          </div>
                          <div style={{ color: '#cbd5e1', fontSize: '0.82rem', marginTop: '2px' }}>{item.description}</div>
                          <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                            Master BOQ: {item.quantity} {item.unit} @ {formatPhp(item.combinedUnitCost || 0)}
                          </div>
                        </div>

                        {isSelected && (
                          <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                            <div style={{ width: '92px' }}>
                              <label className="erp-form-label" style={{ fontSize: '0.72rem' }}>
                                SubQty
                              </label>
                              <input
                                type="number"
                                value={selectedItem.subcontractorQuantity}
                                onChange={(e) => updateSelectedBoqValue(item.id, 'subcontractorQuantity', e.target.value)}
                                disabled={Boolean(isOneLot && alloc)}
                                className="erp-form-input"
                                style={{ height: '34px', padding: '0 8px' }}
                              />
                            </div>
                            <div style={{ width: '115px' }}>
                              <label className="erp-form-label" style={{ fontSize: '0.72rem' }}>
                                SubCost
                              </label>
                              <input
                                type="number"
                                value={isOneLot ? displayUnitCost.toFixed(2) : selectedItem.subcontractorUnitCost}
                                onChange={(e) => updateSelectedBoqValue(item.id, 'subcontractorUnitCost', e.target.value)}
                                disabled={isOneLot}
                                className="erp-form-input"
                                style={{ height: '34px', padding: '0 8px' }}
                              />
                            </div>
                            <div style={{ minWidth: '125px', textAlign: 'right' }}>
                              <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginBottom: '4px' }}>
                                Total {isOneLot && alloc ? `(${alloc.percentage.toFixed(2)}%)` : ''}
                              </div>
                              <strong style={{ color: '#34d399', fontSize: '0.9rem', fontVariantNumeric: 'tabular-nums' }}>
                                {formatPhp(displayTotal)}
                              </strong>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )
          ) : (
            <div className="erp-alert erp-alert-warning">
              <span>Please select a Project in Step 1 before assigning BOQ items.</span>
            </div>
          )}
        </ErpFormSection>
      )}

      {/* STEP 3: Program of Works */}
      {currentStep === 3 && (
        <ErpFormSection
          title="Step 3 — Establish Program of Works"
          subtitle="Define the baseline schedule title, timeframe, and key milestones for this subcontract package."
        >
          <div className="erp-form-grid-2">
            <ErpFormField label="Schedule Title" htmlFor="subcon-pow-title" spanFull>
              <input
                id="subcon-pow-title"
                type="text"
                name="title"
                value={powData.title}
                onChange={handlePowChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="POW Start Date" htmlFor="subcon-pow-start">
              <input
                id="subcon-pow-start"
                type="date"
                name="startDate"
                value={powData.startDate}
                onChange={handlePowChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="POW End Date" htmlFor="subcon-pow-end">
              <input
                id="subcon-pow-end"
                type="date"
                name="endDate"
                value={powData.endDate}
                onChange={handlePowChange}
                className="erp-form-input"
              />
            </ErpFormField>

            <ErpFormField label="Milestones / Description" htmlFor="subcon-pow-desc" spanFull>
              <textarea
                id="subcon-pow-desc"
                name="description"
                value={powData.description}
                onChange={handlePowChange}
                rows={4}
                placeholder="Describe key milestones or paste schedule summary here..."
                className="erp-form-textarea"
              />
            </ErpFormField>
          </div>
        </ErpFormSection>
      )}

      {/* STEP 4: Review */}
      {currentStep === 4 && (
        <ErpFormSection
          title="Step 4 — Review Package Summary"
          subtitle="Verify commercial details, BOQ allocations, and schedule window before submitting."
        >
          <div className="erp-summary-card" style={{ borderTopColor: '#22d3ee' }}>
            <div className="erp-summary-rows">
              <div className="erp-summary-row">
                <span className="erp-summary-row-label">Project</span>
                <span className="erp-summary-row-value">{selectedProjectName}</span>
              </div>
              <div className="erp-summary-row">
                <span className="erp-summary-row-label">Subcontractor</span>
                <span className="erp-summary-row-value">{selectedSubconName}</span>
              </div>
              <div className="erp-summary-row">
                <span className="erp-summary-row-label">Work Category</span>
                <span className="erp-summary-row-value">{packageData.workCategory || '—'}</span>
              </div>
              <div className="erp-summary-row">
                <span className="erp-summary-row-label">Contract Type</span>
                <span className="erp-summary-row-value">{packageData.contractType}</span>
              </div>
              <div className="erp-summary-row">
                <span className="erp-summary-row-label">Schedule Window</span>
                <span className="erp-summary-row-value">
                  {powData.startDate || '—'} to {powData.endDate || '—'}
                </span>
              </div>
            </div>

            {packageData.scopeOfWork && (
              <div style={{ paddingTop: '8px', borderTop: '1px solid var(--glass-border)', fontSize: '0.84rem', color: '#cbd5e1' }}>
                <strong style={{ color: '#94a3b8' }}>Scope: </strong>
                {packageData.scopeOfWork}
              </div>
            )}

            <div style={{ paddingTop: '10px', borderTop: '1px solid var(--glass-border)' }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#f8fafc', marginBottom: '8px' }}>
                Assigned BOQ ({selectedBoqItems.length} item{selectedBoqItems.length === 1 ? '' : 's'})
              </div>
              {selectedBoqItems.length === 0 ? (
                <div style={{ fontSize: '0.82rem', color: '#94a3b8' }}>Lump-sum package without individual BOQ lines.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {selectedBoqItems.map((i) => {
                    const allocations = getAllocatedCosts();
                    const alloc = allocations[i.id];
                    const displayTotal = isOneLot
                      ? alloc?.total || 0
                      : (parseFloat(i.subcontractorQuantity) || 0) * (parseFloat(i.subcontractorUnitCost) || 0);
                    return (
                      <div key={i.id} className="erp-summary-row" style={{ padding: '4px 0', borderBottom: '1px dashed rgba(255,255,255,0.08)' }}>
                        <span className="erp-summary-row-label" style={{ color: '#cbd5e1' }}>
                          {i.itemCode} — {i.description} {isOneLot && alloc ? `(${alloc.percentage.toFixed(2)}%)` : ''}
                        </span>
                        <span className="erp-summary-row-value" style={{ color: '#34d399' }}>
                          {formatPhp(displayTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="erp-summary-highlight">
              <div className="erp-summary-row">
                <span className="erp-summary-row-label" style={{ color: '#f8fafc', fontWeight: 700 }}>
                  Total Contract Amount
                </span>
                <span className="erp-summary-row-value" style={{ color: '#34d399', fontSize: '1.08rem', fontWeight: 800 }}>
                  {formatPhp(calculateTotalContractAmount())}
                </span>
              </div>
            </div>
          </div>
        </ErpFormSection>
      )}

      {/* Navigation Footer */}
      <div className="erp-form-section" style={{ padding: '14px 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => router.back()}
              disabled={loading}
              className="erp-btn erp-btn-secondary"
            >
              Cancel
            </button>
            {currentStep > 1 && (
              <button
                type="button"
                onClick={() => setCurrentStep((prev) => Math.max(1, prev - 1))}
                disabled={loading}
                className="erp-btn erp-btn-secondary"
              >
                Previous Step
              </button>
            )}
          </div>

          {currentStep < 4 ? (
            <button
              type="button"
              onClick={() => setCurrentStep((prev) => Math.min(4, prev + 1))}
              className="erp-btn erp-btn-primary"
            >
              Next Step →
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={loading || scopeDrifted}
              className="erp-btn erp-btn-primary"
            >
              {loading ? (isEdit ? 'Updating Package...' : 'Creating Package...') : isEdit ? 'Save Changes' : 'Confirm & Create Subcontract'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
