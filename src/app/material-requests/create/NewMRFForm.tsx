'use client';

import React, { useState, useTransition, useRef } from 'react';
import { generateMRFFromConsolidated } from '@/app/actions/mutations';
import { InheritedProjectField } from '@/components/project-scope/ProjectContextBanner';
import { useUnsavedChangesGuard } from '@/components/navigation/NavigationHistoryProvider';
import { useRouter } from 'next/navigation';

interface ConsolidatedItem {
  id: string;
  itemCode: string;
  category: string | null;
  description: string;
  unit: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  deliveredQty: number;
  isVariationItem?: boolean;
  sourceVoNumber?: string | null;
  revisedQuantity?: number;
  voAdditiveQty?: number;
}

interface ResourceAccountOption {
  id: string;
  consolidatedBoqItemId: string;
  resourceCode: string;
  resourceDescription: string;
  resourceSpec?: string | null;
  resourceUomNormalized: string;
  activeApprovedPrId: string | null;
  activeApprovedQty?: number;
  openMrReservedQty?: number;
  openCommittedPoQty?: number;
  deliveredReceivedQty?: number;
  remainingProcurementQty: number;
}

interface Props {
  projectId: string;
  projectName?: string;
  projectStatus?: string | null;
  contractNumber?: string | null;
  items: ConsolidatedItem[];
  users: { id: string; name: string | null; role?: string | null }[];
  currentUserId?: string;
  governed?: boolean;
  resourceAccounts?: ResourceAccountOption[];
}

export default function NewMRFForm({
  projectId,
  projectName,
  projectStatus,
  contractNumber,
  items,
  users,
  currentUserId,
  governed = false,
  resourceAccounts = [],
}: Props) {
  const isPhysicalResourceMode = governed && resourceAccounts.length > 0;
  const boqById = new Map(items.map((it) => [it.id, it]));
  const [resourceChoice, setResourceChoice] = useState<Record<string, string>>({});
  const [scopeDrifted, setScopeDrifted] = useState(false);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const submittingRef = useRef(false);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [quantities, setQuantities] = useState<Record<string, number | string>>({});

  const [purpose, setPurpose] = useState('');
  const [priority, setPriority] = useState('NORMAL');
  const [locationOfUse, setLocationOfUse] = useState('');
  
  // Default to today
  const [dateNeeded, setDateNeeded] = useState(() => new Date().toISOString().split('T')[0]);
  
  const defaultRequester =
    (currentUserId && users.find((u) => u.id === currentUserId)?.id) || users[0]?.id || '';
  const [requesterId, setRequesterId] = useState(defaultRequester);
  const [error, setError] = useState('');
  
  // Dropdown states
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Items are already filtered in page.tsx, but just to be safe
  const validBOQItems = items.filter(item => !(item.unit?.toLowerCase().includes('lot') || false));

  // Filter for the dropdown search
  const filteredDropdownItems = validBOQItems.filter(item => 
    !selectedItems.has(item.id) &&
    (item.itemCode?.toLowerCase().includes(searchQuery.toLowerCase()) || 
     item.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
     item.category?.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const filteredPhysicalResources = resourceAccounts.filter((acct) => {
    if (!acct.activeApprovedPrId || selectedItems.has(acct.id)) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const parent = boqById.get(acct.consolidatedBoqItemId);
    return (
      acct.resourceCode.toLowerCase().includes(q) ||
      acct.resourceDescription.toLowerCase().includes(q) ||
      (acct.resourceSpec || '').toLowerCase().includes(q) ||
      (parent?.itemCode || '').toLowerCase().includes(q) ||
      (parent?.description || '').toLowerCase().includes(q)
    );
  });

  function handleQuantityChange(itemId: string, value: string) {
    if (value === '') {
      setQuantities(prev => ({ ...prev, [itemId]: '' }));
    } else {
      const num = parseFloat(value) || 0;
      setQuantities(prev => ({ ...prev, [itemId]: num }));
    }
  }

  function handleItemSelect(itemId: string) {
    if (!itemId) return;
    
    // Auto-add to selected items
    const newSet = new Set(selectedItems);
    newSet.add(itemId);
    setSelectedItems(newSet);
  }

  function handleRemoveItem(itemId: string) {
    const newSet = new Set(selectedItems);
    newSet.delete(itemId);
    setSelectedItems(newSet);
    
    // Also clear qty
    setQuantities(prev => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }

  function handleSubmit() {
    if (submittingRef.current || isPending) return;
    setError('');
    
    // UBOQ-governed projects: every MRF line binds directly to an approved physical canonical resource account (PRR).
    const governedErrors: string[] = [];
    const ceilingErrors: string[] = [];
    const validItemsToSubmit = isPhysicalResourceMode
      ? resourceAccounts
          .filter((acct) => selectedItems.has(acct.id))
          .map((acct) => {
            const qty = typeof quantities[acct.id] === 'number' ? (quantities[acct.id] as number) : 0;
            if (qty > acct.remainingProcurementQty + 0.0001) {
              ceilingErrors.push(
                `${acct.resourceCode} (${qty} ${acct.resourceUomNormalized} > ${acct.remainingProcurementQty} ${acct.resourceUomNormalized} remaining)`
              );
            }
            return {
              consolidatedBoqItemId: acct.consolidatedBoqItemId,
              quantity: qty,
              canonicalResourceId: acct.id,
              uboqResourceRequirementId: acct.activeApprovedPrId as string,
              resourceUnit: acct.resourceUomNormalized,
            };
          })
          .filter((req) => req.quantity > 0)
      : items
          .filter(item => selectedItems.has(item.id))
          .map(item => {
            const qty = typeof quantities[item.id] === 'number' ? quantities[item.id] as number : 0;
            const base: {
              consolidatedBoqItemId: string; quantity: number;
              canonicalResourceId?: string; uboqResourceRequirementId?: string; resourceUnit?: string;
            } = { consolidatedBoqItemId: item.id, quantity: qty };
            const accts = resourceAccounts.filter(a => a.consolidatedBoqItemId === item.id && a.activeApprovedPrId);
            if (accts.length > 0) {
              const acct = accts.find(a => a.id === resourceChoice[item.id]) ?? accts[0];
              base.canonicalResourceId = acct.id;
              base.uboqResourceRequirementId = acct.activeApprovedPrId as string;
              base.resourceUnit = acct.resourceUomNormalized;
            } else if (governed && qty > 0) {
              governedErrors.push(item.itemCode);
            }
            return base;
          })
          .filter(req => req.quantity > 0);

    if (governedErrors.length > 0) {
      setError(`Governed project: no approved resource takeoff (active approved PRR) exists for ${governedErrors.join(', ')}. Approve a Procurement Resource Requirement before requesting materials.`);
      return;
    }

    if (ceilingErrors.length > 0) {
      setError(`Requested quantity exceeds remaining approved PRR balance for: ${ceilingErrors.join('; ')}.`);
      return;
    }

    if (validItemsToSubmit.length === 0) {
      setError('Please add at least one item and specify a quantity greater than 0.');
      return;
    }

    if (!requesterId) {
      setError('Please select a requester.');
      return;
    }

    if (scopeDrifted) {
      setError('Active project scope changed in another tab. Refresh this page before submitting to prevent a wrong-project MRF.');
      return;
    }

    submittingRef.current = true;
    startTransition(async () => {
      try {
        const mrId = await generateMRFFromConsolidated({
          projectId,
          expectedActiveProjectId: projectId,
          requesterId,
          purpose,
          priority,
          locationOfUse,
          dateNeeded,
          remarks: '',
          items: validItemsToSubmit,
        });
        router.push(`/material-requests/${mrId}`);
      } catch (err: any) {
        submittingRef.current = false;
        setError(err.message || 'Failed to generate MRF.');
      }
    });
  }

  // Get full object of selected items to render
  const selectedItemsList = validBOQItems.filter(item => selectedItems.has(item.id));
  const selectedPhysicalList = resourceAccounts.filter((acct) => selectedItems.has(acct.id));
  const selectedCount = isPhysicalResourceMode ? selectedPhysicalList.length : selectedItemsList.length;
  const isOnBehalfOf = Boolean(currentUserId && requesterId && requesterId !== currentUserId);
  const isFormDirty = selectedItems.size > 0 || purpose.trim().length > 0;
  useUnsavedChangesGuard('mrf-create-form', isFormDirty && !isPending);

  return (
    <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '30px' }}>
      <InheritedProjectField
        projectId={projectId}
        projectName={projectName || projectId}
        projectStatus={projectStatus}
        contractNumber={contractNumber}
        formKey="mrf-create"
        formLabel="Create Material Request"
        isDirty={selectedItems.size > 0 || purpose.trim().length > 0}
        onScopeDrift={setScopeDrifted}
      />

      {/* SECTION 1: REQUEST DETAILS */}
      <div style={{
        backgroundColor: 'var(--bg-secondary)',
        padding: '30px',
        borderRadius: '16px',
        border: '1px solid var(--glass-border)',
      }}>
        <h2 style={{ margin: '0 0 20px 0', color: 'var(--text-primary)', fontSize: '1.2rem' }}>Request Details</h2>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: '600' }}>
              Requested By *
            </label>
            <select
              data-testid="mrf-requester-select"
              value={requesterId}
              onChange={e => setRequesterId(e.target.value)}
              style={{
                width: '100%', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-dark)',
                color: 'var(--text-primary)', fontSize: '0.9rem',
              }}
            >
              <option value="">-- Select --</option>
              {users.map(u => (
                <option key={u.id} value={u.id}>
                  {u.name}{u.role ? ` (${u.role.replace(/_/g, ' ')})` : ''}
                </option>
              ))}
            </select>
            {isOnBehalfOf && (
              <div
                data-testid="mrf-on-behalf-notice"
                style={{
                  marginTop: '6px',
                  fontSize: '0.78rem',
                  color: '#fbbf24',
                  lineHeight: 1.4,
                }}
              >
                Drafting on behalf of another requester: your authenticated account will be recorded as Preparer, and Maker-Checker Separation of Duties requires an independent approver.
              </div>
            )}
          </div>
          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: '600' }}>
              Priority
            </label>
            <select
              value={priority}
              onChange={e => setPriority(e.target.value)}
              style={{
                width: '100%', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-dark)',
                color: 'var(--text-primary)', fontSize: '0.9rem',
              }}
            >
              <option value="LOW">Low</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High</option>
              <option value="URGENT">Urgent</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: '600' }}>
              Date Needed
            </label>
            <input
              type="date"
              value={dateNeeded}
              onChange={e => setDateNeeded(e.target.value)}
              style={{
                width: '100%', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-dark)',
                color: 'var(--text-primary)', fontSize: '0.9rem',
              }}
            />
          </div>
          <div>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: '600' }}>
              Location of Use
            </label>
            <input
              type="text"
              value={locationOfUse}
              onChange={e => setLocationOfUse(e.target.value)}
              placeholder="e.g., 3rd Floor OR"
              style={{
                width: '100%', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-dark)',
                color: 'var(--text-primary)', fontSize: '0.9rem',
              }}
            />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'block', marginBottom: '6px', color: 'var(--text-secondary)', fontSize: '0.85rem', fontWeight: '600' }}>
              Purpose
            </label>
            <input
              type="text"
              value={purpose}
              onChange={e => setPurpose(e.target.value)}
              placeholder="Brief reason for request..."
              style={{
                width: '100%', padding: '10px 12px', borderRadius: '8px',
                border: '1px solid var(--glass-border)', backgroundColor: 'var(--bg-dark)',
                color: 'var(--text-primary)', fontSize: '0.9rem',
              }}
            />
          </div>
        </div>
      </div>

      {/* SECTION 2: ADD BOQ ITEMS */}
      <div style={{
        backgroundColor: 'var(--bg-secondary)',
        padding: '30px',
        borderRadius: '16px',
        border: '1px solid var(--glass-border)',
      }}>
        <h2 style={{ margin: '0 0 20px 0', color: 'var(--text-primary)', fontSize: '1.2rem' }}>Material Selection</h2>

        <div style={{ marginBottom: '20px', position: 'relative' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Search by Code, Category, or Description to select material..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setIsDropdownOpen(true);
              }}
              onFocus={() => setIsDropdownOpen(true)}
              style={{
                width: '100%', padding: '12px 15px', borderRadius: '8px', border: '1px solid var(--glass-border)',
                backgroundColor: 'var(--bg-dark)', color: 'var(--text-primary)', fontSize: '0.95rem'
              }}
            />
            <button 
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              style={{ 
                padding: '12px 15px', borderRadius: '8px', border: '1px solid var(--glass-border)',
                backgroundColor: 'var(--bg-dark)', color: 'var(--text-primary)', cursor: 'pointer', whiteSpace: 'nowrap'
              }}
            >
              {isDropdownOpen ? 'Close List' : 'Browse All'}
            </button>
          </div>

          {isDropdownOpen && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '8px',
              backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--glass-border)', borderRadius: '8px',
              boxShadow: '0 10px 30px rgba(0,0,0,0.5)', zIndex: 50,
              maxHeight: '400px', overflowY: 'auto'
            }}>
              {isPhysicalResourceMode ? (
                filteredPhysicalResources.length === 0 ? (
                  <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                    No matching approved physical materials available.
                  </div>
                ) : (
                  <table data-testid="mrf-physical-picker-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead style={{ position: 'sticky', top: 0, backgroundColor: '#1a1a2e', zIndex: 51 }}>
                      <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
                        <th style={{ padding: '10px 15px', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Material Code</th>
                        <th style={{ padding: '10px 15px', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Physical Material &amp; Work Group</th>
                        <th style={{ padding: '10px 15px', textAlign: 'right', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Remaining Qty</th>
                        <th style={{ padding: '10px 15px', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Unit</th>
                        <th style={{ padding: '10px 15px', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPhysicalResources.map((acct) => {
                        const parent = boqById.get(acct.consolidatedBoqItemId);
                        return (
                          <tr
                            key={acct.id}
                            data-testid={`mrf-pick-resource-${acct.resourceCode}`}
                            onClick={() => {
                              handleItemSelect(acct.id);
                              setIsDropdownOpen(false);
                              setSearchQuery('');
                            }}
                            style={{
                              borderBottom: '1px solid rgba(255,255,255,0.05)',
                              cursor: 'pointer',
                              transition: 'background-color 0.2s',
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.06)')}
                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                          >
                            <td style={{ padding: '12px 15px', color: 'var(--text-primary)', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                              {acct.resourceCode}
                            </td>
                            <td style={{ padding: '12px 15px', color: 'var(--text-primary)' }}>
                              <div style={{ fontWeight: 600 }}>{acct.resourceDescription}</div>
                              {parent && (
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                  Work Group: {parent.itemCode} · {parent.description}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '12px 15px', color: '#4ade80', textAlign: 'right', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                              {acct.remainingProcurementQty.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                            </td>
                            <td style={{ padding: '12px 15px', color: 'var(--text-secondary)', textAlign: 'center', fontWeight: 600 }}>
                              {acct.resourceUomNormalized}
                            </td>
                            <td style={{ padding: '12px 15px', textAlign: 'center' }}>
                              <button
                                type="button"
                                style={{
                                  padding: '4px 10px', borderRadius: '4px', border: '1px solid var(--accent-color)',
                                  backgroundColor: 'transparent', color: 'var(--accent-color)', cursor: 'pointer',
                                  fontSize: '0.75rem', fontWeight: 'bold',
                                }}
                              >
                                + Add
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              ) : filteredDropdownItems.length === 0 ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No matching items available.
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                  <thead style={{ position: 'sticky', top: 0, backgroundColor: '#1a1a2e', zIndex: 51 }}>
                    <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
                      <th style={{ padding: '10px 15px', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Code</th>
                      <th style={{ padding: '10px 15px', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Category</th>
                      <th style={{ padding: '10px 15px', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Description</th>
                      <th style={{ padding: '10px 15px', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Awarded Qty</th>
                      <th style={{ padding: '10px 15px', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Unit</th>
                      <th style={{ padding: '10px 15px', textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 'bold' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDropdownItems.map(item => {
                      const effectiveQty = (item.revisedQuantity && item.revisedQuantity > 0) ? item.revisedQuantity : item.quantity;
                      const isVO = item.isVariationItem;
                      return (
                        <tr 
                          key={item.id} 
                          onClick={() => {
                            handleItemSelect(item.id);
                            setIsDropdownOpen(false);
                            setSearchQuery('');
                          }}
                          style={{ 
                            borderBottom: '1px solid rgba(255,255,255,0.05)', 
                            cursor: 'pointer',
                            backgroundColor: isVO ? 'rgba(0,200,83,0.05)' : 'transparent',
                            transition: 'background-color 0.2s'
                          }}
                          onMouseEnter={(e) => e.currentTarget.style.backgroundColor = isVO ? 'rgba(0,200,83,0.1)' : 'rgba(255,255,255,0.05)'}
                          onMouseLeave={(e) => e.currentTarget.style.backgroundColor = isVO ? 'rgba(0,200,83,0.05)' : 'transparent'}
                        >
                          <td style={{ padding: '12px 15px', color: 'var(--text-primary)', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                            {isVO && <span style={{ marginRight: '6px', fontSize: '0.65rem', background: 'rgba(0,200,83,0.2)', color: '#00c853', padding: '2px 6px', borderRadius: '8px' }}>VO</span>}
                            {item.itemCode}
                          </td>
                          <td style={{ padding: '12px 15px', color: 'var(--text-secondary)' }}>{item.category || '-'}</td>
                          <td style={{ padding: '12px 15px', color: 'var(--text-primary)' }}>{item.description}</td>
                          <td style={{ padding: '12px 15px', color: 'var(--text-primary)', textAlign: 'center', fontWeight: 'bold' }}>{effectiveQty}</td>
                          <td style={{ padding: '12px 15px', color: 'var(--text-secondary)', textAlign: 'center' }}>{item.unit || '-'}</td>
                          <td style={{ padding: '12px 15px', textAlign: 'center' }}>
                            <button 
                              type="button"
                              style={{ 
                                padding: '4px 10px', borderRadius: '4px', border: '1px solid var(--accent-color)', 
                                backgroundColor: 'transparent', color: 'var(--accent-color)', cursor: 'pointer',
                                fontSize: '0.75rem', fontWeight: 'bold'
                              }}
                            >
                              + Add
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        {/* SELECTED ITEMS TABLE */}
        {selectedCount > 0 ? (
          <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <table data-testid="mrf-selected-items-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ backgroundColor: 'rgba(0,255,163,0.08)' }}>
                  <th style={{ padding: '12px', textAlign: 'left', color: 'var(--text-secondary)', borderBottom: '1px solid var(--glass-border)' }}>
                    {isPhysicalResourceMode ? 'Material Code' : 'Code'}
                  </th>
                  <th style={{ padding: '12px', textAlign: 'left', color: 'var(--text-secondary)', borderBottom: '1px solid var(--glass-border)' }}>Description</th>
                  <th style={{ padding: '12px', textAlign: 'center', color: 'var(--text-secondary)', borderBottom: '1px solid var(--glass-border)' }}>Unit</th>
                  <th style={{ padding: '12px', textAlign: 'right', color: 'var(--text-secondary)', borderBottom: '1px solid var(--glass-border)' }}>
                    {isPhysicalResourceMode ? 'Remaining PRR Balance' : 'Benchmark Balance'}
                  </th>
                  <th style={{ padding: '12px', textAlign: 'right', color: 'var(--accent-color)', borderBottom: '1px solid var(--glass-border)', fontWeight: 'bold', width: '130px' }}>Request Qty</th>
                  <th style={{ padding: '12px', textAlign: 'center', color: 'var(--text-secondary)', borderBottom: '1px solid var(--glass-border)', width: '60px' }}></th>
                </tr>
              </thead>
              <tbody>
                {isPhysicalResourceMode
                  ? selectedPhysicalList.map((acct) => {
                      const parent = boqById.get(acct.consolidatedBoqItemId);
                      const balance = acct.remainingProcurementQty;
                      const qtyVal = quantities[acct.id];
                      const isOverRequest = typeof qtyVal === 'number' && qtyVal > balance + 0.0001;
                      return (
                        <tr key={acct.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                          <td style={{ padding: '12px', color: 'var(--text-primary)', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                            {acct.resourceCode}
                          </td>
                          <td style={{ padding: '12px', color: 'var(--text-primary)', fontSize: '0.85rem' }}>
                            <div style={{ fontWeight: 600 }}>{acct.resourceDescription}</div>
                            {parent && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                                Work Group: {parent.itemCode} · {parent.description}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '12px', textAlign: 'center', color: 'var(--text-primary)', fontWeight: 600 }}>
                            {acct.resourceUomNormalized}
                          </td>
                          <td style={{ padding: '12px', textAlign: 'right', color: '#4ade80', fontWeight: 'bold' }}>
                            {balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} {acct.resourceUomNormalized}
                            {acct.activeApprovedQty !== undefined && (
                              <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: 'normal' }}>
                                of {acct.activeApprovedQty.toLocaleString(undefined, { maximumFractionDigits: 2 })} approved
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '12px', textAlign: 'right' }}>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              data-testid={`mrf-qty-input-${acct.resourceCode}`}
                              value={qtyVal !== undefined ? qtyVal : ''}
                              onChange={(e) => handleQuantityChange(acct.id, e.target.value)}
                              style={{
                                width: '100%', padding: '6px 8px', borderRadius: '6px', textAlign: 'right',
                                border: isOverRequest ? '2px solid #ef4444' : '1px solid var(--glass-border)',
                                backgroundColor: 'var(--bg-dark)',
                                color: isOverRequest ? '#ef4444' : 'var(--text-primary)',
                                fontSize: '0.9rem', fontWeight: 'bold',
                              }}
                            />
                            {isOverRequest && (
                              <div style={{ fontSize: '0.7rem', color: '#ef4444', marginTop: '4px', textAlign: 'right' }}>
                                Exceeds remaining PRR balance
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '12px', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(acct.id)}
                              style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: '1rem' }}
                              title="Remove item"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  : selectedItemsList.map(item => {
                  const effectiveQty = (item.revisedQuantity && item.revisedQuantity > 0) ? item.revisedQuantity : item.quantity;
                  const balance = Math.max(0, effectiveQty - item.deliveredQty);
                  const isOverRequest = typeof quantities[item.id] === 'number' && (quantities[item.id] as number) > balance;
                  const isVO = item.isVariationItem;

                  return (
                    <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)', backgroundColor: isVO ? 'rgba(0,200,83,0.05)' : undefined }}>
                      <td style={{ padding: '12px', color: 'var(--text-primary)', fontWeight: 'bold' }}>
                        {item.itemCode}
                        {isVO && (
                          <span style={{ marginLeft: '6px', fontSize: '0.65rem', background: 'rgba(0,200,83,0.2)', color: '#00c853', padding: '2px 6px', borderRadius: '8px', fontWeight: 'bold' }}>VO</span>
                        )}
                      </td>
                      <td style={{ padding: '12px', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                        {item.description}
                        {resourceAccounts.filter(a => a.consolidatedBoqItemId === item.id && a.activeApprovedPrId).length > 0 && (
                          <select
                            aria-label={`Resource for ${item.itemCode}`}
                            value={resourceChoice[item.id] ?? resourceAccounts.find(a => a.consolidatedBoqItemId === item.id && a.activeApprovedPrId)?.id ?? ''}
                            onChange={e => setResourceChoice(prev => ({ ...prev, [item.id]: e.target.value }))}
                            style={{ display: 'block', marginTop: '6px', width: '100%', padding: '4px 6px', borderRadius: '6px', background: 'var(--bg-dark)', color: 'var(--text-primary)', border: '1px solid var(--glass-border)', fontSize: '0.8rem' }}
                          >
                            {resourceAccounts.filter(a => a.consolidatedBoqItemId === item.id && a.activeApprovedPrId).map(a => (
                              <option key={a.id} value={a.id}>
                                {a.resourceCode} — {a.resourceDescription} ({a.remainingProcurementQty.toLocaleString(undefined, { maximumFractionDigits: 4 })} {a.resourceUomNormalized} remaining)
                              </option>
                            ))}
                          </select>
                        )}
                        {governed && resourceAccounts.filter(a => a.consolidatedBoqItemId === item.id && a.activeApprovedPrId).length === 0 && (
                          <div style={{ marginTop: '6px', color: '#ef4444', fontSize: '0.75rem' }}>No approved resource takeoff for this governed item.</div>
                        )}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center', color: 'var(--text-secondary)' }}>{item.unit || '-'}</td>
                      <td style={{ padding: '12px', textAlign: 'right', color: 'var(--text-primary)', fontWeight: 'bold' }}>
                        {balance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'right' }}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={quantities[item.id] !== undefined ? quantities[item.id] : ''}
                          onChange={e => handleQuantityChange(item.id, e.target.value)}
                          style={{
                            width: '100%', padding: '6px 8px', borderRadius: '6px', textAlign: 'right',
                            border: isOverRequest ? '2px solid #ef4444' : '1px solid var(--glass-border)',
                            backgroundColor: 'var(--bg-dark)',
                            color: isOverRequest ? '#ef4444' : 'var(--text-primary)',
                            fontSize: '0.9rem', fontWeight: 'bold',
                          }}
                        />
                        {isOverRequest && (
                          <div style={{ fontSize: '0.7rem', color: '#ef4444', marginTop: '4px', textAlign: 'right' }}>
                            Exceeds balance
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>
                        <button 
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: '1rem' }}
                          title="Remove item"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-secondary)', border: '1px dashed var(--glass-border)', borderRadius: '8px' }}>
            No items added yet. Search and select {isPhysicalResourceMode ? 'approved physical materials' : 'items'} from the dropdown above.
          </div>
        )}

        {error && (
          <div role="alert" data-testid="mrf-create-error" style={{ padding: '15px', marginTop: '20px', backgroundColor: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', borderRadius: '8px', border: '1px solid rgba(239, 68, 68, 0.3)', fontSize: '0.9rem' }}>
            {error}
          </div>
        )}

        <button
          type="button"
          data-testid="mrf-submit-btn"
          onClick={handleSubmit}
          disabled={isPending || selectedCount === 0 || scopeDrifted}
          style={{
            marginTop: '20px',
            padding: '14px 18px',
            borderRadius: '8px',
            border:
              isPending || selectedCount === 0 || scopeDrifted
                ? '1px solid rgba(148, 163, 184, 0.32)'
                : 'none',
            background:
              isPending || selectedCount === 0 || scopeDrifted
                ? 'rgba(148, 163, 184, 0.14)'
                : 'linear-gradient(135deg, #00f0ff, #00c4d4)',
            color:
              isPending || selectedCount === 0 || scopeDrifted ? '#cbd5e1' : '#020617',
            cursor: isPending || selectedCount === 0 || scopeDrifted ? 'not-allowed' : 'pointer',
            fontSize: '1rem',
            fontWeight: 700,
            boxShadow:
              isPending || selectedCount === 0 || scopeDrifted
                ? 'none'
                : '0 4px 15px rgba(0, 240, 255, 0.25)',
            width: '100%',
          }}
        >
          {isPending ? 'Generating MRF...' : `Submit Material Request (${selectedCount} items)`}
        </button>
      </div>

    </div>
  );
}
