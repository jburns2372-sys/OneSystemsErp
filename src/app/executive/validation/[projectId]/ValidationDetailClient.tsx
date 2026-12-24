'use client';

import React, { useState } from 'react';
import Link from 'next/link';

export default function ValidationDetailClient({ project, validationRecords, validationScore, billings = [] }: any) {
  const [activeTab, setActiveTab] = useState('OVERVIEW');
  const [selectedBillingId, setSelectedBillingId] = useState(billings.length > 0 ? billings[0].id : 'ALL');

  const tabs = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'BOQ', label: 'BOQ Validation' },
    { id: 'BILLING', label: 'Billing Validation' },
    { id: 'PHOTO', label: 'Photo/Image' },
    { id: 'DRONE', label: 'Drone Evidence' },
    { id: 'CCTV', label: 'CCTV/Live Feed' },
    { id: 'SATELLITE', label: 'Satellite' },
    { id: 'PLAN', label: 'Plans Validation' }
  ];

  const getRiskColors = (level: string) => {
    switch (level) {
      case 'GREEN':
        return { bg: 'rgba(16, 185, 129, 0.14)', text: '#6ee7b7', border: 'rgba(16, 185, 129, 0.45)' };
      case 'YELLOW':
        return { bg: 'rgba(245, 158, 11, 0.14)', text: '#fcd34d', border: 'rgba(245, 158, 11, 0.45)' };
      case 'ORANGE':
        return { bg: 'rgba(249, 115, 22, 0.14)', text: '#fdba74', border: 'rgba(249, 115, 22, 0.45)' };
      case 'RED':
        return { bg: 'rgba(239, 68, 68, 0.14)', text: '#fca5a5', border: 'rgba(239, 68, 68, 0.45)' };
      default:
        return { bg: 'rgba(148, 163, 184, 0.12)', text: '#cbd5e1', border: 'rgba(148, 163, 184, 0.35)' };
    }
  };

  const riskColors = getRiskColors(validationScore?.riskLevel || 'GRAY');

  let activeRecords = validationRecords;
  if (activeTab !== 'OVERVIEW') {
    activeRecords = activeRecords.filter((r: any) => r.moduleSource === activeTab);
  }
  if (selectedBillingId !== 'ALL') {
    activeRecords = activeRecords.filter((r: any) => r.relatedBillingId === selectedBillingId);
  }

  const selectedBillingObj = billings.find((b: any) => b.id === selectedBillingId);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 className="erp-page-title" style={{ margin: 0 }}>
            {project.name}
          </h1>
          <p className="erp-page-subtitle" style={{ margin: '4px 0 0' }}>
            Contractor / Client: {project.client}
          </p>
        </div>
        <div
          style={{
            backgroundColor: riskColors.bg,
            color: riskColors.text,
            border: `1px solid ${riskColors.border}`,
            padding: '8px 16px',
            borderRadius: '8px',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <span style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Project Risk Level</span>
          <span style={{ fontSize: '1.05rem', fontWeight: 800 }}>{validationScore?.riskLevel || 'UNRATED'}</span>
        </div>
      </div>

      <div className="erp-card" style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.86rem' }}>Select Accomplishment / Billing:</span>
        <select
          value={selectedBillingId}
          onChange={(e) => setSelectedBillingId(e.target.value)}
          className="erp-select"
          style={{ minWidth: 'min(350px, 100%)' }}
        >
          {billings.length === 0 && <option value="ALL">No Billings Available in ERP</option>}
          {billings.length > 0 && <option value="ALL">View Entire Project (All Billings)</option>}
          {billings.map((b: any) => (
            <option key={b.id} value={b.id}>
              {b.billingNumber} - ₱{b.currentBillingAmount?.toLocaleString()} ({new Date(b.billingDate).toLocaleDateString()})
            </option>
          ))}
        </select>
        {selectedBillingId !== 'ALL' && selectedBillingObj && (
          <span style={{ fontSize: '0.82rem', color: '#34d399', fontWeight: 600 }}>
            Viewing matrix for {selectedBillingObj.billingNumber}
          </span>
        )}
      </div>

      <div style={{ display: 'flex', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 500px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', borderBottom: '1px solid var(--glass-border)', overflowX: 'auto', gap: '4px' }}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  padding: '10px 14px',
                  backgroundColor: 'transparent',
                  border: 'none',
                  borderBottom: activeTab === tab.id ? '2px solid var(--accent-color)' : '2px solid transparent',
                  color: activeTab === tab.id ? 'var(--accent-color)' : 'var(--text-secondary)',
                  fontWeight: activeTab === tab.id ? 700 : 500,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="erp-card" style={{ minHeight: '320px' }}>
            {activeTab === 'OVERVIEW' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <h3 className="erp-section-title" style={{ margin: 0 }}>Executive Validation Summary</h3>
                <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.6, fontSize: '0.9rem' }}>
                  Project accomplishment is reported at <strong style={{ color: 'var(--text-primary)' }}>{(validationScore?.reportedProgress ?? 0).toFixed(1)}%</strong>, while AI-supported validation indicates <strong style={{ color: 'var(--text-primary)' }}>{(validationScore?.aiValidatedProgress ?? 0).toFixed(1)}%</strong> evidence-backed progress.
                </p>
                <div style={{ borderTop: '1px solid var(--glass-border)', paddingTop: '16px' }}>
                  <h4 style={{ margin: '0 0 10px', color: 'var(--text-primary)', fontSize: '0.9rem' }}>Evidence Completeness</h4>
                  <div style={{ width: '100%', height: '8px', backgroundColor: 'rgba(148,163,184,0.2)', borderRadius: '4px', overflow: 'hidden' }}>
                    <div style={{ width: `${validationScore?.evidenceCompletenessScore ?? 0}%`, height: '100%', backgroundColor: '#10b981', borderRadius: '4px' }} />
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '8px' }}>
                    {(validationScore?.evidenceCompletenessScore ?? 0).toFixed(0)}% of required evidence types are present.
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {activeRecords.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                    <p style={{ margin: 0 }}>No validation records found for {activeTab}.</p>
                  </div>
                ) : (
                  activeRecords.map((record: any) => {
                    const rc = getRiskColors(record.riskLevel);
                    return (
                      <div key={record.id} style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--glass-border)', background: 'rgba(255,255,255,0.02)', display: 'flex', gap: '14px' }}>
                        {record.evidenceFileUrl && (
                          <div style={{ width: '110px', height: '110px', backgroundColor: '#0f172a', borderRadius: '8px', overflow: 'hidden', flexShrink: 0 }}>
                            <img src={record.evidenceFileUrl} alt="Evidence" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          </div>
                        )}
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Recorded: {new Date(record.createdAt).toLocaleDateString()}</span>
                            <span style={{ padding: '2px 8px', borderRadius: '4px', backgroundColor: rc.bg, color: rc.text, border: `1px solid ${rc.border}`, fontSize: '0.74rem', fontWeight: 700 }}>
                              Score: {record.aiConfidenceScore} · {record.riskLevel}
                            </span>
                          </div>
                          <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-primary)', lineHeight: 1.5 }}>
                            {record.aiFindings}
                          </p>
                          {record.recommendation && (
                            <div style={{ marginTop: 'auto', fontSize: '0.82rem', fontWeight: 600, color: 'var(--accent-color)' }}>
                              Recommendation: {record.recommendation}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        <div className="erp-card" style={{ flex: '1 1 280px', maxWidth: '340px', position: 'sticky', top: '80px', display: 'grid', gap: '14px' }}>
          <h3 className="erp-section-title" style={{ margin: 0 }}>Executive Action Panel</h3>
          <div style={{ background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 700, marginBottom: '4px' }}>AI Recommendation</div>
            <div style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              {validationScore?.executiveRecommendation || 'Hold for Additional Evidence'}
            </div>
            <p style={{ margin: '6px 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              {validationScore?.requiredAction || 'Variance detected requires site re-inspection.'}
            </p>
            {selectedBillingId !== 'ALL' && selectedBillingObj && (
              <p style={{ margin: '6px 0 0', fontSize: '0.75rem', color: '#34d399', fontWeight: 600 }}>
                Target: {selectedBillingObj.billingNumber}
              </p>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <Link href={`/projects/${project.id}?tab=accomplishments`} className="erp-btn erp-btn-primary erp-btn-sm" style={{ justifyContent: 'center' }}>
              Review Accomplishments &amp; Billing →
            </Link>
            <Link href={`/projects/${project.id}?tab=awarded-boq`} className="erp-btn erp-btn-secondary erp-btn-sm" style={{ justifyContent: 'center' }}>
              Review Awarded BOQ →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
