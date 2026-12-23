'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  createVariationOrder,
  getProjectAwardedBOQItems,
  addVariationOrderItem,
} from '@/app/actions/variationOrderActions';
import { getGlobalProjectsAndContext } from '@/app/actions/executiveContextActions';
import { getSubcontractPackages } from '@/app/actions/subcontractingActions';
import { InheritedProjectField } from '@/components/project-scope/ProjectContextBanner';
import { extractBoqItemDisplay } from '@/lib/uboq/boq-item-display';
import {
  ErpModuleShell,
  ErpKpiStrip,
  formatPhp,
  type ErpTabItem,
} from '@/components/erp';
import { Box, CheckCircle2, ChevronLeft, ChevronRight, PenTool, Plus, Save, Search, Trash2 } from 'lucide-react';

type WizardStage = 'GENERAL' | 'BOQ' | 'IMPACT' | 'REVIEW';

export default function CreateVariationOrderPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialProjectId = searchParams?.get('projectId') || '';
  const categoryParam = searchParams?.get('category') || '';

  const [stage, setStage] = useState<WizardStage>('GENERAL');
  const [loading, setLoading] = useState(false);
  const [packagesLoading, setPackagesLoading] = useState(false);
  const [projects, setProjects] = useState<{ id: string; name: string; status?: string; contractNumber?: string | null; contractAmount?: number | null }[]>([]);
  const [inheritedProject, setInheritedProject] = useState<{ id: string; name: string; status?: string | null; contractNumber?: string | null } | null>(null);
  const [scopeDrifted, setScopeDrifted] = useState(false);
  const [packages, setPackages] = useState<any[]>([]);

  const [formData, setFormData] = useState({
    projectId: initialProjectId,
    subcontractPackageId: '',
    variationType: 'Change Order',
    variationCategory: categoryParam,
    sourceOfVariation: '',
    reasonForVariation: '',
    detailedDescription: '',
    affectedLocation: '',
    timeImpact: 'TO_BE_EVALUATED',
    additionalCalendarDaysRequested: 0,
    technicalJustification: '',
  });

  const [classification, setClassification] = useState<'BOQ_ADJUSTMENT' | 'ADDITIONAL_WORKS'>('BOQ_ADJUSTMENT');
  const [boqItems, setBoqItems] = useState<any[]>([]);
  const [fetchingBoq, setFetchingBoq] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [adjustments, setAdjustments] = useState<Record<string, number>>({});
  const [additionalItems, setAdditionalItems] = useState<any[]>([
    { id: Date.now(), voItemNumber: '', description: '', unit: '', proposedQuantity: '', proposedUnitCost: '' },
  ]);

  useEffect(() => {
    const qs = initialProjectId ? `?projectId=${encodeURIComponent(initialProjectId)}` : '';
    fetch(`/api/project-scope${qs}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((res) => {
        if (res?.success) {
          setProjects(res.authorizedProjects || []);
          if (res.activeProject) {
            setInheritedProject(res.activeProject);
            setFormData((prev) => ({ ...prev, projectId: res.activeProject.id }));
          }
          return;
        }
        return getGlobalProjectsAndContext().then((fallback) => {
          setProjects(fallback.projects);
          const upper = (fallback.currentProjectId || '').toUpperCase();
          if (!initialProjectId && fallback.currentProjectId && !['ALL', 'ALL_ASSIGNED', 'ALL_COMPANY'].includes(upper)) {
            setFormData((prev) => ({ ...prev, projectId: fallback.currentProjectId }));
          }
        });
      })
      .catch(() => {
        getGlobalProjectsAndContext().then((fallback) => {
          setProjects(fallback.projects);
        });
      });
  }, [initialProjectId]);

  useEffect(() => {
    if (formData.variationCategory === 'SUBCONTRACTOR' && formData.projectId) {
      setPackagesLoading(true);
      getSubcontractPackages(formData.projectId).then((res) => {
        setPackages(res);
        setPackagesLoading(false);
      });
    }
  }, [formData.projectId, formData.variationCategory]);

  useEffect(() => {
    if (formData.projectId) {
      setFetchingBoq(true);
      getProjectAwardedBOQItems(formData.projectId)
        .then((res) => setBoqItems(res))
        .catch(() => toast.error('Failed to load BOQ items'))
        .finally(() => setFetchingBoq(false));
    }
  }, [formData.projectId, formData.variationCategory]);

  const currentProjectObj = useMemo(
    () => projects.find((p) => p.id === formData.projectId) || null,
    [projects, formData.projectId]
  );

  // Live financial impact calculation (§14)
  const impact = useMemo(() => {
    let additive = 0;
    let deductive = 0;
    let newWorks = 0;
    const adjustedLines: Array<{
      item: any;
      display: ReturnType<typeof extractBoqItemDisplay>;
      qtyAdj: number;
      unitCost: number;
      lineImpact: number;
      subClass: 'ADDITIVE' | 'DEDUCTIVE';
      exceedsRemaining: boolean;
      eligibleRemaining: number;
    }> = [];

    for (const item of boqItems) {
      const qtyAdj = Number(adjustments[item.id] || 0);
      if (!qtyAdj) continue;
      const unitCost = Number(item.combinedUnitCost || (item.quantity ? item.totalCost / item.quantity : 0) || 0);
      const lineImpact = qtyAdj * unitCost;
      const eligibleRemaining = Math.max(
        0,
        Number(item.remainingQuantity ?? item.revisedContractQuantity ?? item.quantity ?? 0)
      );
      const exceedsRemaining = qtyAdj < 0 && Math.abs(qtyAdj) > eligibleRemaining;
      if (qtyAdj > 0) additive += lineImpact;
      else deductive += Math.abs(lineImpact);
      adjustedLines.push({
        item,
        display: extractBoqItemDisplay(item.itemCode, item.category),
        qtyAdj,
        unitCost,
        lineImpact,
        subClass: qtyAdj < 0 ? 'DEDUCTIVE' : 'ADDITIVE',
        exceedsRemaining,
        eligibleRemaining,
      });
    }

    const validNewItems = additionalItems.filter(
      (i) => Number(i.proposedQuantity) > 0 && Number(i.proposedUnitCost) >= 0 && String(i.description || '').trim()
    );
    for (const ni of validNewItems) {
      newWorks += Number(ni.proposedQuantity) * Number(ni.proposedUnitCost);
    }

    const netVariation = additive + newWorks - deductive;
    const baseRevised = Number(
      currentProjectObj?.contractAmount ||
        boqItems.reduce((s, i) => s + Number(i.revisedContractAmount || i.totalCost || 0), 0)
    );
    const proposedRevised = baseRevised + netVariation;
    const pctChange = baseRevised > 0 ? (netVariation / baseRevised) * 100 : 0;
    const hasInvalidDeduction = adjustedLines.some((l) => l.exceedsRemaining);

    return {
      additive,
      deductive,
      newWorks,
      netVariation,
      baseRevised,
      proposedRevised,
      pctChange,
      adjustedLines,
      validNewItems,
      hasInvalidDeduction,
    };
  }, [boqItems, adjustments, additionalItems, currentProjectObj]);

  const handleAdjustmentChange = (itemId: string, value: string) => {
    const numValue = value === '' ? 0 : parseFloat(value);
    setAdjustments((prev) => ({
      ...prev,
      [itemId]: Number.isFinite(numValue) ? numValue : 0,
    }));
  };

  const handleAdditionalItemChange = (id: number, field: string, value: string | number) => {
    setAdditionalItems((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
  };

  const addAdditionalRow = () => {
    setAdditionalItems((prev) => [
      ...prev,
      { id: Date.now(), voItemNumber: '', description: '', unit: '', proposedQuantity: '', proposedUnitCost: '' },
    ]);
  };

  const removeAdditionalRow = (id: number) => {
    setAdditionalItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scopeDrifted) {
      toast.error('Active project scope changed in another tab. Refresh this page before submitting.');
      return;
    }
    if (!formData.projectId) {
      toast.error('Please select a project in Stage 1.');
      setStage('GENERAL');
      return;
    }
    if (formData.variationCategory === 'SUBCONTRACTOR' && !formData.subcontractPackageId) {
      toast.error('Subcontract Package is required.');
      setStage('GENERAL');
      return;
    }
    if (impact.hasInvalidDeduction) {
      toast.error('One or more deductive adjustments exceed the eligible remaining quantity.');
      setStage('BOQ');
      return;
    }

    setLoading(true);
    try {
      const vo = await createVariationOrder(formData);

      for (const line of impact.adjustedLines) {
        const totalCost = Math.abs(line.lineImpact);
        await addVariationOrderItem(vo.id, {
          voItemNumber: line.display.itemNumber || line.item.itemCode,
          itemClassification: line.subClass,
          description: line.item.description,
          unit: line.item.unit,
          originalQuantity: line.item.quantity,
          currentProposedQuantity: Math.abs(line.qtyAdj),
          revisedQuantity: line.item.quantity + line.qtyAdj,
          originalUnitCost: line.unitCost,
          proposedUnitCost: line.unitCost,
          approvedUnitCost: line.unitCost,
          originalAmount: line.item.quantity * line.unitCost,
          additionalAmount: line.subClass === 'ADDITIVE' ? totalCost : 0,
          deductiveAmount: line.subClass === 'DEDUCTIVE' ? totalCost : 0,
          netAmount: line.subClass === 'ADDITIVE' ? totalCost : -totalCost,
          originalBoqItemId: line.item.id,
        });
      }

      for (const item of impact.validNewItems) {
        const pQty = Number(item.proposedQuantity) || 0;
        const proposedUnitCost = Number(item.proposedUnitCost) || 0;
        const totalCost = pQty * proposedUnitCost;
        await addVariationOrderItem(vo.id, {
          voItemNumber: item.voItemNumber || 'NEW',
          itemClassification: 'ADDITIONAL_WORKS',
          description: item.description || 'New Work Item',
          unit: item.unit || 'lot',
          originalQuantity: 0,
          currentProposedQuantity: pQty,
          revisedQuantity: pQty,
          originalUnitCost: 0,
          proposedUnitCost,
          approvedUnitCost: proposedUnitCost,
          originalAmount: 0,
          additionalAmount: totalCost,
          deductiveAmount: 0,
          netAmount: totalCost,
          originalBoqItemId: null,
          otherDirectCost: proposedUnitCost,
          overhead: 0,
        });
      }

      toast.success('Variation Request created and saved for review!');
      router.push(formData.variationCategory === 'SUBCONTRACTOR' ? '/subcontracting/variations' : '/variation-orders');
    } catch (error: any) {
      toast.error('Submission failed: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  let filteredBoq = boqItems.filter((i) => {
    const d = extractBoqItemDisplay(i.itemCode, i.category);
    const q = searchTerm.toLowerCase();
    return (
      String(i.description || '').toLowerCase().includes(q) ||
      d.itemNumber.toLowerCase().includes(q) ||
      String(i.itemCode || '').toLowerCase().includes(q)
    );
  });

  if (formData.variationCategory === 'SUBCONTRACTOR' && formData.subcontractPackageId) {
    const selectedPkg = packages.find((p) => p.id === formData.subcontractPackageId);
    if (selectedPkg) {
      const allowedBoqIds = new Set<string>();
      if (selectedPkg.awardedBoqItemId) allowedBoqIds.add(selectedPkg.awardedBoqItemId);
      if (selectedPkg.consolidatedBoqItemId) allowedBoqIds.add(selectedPkg.consolidatedBoqItemId);
      if (selectedPkg.masterBoqItemId) allowedBoqIds.add(selectedPkg.masterBoqItemId);
      selectedPkg.subcontractor?.subcontractorBOQItems?.forEach((boqItem: any) => {
        if (boqItem.awardedBoqItemId) allowedBoqIds.add(boqItem.awardedBoqItemId);
      });
      filteredBoq = filteredBoq.filter((i) => allowedBoqIds.has(i.id));
    } else {
      filteredBoq = [];
    }
  }

  const stageOrder: WizardStage[] = ['GENERAL', 'BOQ', 'IMPACT', 'REVIEW'];
  const stageIdx = stageOrder.indexOf(stage);
  const stageTabs: ErpTabItem[] = [
    { id: 'GENERAL', label: '1. General Information' },
    { id: 'BOQ', label: '2. BOQ Adjustments', badge: impact.adjustedLines.length + impact.validNewItems.length },
    { id: 'IMPACT', label: '3. Impact Assessment' },
    { id: 'REVIEW', label: '4. Review & Submit' },
  ];

  return (
    <form onSubmit={handleSubmit}>
      <ErpModuleShell
        title="Create Variation Order"
        subtitle="Four-stage guided workflow. Draft and pending variations never alter approved contract values or completion dates."
        breadcrumbs={[
          { label: 'Dashboard', href: '/' },
          { label: 'Variation Orders', href: '/variation-orders' },
          { label: 'Create' },
        ]}
        tabs={stageTabs}
        activeTab={stage}
        onTabChange={(id) => setStage(id as WizardStage)}
        testId="vo-create-wizard"
        actions={
          <button
            type="submit"
            disabled={loading || impact.hasInvalidDeduction || (formData.variationCategory === 'SUBCONTRACTOR' && packages.length === 0)}
            className="erp-btn erp-btn-primary erp-btn-sm"
          >
            <Save size={15} /> {loading ? 'Submitting…' : 'Submit Variation'}
          </button>
        }
      >
        {/* Live Calculation KPI Strip (§14) */}
        <ErpKpiStrip
          minCardWidth={155}
          items={[
            { label: 'Additive Works', value: formatPhp(impact.additive), accent: 'green' },
            { label: 'Deductive Works', value: impact.deductive > 0 ? `-${formatPhp(impact.deductive)}` : formatPhp(0), accent: 'red' },
            { label: 'New Work Items', value: formatPhp(impact.newWorks), accent: 'blue' },
            { label: 'Net Variation', value: formatPhp(impact.netVariation, { signed: true }), accent: impact.netVariation < 0 ? 'red' : 'cyan' },
            { label: 'Current Revised', value: formatPhp(impact.baseRevised), accent: 'neutral' },
            { label: 'Proposed Revised', value: formatPhp(impact.proposedRevised), sublabel: `${impact.pctChange >= 0 ? '+' : ''}${impact.pctChange.toFixed(2)}% contract change`, accent: 'purple' },
          ]}
        />

        {impact.hasInvalidDeduction && (
          <div className="erp-alert erp-alert-error">
            <div>
              <strong>Deduction Guard:</strong> One or more deductive quantity adjustments exceed the eligible remaining BOQ quantity. Correct them before submitting.
            </div>
          </div>
        )}

        {/* STAGE 1: GENERAL INFORMATION */}
        {stage === 'GENERAL' && (
          <div className="erp-card" data-testid="vo-stage-general">
            <h3 className="erp-section-title">Stage 1 — General Information</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
              {inheritedProject ? (
                <div style={{ gridColumn: '1 / -1' }}>
                  <InheritedProjectField
                    projectId={inheritedProject.id}
                    projectName={inheritedProject.name}
                    projectStatus={inheritedProject.status}
                    contractNumber={inheritedProject.contractNumber}
                    formKey="variation-order-create"
                    formLabel="Create Variation Order"
                    isDirty={Boolean(formData.detailedDescription.trim() || Object.keys(adjustments).length > 0)}
                    onScopeDrift={setScopeDrifted}
                  />
                </div>
              ) : (
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  PROJECT *
                  <select value={formData.projectId} onChange={(e) => setFormData({ ...formData, projectId: e.target.value })}>
                    <option value="">Select Project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </label>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                SOURCE OF VARIATION
                <select value={formData.sourceOfVariation} onChange={(e) => setFormData({ ...formData, sourceOfVariation: e.target.value })}>
                  <option value="">Select Source…</option>
                  <option>Client-Initiated</option>
                  <option>Consultant-Initiated</option>
                  <option>Contractor-Requested</option>
                  <option>Internal Cost Adjustment</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                VARIATION TYPE
                <select value={formData.variationType} onChange={(e) => setFormData({ ...formData, variationType: e.target.value })}>
                  <option value="Change Order">Change Order</option>
                  <option value="Extra Work Order">Extra Work Order</option>
                  <option value="Field Instruction">Field Instruction</option>
                  <option value="Omission / Deduction">Omission / Deduction</option>
                </select>
              </label>

              {formData.variationCategory === 'SUBCONTRACTOR' && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)', gridColumn: '1 / -1' }}>
                  SUBCONTRACT PACKAGE *
                  {packagesLoading ? (
                    <span>Loading packages…</span>
                  ) : (
                    <select value={formData.subcontractPackageId} onChange={(e) => setFormData({ ...formData, subcontractPackageId: e.target.value })}>
                      <option value="">Select Package</option>
                      {packages.map((pkg) => (
                        <option key={pkg.id} value={pkg.id}>{pkg.packageNumber} — {pkg.scopeOfWork}</option>
                      ))}
                    </select>
                  )}
                </label>
              )}

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)', gridColumn: '1 / -1' }}>
                AFFECTED LOCATION / ZONE
                <input
                  type="text"
                  placeholder="e.g., Building A, Level 5 or Chainage 0+200 – 0+450"
                  value={formData.affectedLocation}
                  onChange={(e) => setFormData({ ...formData, affectedLocation: e.target.value })}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)', gridColumn: '1 / -1' }}>
                REASON &amp; DETAILED DESCRIPTION
                <textarea
                  rows={3}
                  placeholder="Describe the scope change, site condition, or client instruction…"
                  value={formData.detailedDescription}
                  onChange={(e) => setFormData({ ...formData, detailedDescription: e.target.value, reasonForVariation: e.target.value.slice(0, 200) })}
                />
              </label>
            </div>
          </div>
        )}

        {/* STAGE 2: BOQ ADJUSTMENTS & NEW WORK ITEMS */}
        {stage === 'BOQ' && (
          <div className="erp-card" data-testid="vo-stage-boq">
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px' }}>
              <button
                type="button"
                className={`erp-tab ${classification === 'BOQ_ADJUSTMENT' ? 'active' : ''}`}
                onClick={() => setClassification('BOQ_ADJUSTMENT')}
              >
                <Box size={15} /> Existing BOQ (Additive / Deductive)
              </button>
              <button
                type="button"
                className={`erp-tab ${classification === 'ADDITIONAL_WORKS' ? 'active' : ''}`}
                onClick={() => setClassification('ADDITIONAL_WORKS')}
              >
                <PenTool size={15} /> New Work Items
              </button>
            </div>

            {classification === 'BOQ_ADJUSTMENT' && (
              <>
                <div className="erp-search-box" style={{ maxWidth: '420px' }}>
                  <Search size={14} className="erp-search-icon" />
                  <input
                    type="search"
                    placeholder="Search item no. (e.g. A01, B03) or description…"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="erp-search-input"
                  />
                </div>
                <div className="erp-table-wrap">
                  <div className="erp-table-scroll">
                    <table className="erp-table" data-testid="vo-boq-adjustment-table">
                      <thead>
                        <tr>
                          <th>Item No.</th>
                          <th>Description</th>
                          <th>Unit</th>
                          <th style={{ textAlign: 'right' }}>Orig Qty</th>
                          <th style={{ textAlign: 'right' }}>Eligible Rem.</th>
                          <th style={{ textAlign: 'right' }}>Unit Rate (PHP)</th>
                          <th style={{ width: '140px' }}>Qty Adj (+/-)</th>
                          <th style={{ textAlign: 'right' }}>Net Impact</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fetchingBoq ? (
                          <tr><td colSpan={8} className="erp-table-empty">Loading approved BOQ items…</td></tr>
                        ) : filteredBoq.length === 0 ? (
                          <tr><td colSpan={8} className="erp-table-empty">No BOQ items match the selected project or search.</td></tr>
                        ) : (
                          filteredBoq.map((item) => {
                            const display = extractBoqItemDisplay(item.itemCode, item.category);
                            const unitCost = Number(item.combinedUnitCost || (item.quantity ? item.totalCost / item.quantity : 0) || 0);
                            const remQty = Math.max(0, Number(item.remainingQuantity ?? item.revisedContractQuantity ?? item.quantity ?? 0));
                            const adj = Number(adjustments[item.id] || 0);
                            const lineImpact = adj * unitCost;
                            const invalid = adj < 0 && Math.abs(adj) > remQty;
                            return (
                              <tr key={item.id} style={{ background: invalid ? 'rgba(239,68,68,0.08)' : adj !== 0 ? 'rgba(0,240,255,0.04)' : undefined }}>
                                <td>
                                  <strong style={{ color: '#67e8f9' }}>{display.itemNumber}</strong>
                                  {display.sourceSheet && (
                                    <div style={{ fontSize: '0.68rem', color: '#64748b' }} title={`Source worksheet/page: ${display.sourceSheet}`}>
                                      {display.sourceSheet}
                                    </div>
                                  )}
                                </td>
                                <td>{item.description}</td>
                                <td>{item.unit}</td>
                                <td style={{ textAlign: 'right' }}>{Number(item.quantity || 0).toLocaleString('en-PH')}</td>
                                <td style={{ textAlign: 'right', color: '#94a3b8' }}>{remQty.toLocaleString('en-PH')}</td>
                                <td style={{ textAlign: 'right' }}>{formatPhp(unitCost)}</td>
                                <td>
                                  <input
                                    type="number"
                                    step="0.01"
                                    placeholder="0"
                                    value={adjustments[item.id] ? adjustments[item.id] : ''}
                                    onChange={(e) => handleAdjustmentChange(item.id, e.target.value)}
                                    style={{ width: '100%', padding: '6px 8px', borderColor: invalid ? '#ef4444' : undefined }}
                                  />
                                  {invalid && <div style={{ fontSize: '0.68rem', color: '#fca5a5', marginTop: '2px' }}>Exceeds rem. ({remQty})</div>}
                                </td>
                                <td style={{ textAlign: 'right', fontWeight: 700, color: lineImpact > 0 ? '#34d399' : lineImpact < 0 ? '#f87171' : '#64748b' }}>
                                  {lineImpact !== 0 ? formatPhp(lineImpact, { signed: true }) : '—'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {classification === 'ADDITIONAL_WORKS' && (
              <>
                <div className="erp-table-wrap">
                  <div className="erp-table-scroll">
                    <table className="erp-table">
                      <thead>
                        <tr>
                          <th style={{ width: '130px' }}>Item No.</th>
                          <th>Description</th>
                          <th style={{ width: '100px' }}>Unit</th>
                          <th style={{ width: '130px' }}>Proposed Qty</th>
                          <th style={{ width: '150px' }}>Unit Cost (PHP)</th>
                          <th style={{ textAlign: 'right', width: '150px' }}>Impact</th>
                          <th style={{ width: '48px' }} />
                        </tr>
                      </thead>
                      <tbody>
                        {additionalItems.map((item) => {
                          const pQty = Number(item.proposedQuantity) || 0;
                          const unitCost = Number(item.proposedUnitCost) || 0;
                          return (
                            <tr key={item.id}>
                              <td><input type="text" value={item.voItemNumber} onChange={(e) => handleAdditionalItemChange(item.id, 'voItemNumber', e.target.value)} placeholder="EX-01" style={{ width: '100%', padding: '6px 8px' }} /></td>
                              <td><input type="text" value={item.description} onChange={(e) => handleAdditionalItemChange(item.id, 'description', e.target.value)} placeholder="New work description" style={{ width: '100%', padding: '6px 8px' }} /></td>
                              <td><input type="text" value={item.unit} onChange={(e) => handleAdditionalItemChange(item.id, 'unit', e.target.value)} placeholder="lot" style={{ width: '100%', padding: '6px 8px' }} /></td>
                              <td><input type="number" min="0.01" step="0.01" value={item.proposedQuantity} onChange={(e) => handleAdditionalItemChange(item.id, 'proposedQuantity', e.target.value)} placeholder="Qty" style={{ width: '100%', padding: '6px 8px' }} /></td>
                              <td><input type="number" min="0" step="0.01" value={item.proposedUnitCost} onChange={(e) => handleAdditionalItemChange(item.id, 'proposedUnitCost', e.target.value)} placeholder="0.00" style={{ width: '100%', padding: '6px 8px' }} /></td>
                              <td style={{ textAlign: 'right', fontWeight: 700, color: '#60a5fa' }}>{formatPhp(pQty * unitCost)}</td>
                              <td style={{ textAlign: 'center' }}>
                                {additionalItems.length > 1 && (
                                  <button type="button" onClick={() => removeAdditionalRow(item.id)} className="erp-btn erp-btn-danger erp-btn-xs" aria-label="Remove row">
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <button type="button" onClick={addAdditionalRow} className="erp-btn erp-btn-secondary erp-btn-sm">
                    <Plus size={14} /> Add New Work Row
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* STAGE 3: IMPACT ASSESSMENT */}
        {stage === 'IMPACT' && (
          <div className="erp-card" data-testid="vo-stage-impact">
            <h3 className="erp-section-title">Stage 3 — Financial &amp; Schedule Impact Assessment</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                SCHEDULE / TIME IMPACT
                <select value={formData.timeImpact} onChange={(e) => setFormData({ ...formData, timeImpact: e.target.value })}>
                  <option value="TO_BE_EVALUATED">To Be Evaluated</option>
                  <option value="NO">No Time Extension Required</option>
                  <option value="YES">Time Extension Requested</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                REQUESTED CALENDAR DAYS (ADVISORY)
                <input
                  type="number"
                  min={0}
                  value={formData.additionalCalendarDaysRequested}
                  onChange={(e) => setFormData({ ...formData, additionalCalendarDaysRequested: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.8rem', color: 'var(--text-secondary)', gridColumn: '1 / -1' }}>
                TECHNICAL JUSTIFICATION
                <textarea
                  rows={3}
                  placeholder="Provide engineering rationale, reference drawings, or critical-path impact notes…"
                  value={formData.technicalJustification}
                  onChange={(e) => setFormData({ ...formData, technicalJustification: e.target.value })}
                />
              </label>
            </div>
            <div className="erp-alert erp-alert-info" style={{ fontSize: '0.79rem' }}>
              <div>
                Contractual completion dates are <strong>never</strong> automatically revised upon variation submission. Time extensions require separate authorized approval.
              </div>
            </div>
          </div>
        )}

        {/* STAGE 4: REVIEW & SUBMIT */}
        {stage === 'REVIEW' && (
          <div className="erp-card" data-testid="vo-stage-review">
            <h3 className="erp-section-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <CheckCircle2 size={17} color="#34d399" /> Stage 4 — Review &amp; Submit
            </h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', fontSize: '0.84rem' }}>
              <div><span style={{ color: 'var(--text-secondary)' }}>Project:</span> <strong>{currentProjectObj?.name || formData.projectId || 'Unselected'}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Type:</span> <strong>{formData.variationType}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Source:</span> <strong>{formData.sourceOfVariation || 'Not specified'}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Location:</span> <strong>{formData.affectedLocation || 'Not specified'}</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Time Impact:</span> <strong>{formData.timeImpact} ({formData.additionalCalendarDaysRequested}d)</strong></div>
              <div><span style={{ color: 'var(--text-secondary)' }}>Total Line Adjustments:</span> <strong>{impact.adjustedLines.length + impact.validNewItems.length}</strong></div>
            </div>
            {impact.adjustedLines.length > 0 && (
              <div className="erp-table-wrap">
                <div className="erp-table-scroll">
                  <table className="erp-table">
                    <thead>
                      <tr><th>Item No.</th><th>Class</th><th>Description</th><th style={{ textAlign: 'right' }}>Qty Adj</th><th style={{ textAlign: 'right' }}>Impact</th></tr>
                    </thead>
                    <tbody>
                      {impact.adjustedLines.map((l) => (
                        <tr key={l.item.id}>
                          <td><strong>{l.display.itemNumber}</strong></td>
                          <td>{l.subClass}</td>
                          <td>{l.item.description}</td>
                          <td style={{ textAlign: 'right' }}>{l.qtyAdj > 0 ? `+${l.qtyAdj}` : l.qtyAdj} {l.item.unit}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: l.lineImpact >= 0 ? '#34d399' : '#f87171' }}>{formatPhp(l.lineImpact, { signed: true })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Wizard Stepper Navigation */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            className="erp-btn erp-btn-secondary erp-btn-sm"
            disabled={stageIdx === 0}
            onClick={() => setStage(stageOrder[Math.max(0, stageIdx - 1)])}
          >
            <ChevronLeft size={15} /> Previous Stage
          </button>
          {stageIdx < stageOrder.length - 1 ? (
            <button
              type="button"
              className="erp-btn erp-btn-primary erp-btn-sm"
              onClick={() => setStage(stageOrder[Math.min(stageOrder.length - 1, stageIdx + 1)])}
            >
              Next Stage <ChevronRight size={15} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={loading || impact.hasInvalidDeduction}
              className="erp-btn erp-btn-primary erp-btn-sm"
            >
              <Save size={15} /> {loading ? 'Submitting…' : 'Submit Variation Order'}
            </button>
          )}
        </div>
      </ErpModuleShell>
    </form>
  );
}
