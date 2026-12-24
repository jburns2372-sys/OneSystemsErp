'use client';

import React, { useEffect, useState } from 'react';
import { getApplicableRulesForModule, getRecentAuditLogsForModule } from '@/app/actions/knowledgeEnforcement';
import { AlertCircle, BookOpen, CheckCircle, ChevronDown, ChevronRight, Lock, ShieldAlert } from 'lucide-react';
import { ErpStatusBadge } from '@/components/erp';

interface ApplicableRulesPanelProps {
  moduleName: string;
}

export default function ApplicableRulesPanel({ moduleName }: ApplicableRulesPanelProps) {
  const [rules, setRules] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    async function fetchData() {
      const [rulesRes, logsRes] = await Promise.all([
        getApplicableRulesForModule(moduleName),
        getRecentAuditLogsForModule(moduleName),
      ]);
      if (!active) return;
      if (rulesRes.success) setRules(rulesRes.data || []);
      if (logsRes.success) setAuditLogs(logsRes.data || []);
      setLoading(false);
    }
    fetchData();
    return () => {
      active = false;
    };
  }, [moduleName]);

  if (loading) return null;
  if (rules.length === 0 && auditLogs.length === 0) return null;

  return (
    <section
      data-testid="applicable-rules-panel"
      style={{
        width: '100%',
        marginBottom: '20px',
        background: 'var(--bg-secondary)',
        border: '1px solid var(--glass-border)',
        borderLeft: '3px solid var(--accent-color)',
        borderRadius: '12px',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded(!isExpanded)}
        data-testid="applicable-rules-toggle"
        style={{
          width: '100%',
          background: 'rgba(15, 23, 42, 0.72)',
          border: 'none',
          borderBottom: isExpanded ? '1px solid var(--glass-border)' : 'none',
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          cursor: 'pointer',
          textAlign: 'left',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <ShieldAlert size={18} style={{ color: 'var(--accent-color)', flexShrink: 0 }} />
          <span
            style={{
              fontSize: '0.82rem',
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              color: 'var(--text-primary)',
            }}
          >
            AI Validation Reference &amp; Mandatory Rules
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <ErpStatusBadge label={`Module: ${moduleName}`} tone="info" size="xs" />
          <span style={{ color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center' }}>
            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </span>
        </div>
      </button>

      {isExpanded && (
        <div
          className="erp-form-grid-2"
          style={{
            padding: '16px',
            gap: '16px',
            background: 'rgba(9, 13, 22, 0.55)',
          }}
        >
          {/* Left Column: Applicable Rules */}
          <div
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--glass-border)',
              borderRadius: '10px',
              padding: '14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <h4
              style={{
                margin: 0,
                fontSize: '0.74rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <BookOpen size={14} style={{ color: 'var(--accent-color)' }} />
              <span>Active Knowledge Notebook Rules ({rules.length})</span>
            </h4>

            <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', paddingRight: '4px' }}>
              {rules.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  No specific mandatory rules seeded for this module yet.
                </p>
              ) : (
                rules.map((rule) => (
                  <div
                    key={rule.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(0, 240, 255, 0.05)',
                      border: '1px solid rgba(0, 240, 255, 0.22)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <span style={{ fontWeight: 600, color: '#f8fafc', fontSize: '0.84rem' }}>{rule.ruleTitle}</span>
                      <ErpStatusBadge label={String(rule.severity || 'INFO')} tone="danger" size="xs" />
                    </div>
                    <p style={{ margin: 0, fontSize: '0.78rem', color: '#cbd5e1', lineHeight: 1.45 }}>
                      {rule.ruleDescription}
                    </p>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '0.72rem',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span>Notebook: {rule.notebookName}</span>
                      {rule.sourceLink && (
                        <a
                          href={rule.sourceLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: 'var(--accent-color)', textDecoration: 'underline', fontWeight: 600 }}
                        >
                          View Reference
                        </a>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right Column: Recent Validation Logs */}
          <div
            style={{
              background: 'var(--bg-secondary)',
              border: '1px solid var(--glass-border)',
              borderRadius: '10px',
              padding: '14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <h4
              style={{
                margin: 0,
                fontSize: '0.74rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Lock size={14} style={{ color: '#fbbf24' }} />
              <span>Recent Validation Logs ({auditLogs.length})</span>
            </h4>

            <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', paddingRight: '4px' }}>
              {auditLogs.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  No recent rule enforcements or overrides logged.
                </p>
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(15, 23, 42, 0.72)',
                      border: '1px solid var(--glass-border)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          fontWeight: 600,
                          color: '#f8fafc',
                          fontSize: '0.82rem',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {log.ruleApplied}
                      </span>
                      {log.validationResult === 'BLOCKED' ? (
                        <ErpStatusBadge label="Blocked" tone="danger" size="xs" />
                      ) : log.validationResult === 'APPROVED' ? (
                        <ErpStatusBadge label="Approved" tone="success" size="xs" />
                      ) : (
                        <ErpStatusBadge label="Warning" tone="warning" size="xs" />
                      )}
                    </div>
                    <p style={{ margin: 0, fontSize: '0.78rem', color: '#cbd5e1', display: 'flex', alignItems: 'center', gap: '5px' }}>
                      {log.validationResult === 'BLOCKED' ? (
                        <AlertCircle size={12} style={{ color: '#f87171', flexShrink: 0 }} />
                      ) : (
                        <CheckCircle size={12} style={{ color: '#34d399', flexShrink: 0 }} />
                      )}
                      <span>
                        <strong style={{ color: '#e2e8f0' }}>Action:</strong> {log.actionTaken}
                      </span>
                    </p>
                    {log.overrideRequested && (
                      <div className="erp-alert erp-alert-error" style={{ padding: '6px 8px', fontSize: '0.72rem' }}>
                        <span>
                          Override by {log.overrideApprovedBy}: {log.overrideReason}
                        </span>
                      </div>
                    )}
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textAlign: 'right' }}>
                      {new Date(log.timestamp).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
