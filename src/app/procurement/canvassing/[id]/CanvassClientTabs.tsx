'use client';

import { setActiveProjectCookie } from '@/app/actions/activeProject';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  addSupplierQuotation,
  updateSupplierQuotation,
  autoGeneratePOFromCanvass,
  approveCanvassRecommendation,
  endorseCanvassRecommendation,
  returnCanvassRecommendation,
} from '@/app/actions/canvass';
import { uploadAndAnalyzeQuotationsBulk } from '@/app/actions/aiQuotationActions';
import PrintableCanvass from './PrintableCanvass';

export interface CanvassCapabilities {
  actorRole: string;
  isGuest: boolean;
  canEncodeQuotation: boolean;
  canEditQuotation: boolean;
  canRunAiCompare: boolean;
  canEndorse: boolean;
  canApprove: boolean;
  canReturn: boolean;
  canGeneratePo: boolean;
  hasNonCancelledPo: boolean;
  sodNotice: string | null;
}

export interface CanvassActorLineage {
  preparedByName: string;
  recommendedByName: string | null;
  endorsedByName: string | null;
  approvedByName: string | null;
  lastReturnRemarks: string | null;
}

const DELIVERY_OPTIONS = ['', 'On-hand', '7 Days', '14 Days', '30 Days', '45 Days'];
const PAYMENT_OPTIONS = ['', '60 Days', '30 Days', '15 Days', '50% Down / 50% Delivery', 'COD'];

const DEFAULT_CAPABILITIES: CanvassCapabilities = {
  actorRole: 'UNKNOWN',
  isGuest: true,
  canEncodeQuotation: false,
  canEditQuotation: false,
  canRunAiCompare: false,
  canEndorse: false,
  canApprove: false,
  canReturn: false,
  canGeneratePo: false,
  hasNonCancelledPo: false,
  sodNotice: null,
};

function getNextStepGuidance(canvass: any, caps: CanvassCapabilities): { label: string; responsibleRole: string } {
  if (canvass.status === 'COMPLETED' || caps.hasNonCancelledPo) {
    return {
      label: 'Purchase Order generated. Purchasing submits the PO for independent Project Director approval.',
      responsibleRole: 'Purchasing Officer -> Project Director',
    };
  }
  if (canvass.status === 'APPROVED') {
    return {
      label: 'Supplier recommendation approved. Purchasing Officer may now generate the Purchase Order.',
      responsibleRole: 'Purchasing Officer',
    };
  }
  if (canvass.status === 'ENDORSED') {
    return {
      label: 'Endorsed independently. Awaiting independent Project Director approval (or return for revision).',
      responsibleRole: 'Project Director',
    };
  }
  if (canvass.recommendedSupplierId && canvass.aiSummary) {
    return {
      label: 'AI comparison proposed a supplier. Awaiting independent Project Manager review and endorsement (no approval yet).',
      responsibleRole: 'Project Manager (Independent)',
    };
  }
  if (canvass.aiSummary && !canvass.recommendedSupplierId) {
    return {
      label: 'Top scores are tied so no winning supplier was selected. Review and update quotations before re-running AI Comparison.',
      responsibleRole: 'Purchasing Officer',
    };
  }
  if ((canvass.quotations?.length || 0) === 0) {
    return {
      label: 'Encode complete supplier quotations (unit costs, delivery period, payment terms), then run AI Comparison & Summary.',
      responsibleRole: 'Purchasing Officer',
    };
  }
  return {
    label: 'Draft quotations encoded. Run AI Comparison & Summary to score, rank, and propose a supplier for independent endorsement.',
    responsibleRole: 'Purchasing Officer',
  };
}

export default function CanvassClientTabs({
  canvass,
  suppliers,
  capabilities = DEFAULT_CAPABILITIES,
  actorLineage,
}: {
  canvass: any;
  suppliers: any[];
  capabilities?: CanvassCapabilities;
  actorLineage?: CanvassActorLineage;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'ITEMS' | 'QUOTATIONS' | 'AI_COMPARISON'>('ITEMS');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGeneratingPO, setIsGeneratingPO] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isEndorsing, setIsEndorsing] = useState(false);
  const [isReturning, setIsReturning] = useState(false);

  const [notice, setNotice] = useState('');
  const [noticeKind, setNoticeKind] = useState<'info' | 'error' | 'success'>('info');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const bound = useRef('');

  useEffect(() => {
    if (canvass.projectId && bound.current !== canvass.projectId) {
      bound.current = canvass.projectId;
      void setActiveProjectCookie(canvass.projectId).catch(() => {
        setNoticeKind('error');
        setNotice('Unable to sync the project selector. Refresh the page.');
      });
    }
  }, [canvass.projectId]);

  const perform = async (setPending: (value: boolean) => void, task: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setNotice('');
    try {
      await task();
    } catch {
      setNoticeKind('error');
      setNotice('Could not confirm the operation. Refresh this form to check its status before retrying.');
    } finally {
      setPending(false);
      busy.current = false;
    }
  };

  const handleEndorse = () =>
    perform(setIsEndorsing, async () => {
      const res = await endorseCanvassRecommendation(canvass.id);
      if (res.success) {
        setNoticeKind('success');
        setNotice(res.message || 'Recommendation endorsed. Awaiting independent Project Director approval.');
        router.refresh();
      } else {
        setNoticeKind('error');
        setNotice(res.error || 'Unable to endorse this recommendation.');
      }
    });

  const handleApprove = () =>
    perform(setIsApproving, async () => {
      const res = await approveCanvassRecommendation(canvass.id);
      if (res.success) {
        setNoticeKind('success');
        setNotice(res.message || 'Recommendation approved. Purchasing may now generate the Purchase Order.');
        router.refresh();
      } else {
        setNoticeKind('error');
        setNotice(res.error || 'Unable to approve this recommendation.');
      }
    });

  // Return for revision modal state
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnReason, setReturnReason] = useState('');

  const handleReturn = () =>
    perform(setIsReturning, async () => {
      if (!returnReason.trim()) {
        setNoticeKind('error');
        setNotice('Enter a clear reason before returning the canvass for revision.');
        return;
      }
      const res = await returnCanvassRecommendation(canvass.id, returnReason.trim());
      if (res.success) {
        setShowReturnModal(false);
        setReturnReason('');
        setComparisonResult('');
        setComparisonError('');
        setNoticeKind('success');
        setNotice(res.message || 'Canvass returned to DRAFT for Purchasing revision.');
        router.refresh();
      } else {
        setNoticeKind('error');
        setNotice(res.error || 'Unable to return canvass for revision.');
      }
    });

  // Form states for new / edited quotation
  const [showAddQuote, setShowAddQuote] = useState(false);
  const [editQuotationId, setEditQuotationId] = useState<string | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState('');
  const [deliveryPeriod, setDeliveryPeriod] = useState('7 Days');
  const [paymentTerms, setPaymentTerms] = useState('30 Days');
  const [quoteItems, setQuoteItems] = useState<Record<string, { unitCost: number; quantityAvailable: number }>>({});

  // Print & Email states
  const [showPrint, setShowPrint] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailSelectedSuppliers, setEmailSelectedSuppliers] = useState<string[]>([]);
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  // Upload AI states
  const [showUploadAIModal, setShowUploadAIModal] = useState(false);
  const [uploadAIFiles, setUploadAIFiles] = useState<File[]>([]);
  const [uploadAIResults, setUploadAIResults] = useState<any[] | null>(null);
  const [isUploadingAI, setIsUploadingAI] = useState(false);

  const [comparisonError, setComparisonError] = useState('');
  const [comparisonResult, setComparisonResult] = useState('');

  const handleRunAI = async () => {
    if (isAnalyzing || !capabilities.canRunAiCompare) return;
    setComparisonError('');
    setComparisonResult('');
    setIsAnalyzing(true);
    try {
      const res = await fetch('/api/ai/compare-quotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ canvassId: canvass.id }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setComparisonResult(data.summary);
        setNoticeKind('success');
        setNotice(
          data.tied
            ? 'AI comparison saved. Top scores are tied — no supplier selected. Review quotations before proceeding.'
            : 'AI comparison saved. Proposed supplier recorded in DRAFT status; awaiting independent Project Manager endorsement.'
        );
        router.refresh();
      } else {
        setComparisonError(data.error || 'Unable to save the comparison. Refresh and retry.');
      }
    } catch {
      setComparisonError('Could not confirm the comparison. Refresh to check the saved result.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSubmitQuotation = () =>
    perform(setSaving, async () => {
      if (!selectedSupplier) {
        setNoticeKind('error');
        setNotice('Select a supplier before saving a quotation.');
        return;
      }

      const items = canvass.items.map((item: any) => ({
        canvassItemId: item.id,
        unitCost: quoteItems[item.id]?.unitCost || 0,
        quantityAvailable: quoteItems[item.id]?.quantityAvailable || item.quantityRequired,
      }));

      if (!items.length || items.some((i: { unitCost: number }) => !Number.isFinite(i.unitCost) || i.unitCost <= 0)) {
        setNoticeKind('error');
        setNotice('Enter a positive unit cost for each item.');
        return;
      }

      const terms = { deliveryPeriod: deliveryPeriod || undefined, paymentTerms: paymentTerms || undefined };
      const res = editQuotationId
        ? await updateSupplierQuotation(canvass.id, editQuotationId, selectedSupplier, items, terms)
        : await addSupplierQuotation(canvass.id, selectedSupplier, items, terms);

      if (res.success) {
        setShowAddQuote(false);
        setEditQuotationId(null);
        setComparisonResult('');
        setComparisonError('');
        setQuoteItems({});
        setSelectedSupplier('');
        setDeliveryPeriod('7 Days');
        setPaymentTerms('30 Days');
        setNoticeKind('success');
        setNotice(
          editQuotationId
            ? 'Quotation updated. Previous AI comparison results were cleared — re-run AI Comparison before endorsement.'
            : 'Supplier quotation saved.'
        );
        router.refresh();
      } else {
        setNoticeKind('error');
        setNotice(res.error || 'Unable to save quotation.');
      }
    });

  const handleEditQuotation = (q: any) => {
    if (!capabilities.canEditQuotation) return;
    setEditQuotationId(q.id);
    setSelectedSupplier(q.supplierId);
    setDeliveryPeriod(q.deliveryPeriod || '');
    setPaymentTerms(q.paymentTerms || '');

    const initialQuoteItems: Record<string, { unitCost: number; quantityAvailable: number }> = {};
    q.items.forEach((item: any) => {
      initialQuoteItems[item.canvassItemId] = {
        unitCost: item.unitCost,
        quantityAvailable: item.quantityAvailable,
      };
    });
    setQuoteItems(initialQuoteItems);
    setShowAddQuote(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSendEmail = () =>
    perform(setIsSendingEmail, async () => {
      if (emailSelectedSuppliers.length === 0) {
        setNoticeKind('error');
        setNotice('Select a supplier to preview.');
        return;
      }
      setNoticeKind('info');
      setNotice('Preview only. ' + emailSelectedSuppliers.length + ' supplier(s) selected. No email sent.');
      setShowEmailModal(false);
      setEmailSelectedSuppliers([]);
    });

  const handleUploadAI = () =>
    perform(setIsUploadingAI, async () => {
      if (uploadAIFiles.length === 0) {
        setNoticeKind('error');
        setNotice('Please select quotation files to upload.');
        return;
      }

      setUploadAIResults(null);
      const formData = new FormData();
      uploadAIFiles.forEach((f) => formData.append('files', f));

      const res = await uploadAndAnalyzeQuotationsBulk(canvass.id, formData);
      if (res.success) {
        setUploadAIResults((res.results as any) || []);
        setComparisonResult('');
        router.refresh();
      } else {
        setShowUploadAIModal(false);
        setNoticeKind('error');
        setNotice(res.error || 'Upload could not be confirmed. Check quotations before retrying.');
      }
    });

  const handleGeneratePO = () =>
    perform(setIsGeneratingPO, async () => {
      if (!canvass.recommendedSupplierId) {
        setNoticeKind('error');
        setNotice('No approved supplier selected.');
        return;
      }
      const res = await autoGeneratePOFromCanvass(canvass.id, canvass.recommendedSupplierId);
      if (res.success && res.poId) {
        setNoticeKind('success');
        setNotice('Purchase Order draft generated. Opening Purchase Order...');
        router.push(`/procurement/purchase-orders/${res.poId}`);
      } else {
        setNoticeKind('error');
        setNotice(res.error || 'Unable to generate Purchase Order.');
      }
    });

  const nextStep = getNextStepGuidance(canvass, capabilities);

  return (
    <div className="glass-card" style={{ marginTop: '20px' }}>
      {/* Workflow Guidance & Persisted Actor Lineage Banner */}
      <div
        data-testid="canvass-workflow-banner"
        style={{
          padding: '14px 16px',
          borderRadius: '8px',
          marginBottom: '16px',
          background: 'rgba(59, 130, 246, 0.08)',
          border: '1px solid rgba(59, 130, 246, 0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '8px' }}>
          <div>
            <strong style={{ color: '#93c5fd', fontSize: '0.9rem' }}>Next Step:</strong>{' '}
            <span style={{ color: '#fff', fontSize: '0.9rem' }}>{nextStep.label}</span>
          </div>
          <span style={{ fontSize: '0.82rem', color: '#fde68a', fontWeight: 600 }}>
            Responsible Role: {nextStep.responsibleRole}
          </span>
        </div>
        {actorLineage && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            <span>Prepared by: <strong style={{ color: '#e2e8f0' }}>{actorLineage.preparedByName}</strong></span>
            <span>Recommended by: <strong style={{ color: '#e2e8f0' }}>{actorLineage.recommendedByName || 'Pending AI Comparison'}</strong></span>
            <span>Endorsed by: <strong style={{ color: '#e2e8f0' }}>{actorLineage.endorsedByName || 'Pending Independent Review'}</strong></span>
            <span>Approved by: <strong style={{ color: '#e2e8f0' }}>{actorLineage.approvedByName || 'Pending Independent Approval'}</strong></span>
          </div>
        )}
        {actorLineage?.lastReturnRemarks && canvass.status === 'DRAFT' && (
          <div style={{ marginTop: '8px', fontSize: '0.82rem', color: '#fca5a5' }}>
            Last Return Note: {actorLineage.lastReturnRemarks}
          </div>
        )}
        {capabilities.sodNotice && (
          <div
            data-testid="canvass-sod-notice"
            role="status"
            style={{
              marginTop: '8px',
              padding: '8px 10px',
              borderRadius: '6px',
              background: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              color: '#fde68a',
              fontSize: '0.84rem',
            }}
          >
            {capabilities.sodNotice}
          </div>
        )}
      </div>

      {notice && (
        <p
          role={noticeKind === 'error' ? 'alert' : 'status'}
          data-testid="canvass-notice"
          style={{
            padding: '10px 14px',
            borderRadius: '6px',
            marginBottom: '16px',
            background:
              noticeKind === 'error'
                ? 'rgba(239, 68, 68, 0.12)'
                : noticeKind === 'success'
                ? 'rgba(16, 185, 129, 0.12)'
                : 'rgba(250, 204, 21, 0.12)',
            border:
              noticeKind === 'error'
                ? '1px solid rgba(239, 68, 68, 0.4)'
                : noticeKind === 'success'
                ? '1px solid rgba(16, 185, 129, 0.4)'
                : '1px solid rgba(250, 204, 21, 0.4)',
            color: noticeKind === 'error' ? '#fca5a5' : noticeKind === 'success' ? '#6ee7b7' : '#fde68a',
          }}
        >
          {notice}
        </p>
      )}
      {showPrint && <PrintableCanvass canvass={canvass} onClose={() => setShowPrint(false)} />}

      {showReturnModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.8)', zIndex: 9999, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <div style={{ background: '#1e1e2e', padding: '24px', borderRadius: '12px', width: 'min(480px, 94vw)', border: '1px solid var(--glass-border)', color: '#fff' }}>
            <h3 style={{ margin: '0 0 12px 0', color: '#f59e0b' }}>↩️ Return Canvass for Revision</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '14px' }}>
              Returning this canvass resets it to DRAFT and clears the current recommendation so Purchasing can revise quotations and re-run AI Comparison.
            </p>
            <textarea
              data-testid="canvass-return-reason-input"
              rows={3}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Enter required revision reason (e.g., verify delivery terms or obtain compliant third quote)..."
              style={{ width: '100%', padding: '10px', background: 'rgba(255,255,255,0.06)', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '6px', marginBottom: '16px', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => { setShowReturnModal(false); setReturnReason(''); }} style={{ padding: '8px 16px', background: 'transparent', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px', cursor: 'pointer' }}>
                Cancel
              </button>
              <button
                data-testid="btn-confirm-return-canvass"
                onClick={handleReturn}
                disabled={isReturning || !returnReason.trim()}
                style={{ padding: '8px 16px', background: '#f59e0b', border: 'none', color: '#000', fontWeight: 'bold', borderRadius: '4px', cursor: isReturning ? 'not-allowed' : 'pointer' }}
              >
                {isReturning ? 'Returning...' : 'Confirm Return to Draft'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showEmailModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.8)', zIndex: 9999, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <div style={{ background: '#1e1e2e', padding: '30px', borderRadius: '12px', width: 'min(500px,94vw)', maxHeight: '90vh', overflowY: 'auto', border: '1px solid var(--glass-border)', color: '#fff' }}>
            <h3 style={{ margin: '0 0 20px 0', color: 'var(--accent-color)' }}>📧 Preview supplier email recipients</h3>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '15px' }}>Preview only. No email will be sent.</p>

            <p><strong>Request for quotation · {canvass.canvassNumber}</strong></p>
            <p>Please quote the following items for {canvass.project?.name}. Include delivery period, payment terms and quotation validity.</p>
            <ul>
              {canvass.items.map((i: any) => (
                <li key={i.id}>
                  {i.canonicalResource ? `${i.canonicalResource.resourceCode} — ${i.canonicalResource.resourceDescription}` : (i.consolidatedBoqItem?.description || 'Item')} · {i.quantityRequired} {i.resourceUnit || i.canonicalResource?.resourceUomNormalized || i.consolidatedBoqItem?.unit}
                </li>
              ))}
            </ul>
            <p>Recipients selected: {emailSelectedSuppliers.length}</p>
            <div style={{ maxHeight: '300px', overflowY: 'auto', background: 'rgba(255,255,255,0.05)', padding: '15px', borderRadius: '8px', marginBottom: '20px' }}>
              <div style={{ marginBottom: '10px', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px' }}>
                <label style={{ display: 'flex', alignItems: 'center', cursor: 'pointer', fontWeight: 'bold' }}>
                  <input
                    type="checkbox"
                    style={{ marginRight: '10px', transform: 'scale(1.2)' }}
                    checked={emailSelectedSuppliers.length === suppliers.length && suppliers.length > 0}
                    onChange={(e) => setEmailSelectedSuppliers(e.target.checked ? suppliers.map((s) => s.id) : [])}
                  />
                  Select All Suppliers
                </label>
              </div>
              {suppliers.map((s) => (
                <label key={s.id} style={{ display: 'flex', alignItems: 'center', marginBottom: '10px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    style={{ marginRight: '10px', transform: 'scale(1.2)' }}
                    checked={emailSelectedSuppliers.includes(s.id)}
                    onChange={(e) => {
                      if (e.target.checked) setEmailSelectedSuppliers([...emailSelectedSuppliers, s.id]);
                      else setEmailSelectedSuppliers(emailSelectedSuppliers.filter((id) => id !== s.id));
                    }}
                  />
                  {s.name} {s.email ? `(${s.email})` : '(No Email)'}
                </label>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => { setShowEmailModal(false); setEmailSelectedSuppliers([]); }} style={{ padding: '8px 16px', background: 'transparent', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px', cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleSendEmail} disabled={isSendingEmail || !emailSelectedSuppliers.length} style={{ padding: '8px 16px', background: '#3b82f6', border: 'none', color: '#fff', borderRadius: '4px', cursor: isSendingEmail ? 'not-allowed' : 'pointer', fontWeight: 'bold' }}>
                {isSendingEmail ? 'Checking...' : 'Finish preview'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showUploadAIModal && capabilities.canEncodeQuotation && (
        <div style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.8)', zIndex: 9999, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <div style={{ background: '#1e1e2e', padding: '30px', borderRadius: '12px', width: '550px', border: '1px solid var(--glass-border)', color: '#fff', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 20px 0', color: 'var(--accent-color)', display: 'flex', alignItems: 'center', gap: '10px' }}>
              🤖 Bulk Upload Quotations (AI Extract)
            </h3>

            {!uploadAIResults ? (
              <>
                <p style={{ color: 'var(--text-secondary)', marginBottom: '15px' }}>
                  Upload scanned PDFs or images of the suppliers&apos; quotations. AI will identify the supplier, cross-reference canvassed items, and reject mismatches.
                </p>

                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', marginBottom: '5px' }}>Quotation Files (Multiple Allowed)</label>
                  <input
                    type="file"
                    multiple
                    accept="application/pdf,image/*"
                    onChange={(e) => setUploadAIFiles(Array.from(e.target.files || []))}
                    style={{ width: '100%', padding: '10px', background: 'rgba(255,255,255,0.05)', color: '#fff', border: '1px solid var(--glass-border)', borderRadius: '4px' }}
                  />
                  {uploadAIFiles.length > 0 && (
                    <p style={{ marginTop: '10px', fontSize: '0.85rem', color: 'var(--accent-color)' }}>
                      {uploadAIFiles.length} file(s) selected.
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button onClick={() => { setShowUploadAIModal(false); setUploadAIFiles([]); }} style={{ padding: '8px 16px', background: 'transparent', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px', cursor: 'pointer' }}>Cancel</button>
                  <button onClick={handleUploadAI} disabled={isUploadingAI || uploadAIFiles.length === 0} style={{ padding: '8px 16px', background: 'var(--accent-color)', border: 'none', color: '#000', borderRadius: '4px', cursor: (isUploadingAI || uploadAIFiles.length === 0) ? 'not-allowed' : 'pointer', fontWeight: 'bold' }}>
                    {isUploadingAI ? '🤖 AI Engine Processing...' : 'Upload & Extract Bulk'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h4 style={{ color: '#fff', marginBottom: '15px', borderBottom: '1px solid #444', paddingBottom: '10px' }}>AI Extraction Results</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '20px' }}>
                  {uploadAIResults.map((result, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: '12px',
                        borderRadius: '8px',
                        background: result.success ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                        border: `1px solid ${result.success ? '#10b981' : '#ef4444'}`,
                      }}
                    >
                      <div style={{ fontWeight: 'bold', marginBottom: '5px', display: 'flex', justifyContent: 'space-between' }}>
                        <span>{result.success ? '✅ ' : '❌ '}{result.fileName}</span>
                        {result.success && <span style={{ color: '#10b981' }}>{result.supplierName}</span>}
                      </div>
                      <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                        {result.success ? result.message : result.error}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button onClick={() => { setShowUploadAIModal(false); setUploadAIFiles([]); setUploadAIResults(null); }} style={{ padding: '8px 16px', background: '#3b82f6', border: 'none', color: '#fff', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
                    Done
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px', marginBottom: '20px' }}>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            data-testid="tab-canvass-items"
            onClick={() => setActiveTab('ITEMS')}
            style={{
              background: activeTab === 'ITEMS' ? 'rgba(0, 240, 255, 0.1)' : 'transparent',
              border: activeTab === 'ITEMS' ? '1px solid var(--accent-color)' : '1px solid transparent',
              color: activeTab === 'ITEMS' ? 'var(--accent-color)' : 'var(--text-secondary)',
              padding: '8px 16px', borderRadius: '4px', cursor: 'pointer',
            }}
          >
            Canvassed Items
          </button>
          <button
            data-testid="tab-canvass-quotations"
            onClick={() => setActiveTab('QUOTATIONS')}
            style={{
              background: activeTab === 'QUOTATIONS' ? 'rgba(0, 240, 255, 0.1)' : 'transparent',
              border: activeTab === 'QUOTATIONS' ? '1px solid var(--accent-color)' : '1px solid transparent',
              color: activeTab === 'QUOTATIONS' ? 'var(--accent-color)' : 'var(--text-secondary)',
              padding: '8px 16px', borderRadius: '4px', cursor: 'pointer',
            }}
          >
            Supplier Quotations ({canvass.quotations.length})
          </button>
          <button
            data-testid="tab-canvass-ai"
            onClick={() => setActiveTab('AI_COMPARISON')}
            style={{
              background: activeTab === 'AI_COMPARISON' ? 'rgba(168, 85, 247, 0.2)' : 'transparent',
              border: activeTab === 'AI_COMPARISON' ? '1px solid #a855f7' : '1px solid transparent',
              color: activeTab === 'AI_COMPARISON' ? '#e9d5ff' : 'var(--text-secondary)',
              padding: '8px 16px', borderRadius: '4px', cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: '8px',
            }}
          >
            🤖 AI Tabulation & Summary
          </button>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {capabilities.canEndorse && (
            <button
              data-testid="btn-canvass-endorse"
              onClick={handleEndorse}
              disabled={isEndorsing || saving || isAnalyzing || isUploadingAI}
              style={{
                background: '#3b82f6', border: 'none', color: '#fff', fontWeight: 'bold',
                padding: '8px 16px', borderRadius: '4px', cursor: isEndorsing ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
              }}
            >
              {isEndorsing ? 'Endorsing...' : '✍️ Endorse'}
            </button>
          )}
          {capabilities.canApprove && (
            <button
              data-testid="btn-canvass-approve"
              onClick={handleApprove}
              disabled={isApproving}
              style={{
                background: '#10b981', border: 'none', color: '#fff', fontWeight: 'bold',
                padding: '8px 16px', borderRadius: '4px', cursor: isApproving ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
              }}
            >
              {isApproving ? 'Approving...' : '✅ Approve'}
            </button>
          )}
          {capabilities.canReturn && (
            <button
              data-testid="btn-canvass-return"
              onClick={() => setShowReturnModal(true)}
              disabled={isReturning}
              style={{
                background: 'rgba(245, 158, 11, 0.16)', border: '1px solid #f59e0b', color: '#fde68a', fontWeight: 'bold',
                padding: '8px 14px', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
              }}
            >
              ↩️ Return for Revision
            </button>
          )}
          {canvass.status === 'APPROVED' && capabilities.canGeneratePo && (
            <button
              data-testid="btn-canvass-generate-po"
              onClick={handleGeneratePO}
              disabled={isGeneratingPO}
              style={{
                background: 'var(--accent-color)',
                border: 'none',
                color: '#000',
                fontWeight: 'bold',
                padding: '8px 16px', borderRadius: '4px', cursor: isGeneratingPO ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
              }}
            >
              {isGeneratingPO ? 'Generating...' : '📄 Generate PO'}
            </button>
          )}
          {(canvass.status === 'COMPLETED' || capabilities.hasNonCancelledPo) && (
            <span
              data-testid="badge-po-generated"
              style={{
                padding: '8px 14px', borderRadius: '4px', border: '1px solid var(--accent-color)',
                color: 'var(--text-secondary)', fontWeight: 'bold', fontSize: '0.88rem',
              }}
            >
              PO Generated
            </span>
          )}
          {capabilities.canEncodeQuotation && (
            <button
              onClick={() => setShowEmailModal(true)}
              style={{
                background: 'transparent', border: '1px solid #3b82f6', color: '#3b82f6',
                padding: '8px 16px', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
              }}
            >
              📧 Preview Email
            </button>
          )}
          {!capabilities.isGuest && (
            <button
              onClick={() => setShowPrint(true)}
              style={{
                background: 'var(--accent-color)', border: 'none', color: '#000', fontWeight: 'bold',
                padding: '8px 16px', borderRadius: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
              }}
            >
              🖨️ Print Form
            </button>
          )}
        </div>
      </div>

      {activeTab === 'ITEMS' && (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--glass-border)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '8px' }}>Item Code</th>
              <th style={{ padding: '8px' }}>Description</th>
              <th style={{ padding: '8px' }}>Req. Quantity</th>
            </tr>
          </thead>
          <tbody>
            {canvass.items.map((item: any) => (
              <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '12px 8px', color: '#fff', fontWeight: 600 }}>{item.canonicalResource?.resourceCode || item.consolidatedBoqItem?.itemCode}</td>
                <td style={{ padding: '12px 8px', color: 'var(--text-secondary)' }}>
                  <div style={{ color: '#fff' }}>{item.canonicalResource?.resourceDescription || item.consolidatedBoqItem?.description}</div>
                  {item.canonicalResource && item.consolidatedBoqItem && (
                    <div style={{ fontSize: '0.78rem', marginTop: '2px' }}>Work Group: {item.consolidatedBoqItem.itemCode} · {item.consolidatedBoqItem.description}</div>
                  )}
                </td>
                <td style={{ padding: '12px 8px' }}>{item.quantityRequired} {item.resourceUnit || item.canonicalResource?.resourceUomNormalized || item.consolidatedBoqItem?.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {activeTab === 'QUOTATIONS' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '15px', gap: '10px', flexWrap: 'wrap' }}>
            {canvass.status === 'DRAFT' && capabilities.canEncodeQuotation && (
              <>
                <button
                  data-testid="btn-upload-quotation-ai"
                  onClick={() => setShowUploadAIModal(true)}
                  style={{
                    background: 'var(--accent-color)', color: '#000', padding: '8px 16px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold',
                  }}
                >
                  🤖 Upload Quotation (AI Extract)
                </button>
                <button
                  data-testid="btn-encode-quotation"
                  onClick={() => {
                    setShowAddQuote(!showAddQuote);
                    if (!showAddQuote) {
                      setEditQuotationId(null);
                      setSelectedSupplier('');
                      setDeliveryPeriod('7 Days');
                      setPaymentTerms('30 Days');
                      setQuoteItems({});
                    }
                  }}
                  style={{
                    background: 'transparent', color: 'var(--accent-color)', padding: '8px 16px', borderRadius: '4px', border: '1px solid var(--accent-color)', cursor: 'pointer', fontWeight: 'bold',
                  }}
                >
                  {showAddQuote ? 'Cancel Encoding' : '+ Encode Quotation'}
                </button>
              </>
            )}
          </div>

          {showAddQuote && (capabilities.canEncodeQuotation || capabilities.canEditQuotation) && canvass.status === 'DRAFT' && (
            <div data-testid="quotation-editor-panel" style={{ background: 'rgba(0,0,0,0.3)', padding: '20px', borderRadius: '8px', marginBottom: '20px', border: '1px solid var(--glass-border)' }}>
              <h4 style={{ margin: '0 0 15px 0', color: 'var(--accent-color)' }}>
                {editQuotationId ? 'Edit Supplier Quotation' : 'New Supplier Quotation'}
              </h4>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '15px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Supplier *</label>
                  <select
                    data-testid="quote-supplier-select"
                    value={selectedSupplier}
                    onChange={(e) => setSelectedSupplier(e.target.value)}
                    style={{ width: '100%', padding: '10px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px' }}
                  >
                    <option value="">Select Supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Delivery Period (20% score)</label>
                  <select
                    data-testid="quote-delivery-select"
                    value={deliveryPeriod}
                    onChange={(e) => setDeliveryPeriod(e.target.value)}
                    style={{ width: '100%', padding: '10px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px' }}
                  >
                    {DELIVERY_OPTIONS.map((opt) => (
                      <option key={opt || 'blank'} value={opt}>{opt || 'Not specified (default 50/100)'}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>Payment Terms (20% score)</label>
                  <select
                    data-testid="quote-payment-select"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    style={{ width: '100%', padding: '10px', background: 'rgba(255,255,255,0.05)', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px' }}
                  >
                    {PAYMENT_OPTIONS.map((opt) => (
                      <option key={opt || 'blank'} value={opt}>{opt || 'Not specified (default 50/100)'}</option>
                    ))}
                  </select>
                </div>
              </div>

              <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '15px' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--text-secondary)' }}>
                    <th style={{ padding: '8px' }}>Item</th>
                    <th style={{ padding: '8px' }}>Req Qty</th>
                    <th style={{ padding: '8px' }}>Unit Cost (₱)</th>
                  </tr>
                </thead>
                <tbody>
                  {canvass.items.map((item: any) => (
                    <tr key={item.id}>
                      <td style={{ padding: '8px', color: '#fff' }}>{item.canonicalResource ? `${item.canonicalResource.resourceCode} — ${item.canonicalResource.resourceDescription}` : item.consolidatedBoqItem?.description}</td>
                      <td style={{ padding: '8px' }}>{item.quantityRequired} {item.resourceUnit || item.canonicalResource?.resourceUomNormalized || item.consolidatedBoqItem?.unit}</td>
                      <td style={{ padding: '8px' }}>
                        <input
                          data-testid={`quote-unit-cost-${item.id}`}
                          type="number"
                          step="0.01"
                          placeholder="0.00"
                          value={quoteItems[item.id]?.unitCost || ''}
                          onChange={(e) => setQuoteItems({ ...quoteItems, [item.id]: { ...quoteItems[item.id], unitCost: parseFloat(e.target.value) } })}
                          style={{ width: '100%', padding: '8px', background: 'rgba(0,0,0,0.5)', border: '1px solid var(--glass-border)', color: '#fff', borderRadius: '4px' }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <button
                data-testid="btn-save-quotation"
                disabled={saving || isAnalyzing || isEndorsing}
                onClick={handleSubmitQuotation}
                style={{ background: '#4ade80', color: '#000', padding: '8px 16px', borderRadius: '4px', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
              >
                {saving ? 'Saving...' : (editQuotationId ? 'Update Quotation' : 'Submit Quotation')}
              </button>
            </div>
          )}

          {canvass.quotations.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)' }}>No quotations received yet.</p>
          ) : (
            <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
              {canvass.quotations.map((q: any) => (
                <div
                  key={q.id}
                  data-testid={`quotation-card-${q.supplierId}`}
                  style={{
                    background: 'rgba(255,255,255,0.02)',
                    border: q.isRecommended ? '2px solid #a855f7' : '1px solid var(--glass-border)',
                    padding: '15px', borderRadius: '8px', minWidth: '260px',
                  }}
                >
                  <h4 style={{ margin: '0 0 10px 0', color: q.isRecommended ? '#a855f7' : 'var(--text-primary)' }}>
                    {q.isRecommended && '⭐ '} {q.supplier.name}
                    {q.aiRank ? <span style={{ marginLeft: '8px', fontSize: '0.8rem', color: '#c4b5fd' }}>Rank #{q.aiRank}</span> : null}
                  </h4>
                  <p style={{ margin: '5px 0', color: 'var(--text-secondary)' }}>Total: <strong style={{ color: '#fff' }}>₱{q.totalAmount.toLocaleString()}</strong></p>
                  <p style={{ margin: '5px 0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                    Delivery: {q.deliveryPeriod || <strong style={{ color: '#f59e0b' }}>Missing (required)</strong>} | Payment: {q.paymentTerms || <strong style={{ color: '#f59e0b' }}>Missing (required)</strong>}
                  </p>
                  {(!q.deliveryPeriod || !q.paymentTerms) && (
                    <p data-testid={`quote-incomplete-badge-${q.supplierId}`} style={{ margin: '4px 0', fontSize: '0.78rem', color: '#fbbf24' }}>
                      ⚠️ Incomplete commercial terms — complete before running AI Tabulation.
                    </p>
                  )}
                  {q.aiRationale && <p style={{ margin: '5px 0', color: '#c4b5fd', fontSize: '0.8rem' }}>{q.aiRationale}</p>}
                  <p style={{ margin: '5px 0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Status: {q.status}</p>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px' }}>
                    {q.fileUrl && !capabilities.isGuest ? (
                      <a href={q.fileUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', fontSize: '0.85rem', color: '#3b82f6', textDecoration: 'underline' }}>
                        📄 View Original Quotation
                      </a>
                    ) : (
                      <span></span>
                    )}
                    {canvass.status === 'DRAFT' && capabilities.canEditQuotation && (
                      <button
                        data-testid={`btn-edit-quote-${q.supplierId}`}
                        onClick={() => handleEditQuotation(q)}
                        style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '0.85rem' }}
                      >
                        ✏️ Edit
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'AI_COMPARISON' && (
        <div>
          <div
            data-testid="ai-scoring-disclosure"
            style={{
              padding: '12px 14px',
              marginBottom: '16px',
              borderRadius: '8px',
              background: 'rgba(168, 85, 247, 0.08)',
              border: '1px solid rgba(168, 85, 247, 0.3)',
              fontSize: '0.85rem',
              color: '#e9d5ff',
              lineHeight: 1.5,
            }}
          >
            <strong>How AI Tabulation &amp; Recommendation Works:</strong> Running comparison calculates weighted scores (<strong>60% Price</strong>, <strong>20% Delivery Period</strong>, <strong>20% Payment Terms</strong>), ranks all complete supplier quotations, and <strong>proposes the highest-scoring supplier</strong> for independent Project Manager endorsement and Project Director approval. It does <strong>not</strong> endorse, approve, or award the order. Missing or unrecognized delivery/payment terms are strictly blocked (never given a silent neutral score). Ties select no supplier. Editing any quotation clears prior results so comparison must be re-run.
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              {canvass.quotations.length < 2 && !canvass.aiSummary ? 'We recommend at least 2 complete supplier quotations before running AI Comparison.' : ''}
            </p>
            {capabilities.canRunAiCompare && canvass.status === 'DRAFT' ? (
              <button
                data-testid="btn-run-ai-comparison"
                onClick={handleRunAI}
                disabled={isEndorsing || saving || isUploadingAI || isAnalyzing || canvass.quotations.length === 0}
                style={{
                  background: 'linear-gradient(45deg, #a855f7, #ec4899)',
                  color: '#fff',
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  cursor: canvass.quotations.length === 0 ? 'not-allowed' : 'pointer',
                  fontWeight: 'bold',
                  fontSize: '0.9rem',
                  display: 'flex', alignItems: 'center', gap: '8px',
                }}
              >
                {isAnalyzing ? '🤖 Tabulating...' : (canvass.aiSummary ? '🔄 Re-Run AI Tabulation' : '🤖 Generate AI Comparison & Summary')}
              </button>
            ) : (
              <span data-testid="ai-comparison-readonly-note" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                {canvass.status !== 'DRAFT'
                  ? 'Comparison is locked after endorsement.'
                  : 'Read-only comparison view (only authorized Purchasing Officers with Procurement Recommendation permission may run tabulation).'}
              </span>
            )}
          </div>

          {comparisonError && <p role="alert" data-testid="ai-comparison-error" style={{ color: '#fda4af' }}>{comparisonError}</p>}
          {comparisonResult && <p role="status" data-testid="ai-comparison-saved">Comparison saved.</p>}
          {(comparisonResult || canvass.aiSummary) ? (
            <div
              data-testid="ai-comparison-summary"
              style={{
                background: 'rgba(168, 85, 247, 0.1)',
                border: '1px solid rgba(168, 85, 247, 0.3)',
                padding: '20px',
                borderRadius: '8px',
                whiteSpace: 'pre-wrap',
                lineHeight: '1.6',
                color: '#e9d5ff',
              }}
            >
              {comparisonResult || canvass.aiSummary}
            </div>
          ) : (
            <p style={{ color: 'var(--text-secondary)' }}>No active AI comparison saved yet.</p>
          )}
        </div>
      )}
    </div>
  );
}
