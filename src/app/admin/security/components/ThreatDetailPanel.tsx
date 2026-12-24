'use client';

import React, { useEffect, useState } from 'react';
import { getEventDetails } from '@/app/actions/socActions';
import { format } from 'date-fns';
import { ShieldAlert } from 'lucide-react';
import { ErpStatusBadge } from '@/components/erp';

interface PanelProps {
  eventId: string | null;
}

const SECTION_HEADING_STYLE: React.CSSProperties = {
  color: '#f8fafc',
  fontSize: '0.74rem',
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  fontWeight: 700,
  margin: '0 0 8px 0',
  paddingBottom: '6px',
  borderBottom: '1px solid var(--glass-border)',
};

const FIELD_LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  color: 'var(--text-muted)',
  fontSize: '0.7rem',
  marginBottom: '2px',
};

const FIELD_VALUE_STYLE: React.CSSProperties = {
  color: '#e2e8f0',
  fontSize: '0.78rem',
  wordBreak: 'break-word',
};

export default function ThreatDetailPanel({ eventId }: PanelProps) {
  const [event, setEvent] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    if (eventId) {
      setLoading(true);
      getEventDetails(eventId).then((data) => {
        if (!active) return;
        setEvent(data?.event ?? null);
        setLoading(false);
      });
    } else {
      setEvent(null);
    }
    return () => {
      active = false;
    };
  }, [eventId]);

  if (!eventId) {
    return (
      <div
        style={{
          height: '100%',
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-muted)',
          backgroundColor: 'var(--bg-secondary)',
          padding: '24px',
          textAlign: 'center',
          boxSizing: 'border-box',
        }}
      >
        <ShieldAlert size={44} style={{ marginBottom: '12px', color: 'var(--text-muted)', flexShrink: 0 }} />
        <p style={{ fontSize: '0.84rem', margin: 0 }}>
          Select a threat from the map or threat feed to view forensic details.
        </p>
      </div>
    );
  }

  return (
    <div
      style={{
        height: '100%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-secondary)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          flex: '0 0 auto',
          padding: '14px 16px',
          borderBottom: '1px solid var(--glass-border)',
          backgroundColor: 'rgba(9, 13, 22, 0.9)',
          position: 'sticky',
          top: 0,
          zIndex: 10,
        }}
      >
        <h2
          style={{
            fontSize: '0.96rem',
            fontWeight: 700,
            color: 'var(--text-primary)',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            margin: 0,
          }}
        >
          Event Details
        </h2>
      </div>

      <div style={{ flex: '1 1 auto', overflowY: 'auto' }}>
        {loading ? (
          <div style={{ padding: '40px', display: 'flex', justifyContent: 'center', color: 'var(--text-secondary)', fontSize: '0.84rem' }}>
            Loading forensic data...
          </div>
        ) : event ? (
          <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '18px', fontSize: '0.84rem' }}>
            {/* Header Badge */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                padding: '12px',
                borderRadius: '10px',
                border: '1px solid var(--glass-border)',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.66rem', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 4px 0' }}>
                  Threat Type
                </p>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <p style={{ color: '#f8fafc', fontWeight: 700, fontSize: '0.88rem', margin: 0 }}>{event.threatType}</p>
                  {event.simulated && <ErpStatusBadge label="SIMULATED THREAT" tone="purple" size="xs" />}
                </div>
              </div>
              <ErpStatusBadge
                label={String(event.status || 'LOGGED')}
                tone={event.status === 'BLOCKED' ? 'success' : 'danger'}
                size="xs"
              />
            </div>

            {/* Context */}
            <div>
              <h3 style={SECTION_HEADING_STYLE}>Context &amp; Timeline</h3>
              <div className="erp-form-grid-2" style={{ gap: '12px' }}>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Timestamp</span>
                  <span style={FIELD_VALUE_STYLE}>{format(new Date(event.timestamp), 'yyyy-MM-dd HH:mm:ss')}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Environment</span>
                  <span style={FIELD_VALUE_STYLE}>
                    {event.environment} {event.simulated ? '(Simulated)' : ''}
                  </span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Target Module</span>
                  <span style={FIELD_VALUE_STYLE}>{event.module || 'N/A'}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Action Attempted</span>
                  <span style={FIELD_VALUE_STYLE}>{event.actionAttempted || 'N/A'}</span>
                </div>
                <div className="erp-form-span-full">
                  <span style={FIELD_LABEL_STYLE}>API Endpoint</span>
                  <span style={{ ...FIELD_VALUE_STYLE, fontFamily: 'monospace', fontSize: '0.74rem' }}>
                    {event.endpoint || 'N/A'}
                  </span>
                </div>
              </div>
            </div>

            {/* Network Intelligence */}
            <div>
              <h3 style={SECTION_HEADING_STYLE}>Network Intelligence</h3>
              <div className="erp-form-grid-2" style={{ gap: '12px' }}>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Source IP</span>
                  <span style={{ ...FIELD_VALUE_STYLE, fontFamily: 'monospace' }}>{event.sourceIp || 'N/A'}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Location</span>
                  <span style={FIELD_VALUE_STYLE}>
                    {event.city ? `${event.city}, ${event.country}` : event.country || 'Unknown'}
                  </span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>ISP</span>
                  <span style={FIELD_VALUE_STYLE}>{event.isp || 'N/A'}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Organization</span>
                  <span style={FIELD_VALUE_STYLE}>{event.organization || 'N/A'}</span>
                </div>
              </div>
            </div>

            {/* Identity */}
            <div>
              <h3 style={SECTION_HEADING_STYLE}>Identity &amp; Access</h3>
              <div className="erp-form-grid-2" style={{ gap: '12px' }}>
                <div className="erp-form-span-full">
                  <span style={FIELD_LABEL_STYLE}>User Account</span>
                  <span style={FIELD_VALUE_STYLE}>{event.userEmail || event.userId || 'Unauthenticated'}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Role</span>
                  <span style={FIELD_VALUE_STYLE}>{event.userRole || 'N/A'}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Assigned Project</span>
                  <span style={FIELD_VALUE_STYLE}>{event.projectId || 'N/A'}</span>
                </div>
              </div>
            </div>

            {/* System Response */}
            <div>
              <h3 style={SECTION_HEADING_STYLE}>System Response</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Countermeasure Applied</span>
                  <span style={FIELD_VALUE_STYLE}>{event.systemResponse}</span>
                </div>
                <div>
                  <span style={FIELD_LABEL_STYLE}>Final Result</span>
                  <span style={FIELD_VALUE_STYLE}>{event.result}</span>
                </div>

                {event.simulated && (
                  <>
                    <div style={{ borderTop: '1px solid var(--glass-border)', paddingTop: '8px' }}>
                      <span style={{ ...FIELD_LABEL_STYLE, color: '#c084fc', textTransform: 'uppercase', fontWeight: 700 }}>
                        Expected Response (Simulation)
                      </span>
                      <span style={FIELD_VALUE_STYLE}>{event.expectedResponse || 'N/A'}</span>
                    </div>
                    <div>
                      <span style={{ ...FIELD_LABEL_STYLE, color: '#c084fc', textTransform: 'uppercase', fontWeight: 700 }}>
                        Actual Response (Simulation)
                      </span>
                      <span style={FIELD_VALUE_STYLE}>{event.actualResponse || 'N/A'}</span>
                    </div>
                  </>
                )}

                <div>
                  <span style={FIELD_LABEL_STYLE}>Data Exposure</span>
                  <span
                    style={{
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      color: event.dataExposure === 'None' ? '#34d399' : '#fbbf24',
                    }}
                  >
                    {event.dataExposure || 'Unknown'}
                  </span>
                </div>

                {event.message && (
                  <div
                    style={{
                      backgroundColor: '#090d16',
                      padding: '10px',
                      borderRadius: '8px',
                      border: '1px solid var(--glass-border)',
                      fontSize: '0.74rem',
                      fontFamily: 'monospace',
                      color: '#fca5a5',
                      wordBreak: 'break-word',
                    }}
                  >
                    {event.message}
                  </div>
                )}
              </div>
            </div>

            <div style={{ paddingTop: '10px', borderTop: '1px solid var(--glass-border)', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Incident escalation, IP containment, and session revocation are executed with server-side RBAC audit logging in the Security Operations Center console.
            </div>
          </div>
        ) : (
          <div style={{ padding: '40px', textAlign: 'center', color: '#f87171', fontSize: '0.86rem' }}>
            Event not found.
          </div>
        )}
      </div>
    </div>
  );
}
