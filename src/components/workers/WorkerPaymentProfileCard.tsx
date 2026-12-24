import React from 'react';
import { Worker } from '@prisma/client';
import PermissionGuard from '@/components/PermissionGuard';
import { ErpStatusBadge } from '@/components/erp';

export default function WorkerPaymentProfileCard({
  worker,
  permissions,
}: {
  worker: Worker;
  permissions: Record<string, any>;
}) {
  const methodTone =
    worker.allowedPaymentMethod === 'Bank Transfer Only'
      ? 'success'
      : worker.allowedPaymentMethod === 'GCash Only'
        ? 'info'
        : 'neutral';

  return (
    <section className="erp-form-section">
      <div className="erp-form-section-header">
        <div>
          <h3 className="erp-form-section-title">Payment &amp; Routing Profile</h3>
          <p className="erp-form-section-subtitle">Authorized bank and digital disbursement channels for payroll batches.</p>
        </div>
        <PermissionGuard permissions={permissions} moduleName="WORKER_DATABASE" action="canEditDraft">
          <ErpStatusBadge label={worker.allowedPaymentMethod || 'Manual Hold'} tone={methodTone} size="xs" />
        </PermissionGuard>
      </div>

      <div className="erp-form-grid-2">
        <div className="erp-form-field">
          <span className="erp-form-label">Payroll Category</span>
          <span style={{ color: '#f8fafc', fontSize: '0.88rem', fontWeight: 600 }}>
            {worker.payrollCategory || 'Not Set'}
          </span>
        </div>
        <div className="erp-form-field">
          <span className="erp-form-label">Allowed Payment Method</span>
          <div>
            <ErpStatusBadge label={worker.allowedPaymentMethod || 'Manual Hold'} tone={methodTone} size="xs" />
          </div>
        </div>
      </div>

      <div className="erp-summary-divider" />

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <h4 style={{ margin: 0, fontSize: '0.86rem', color: '#67e8f9', fontWeight: 700 }}>
          Bank Information (InstaPay / PESONet)
        </h4>
        <div className="erp-form-grid-3">
          <div className="erp-form-field">
            <span className="erp-form-label">Bank Name</span>
            <span style={{ color: '#e2e8f0', fontSize: '0.86rem' }}>{worker.bankName || '—'}</span>
          </div>
          <div className="erp-form-field">
            <span className="erp-form-label">Account Number</span>
            <span style={{ color: '#e2e8f0', fontSize: '0.86rem', fontVariantNumeric: 'tabular-nums' }}>
              {worker.bankAccountNumber || '—'}
            </span>
          </div>
          <div className="erp-form-field">
            <span className="erp-form-label">Verification Status</span>
            <div>
              <ErpStatusBadge
                label={worker.bankVerificationStatus === 'Verified' ? 'VERIFIED' : 'UNVERIFIED'}
                tone={worker.bankVerificationStatus === 'Verified' ? 'success' : 'warning'}
                size="xs"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="erp-summary-divider" />

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <h4 style={{ margin: 0, fontSize: '0.86rem', color: '#67e8f9', fontWeight: 700 }}>
          GCash Information
        </h4>
        <div className="erp-form-grid-3">
          <div className="erp-form-field">
            <span className="erp-form-label">Mobile Number</span>
            <span style={{ color: '#e2e8f0', fontSize: '0.86rem', fontVariantNumeric: 'tabular-nums' }}>
              {worker.gcashNumber || '—'}
            </span>
          </div>
          <div className="erp-form-field">
            <span className="erp-form-label">Account Name</span>
            <span style={{ color: '#e2e8f0', fontSize: '0.86rem' }}>{worker.gcashAccountName || '—'}</span>
          </div>
          <div className="erp-form-field">
            <span className="erp-form-label">Verification Status</span>
            <div>
              <ErpStatusBadge
                label={worker.gcashVerificationStatus === 'Verified' ? 'VERIFIED' : 'PENDING'}
                tone={worker.gcashVerificationStatus === 'Verified' ? 'success' : 'neutral'}
                size="xs"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
