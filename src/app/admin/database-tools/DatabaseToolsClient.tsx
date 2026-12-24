'use client';

import React, { useState } from 'react';
import { Database, Trash2, AlertTriangle, CheckCircle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ErpModuleShell, ErpFormSection, ErpConfirmDialog } from '@/components/erp';

export default function DatabaseToolsClient() {
  const [isSeeding, setIsSeeding] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [showSeedModal, setShowSeedModal] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);

  const handleSeed = async () => {
    setIsSeeding(true);
    setShowSeedModal(false);
    try {
      const res = await fetch('/api/admin/seed', { method: 'POST' });
      const data = await res.json();

      if (res.ok) {
        toast.success(data.message || 'Seed data generated successfully!');
      } else {
        toast.error(data.error || 'Failed to generate seed data.');
      }
    } catch (error) {
      console.error(error);
      toast.error('An unexpected error occurred while seeding.');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleClear = async () => {
    setIsClearing(true);
    setShowClearModal(false);
    try {
      const res = await fetch('/api/admin/clear-seed', { method: 'POST' });
      const data = await res.json();

      if (res.ok) {
        toast.success(data.message || 'Seed data cleared successfully!');
      } else {
        toast.error(data.error || 'Failed to clear seed data.');
      }
    } catch (error) {
      console.error(error);
      toast.error('An unexpected error occurred while clearing seed data.');
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <ErpModuleShell
      title="Database Tools"
      subtitle="Manage isolated demo seed data for non-production testing, simulation, and training."
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Administration', href: '/settings' },
        { label: 'Database Tools' },
      ]}
      testId="admin-database-tools-page"
    >
      <div className="erp-alert erp-alert-info" role="note">
        <Database size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
        <span>
          <strong>Safety Scope:</strong> Seed operations tag generated records with{' '}
          <code style={{ color: '#67e8f9', fontSize: '0.8rem' }}>isSeedData = true</code> so genuine operational and
          production records remain unaffected during cleanup.
        </span>
      </div>

      <div className="erp-form-grid-2">
        <ErpFormSection
          title="Generate Seed Data"
          subtitle="Populate sample Workers, Suppliers, Subcontractors, and Job Order Contractors for testing."
          badge="NON-DESTRUCTIVE"
          badgeTone="info"
          testId="db-tools-seed-card"
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                background: 'rgba(0, 240, 255, 0.1)',
                border: '1px solid rgba(0, 240, 255, 0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent-color)',
                flexShrink: 0,
              }}
            >
              <Database size={20} />
            </div>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Populates realistic demo master data (workers, suppliers, subcontractors, and job-order contractors). Every
              created row is explicitly flagged as seed data so it can be cleanly removed later.
            </p>
          </div>

          <div style={{ marginTop: 'auto', paddingTop: '8px' }}>
            <button
              type="button"
              onClick={() => setShowSeedModal(true)}
              disabled={isSeeding || isClearing}
              className="erp-btn erp-btn-primary"
              style={{ width: '100%' }}
              data-testid="db-tools-open-seed-modal"
            >
              {isSeeding ? (
                <>
                  <Loader2 size={16} className="erp-spin" />
                  <span>Generating...</span>
                </>
              ) : (
                <>
                  <Database size={16} />
                  <span>Generate Master Data</span>
                </>
              )}
            </button>
          </div>
        </ErpFormSection>

        <ErpFormSection
          title="Clear Seed Data"
          subtitle="Remove previously generated demo records without touching live operational records."
          badge="SEED-ONLY DELETE"
          badgeTone="danger"
          testId="db-tools-clear-card"
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                background: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.38)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fca5a5',
                flexShrink: 0,
              }}
            >
              <Trash2 size={20} />
            </div>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Safely deletes ONLY records flagged with{' '}
              <code style={{ color: '#67e8f9', fontSize: '0.8rem' }}>isSeedData = true</code>. Approved projects,
              documents, financial postings, and production data are never deleted.
            </p>
          </div>

          <div style={{ marginTop: 'auto', paddingTop: '8px' }}>
            <button
              type="button"
              onClick={() => setShowClearModal(true)}
              disabled={isSeeding || isClearing}
              className="erp-btn erp-btn-danger"
              style={{ width: '100%' }}
              data-testid="db-tools-open-clear-modal"
            >
              {isClearing ? (
                <>
                  <Loader2 size={16} className="erp-spin" />
                  <span>Clearing...</span>
                </>
              ) : (
                <>
                  <Trash2 size={16} />
                  <span>Clear All Seed Data</span>
                </>
              )}
            </button>
          </div>
        </ErpFormSection>
      </div>

      <ErpConfirmDialog
        open={showSeedModal}
        title="Confirm Seed Generation"
        subtitle="Creates synthetic demo master records flagged with isSeedData = true."
        confirmLabel="Yes, Generate Data"
        cancelLabel="Cancel"
        busy={isSeeding}
        onCancel={() => setShowSeedModal(false)}
        onConfirm={handleSeed}
        testId="db-tools-seed-confirm-modal"
      >
        <div className="erp-alert erp-alert-info">
          <CheckCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            Are you sure you want to generate seed data? This will create approximately 50 workers, 40 suppliers, and 35
            subcontractors in this environment.
          </span>
        </div>
      </ErpConfirmDialog>

      <ErpConfirmDialog
        open={showClearModal}
        title="Confirm Seed Data Deletion"
        subtitle="Permanently deletes all records marked with isSeedData = true."
        confirmLabel="Yes, Clear Seed Data"
        cancelLabel="Cancel"
        confirmVariant="danger"
        busy={isClearing}
        onCancel={() => setShowClearModal(false)}
        onConfirm={handleClear}
        testId="db-tools-clear-confirm-modal"
      >
        <div className="erp-alert erp-alert-warning">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            Are you sure you want to delete all seed data? This permanently removes generated demo records while leaving
            genuine operational and production records intact.
          </span>
        </div>
      </ErpConfirmDialog>
    </ErpModuleShell>
  );
}
