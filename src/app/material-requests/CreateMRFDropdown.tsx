'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatProjectOptionLabel, type ProjectOptionSummary } from '@/lib/project-scope-constants';

interface ActiveProjectContext {
  id: string;
  name: string;
  ready: boolean;
}

export default function CreateMRFDropdown({
  projects,
  activeProject = null,
}: {
  projects: ProjectOptionSummary[];
  activeProject?: ActiveProjectContext | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const router = useRouter();

  // SYSTEM-WIDE PROJECT CONTEXT INHERITANCE:
  // When a specific authorized project is already selected, DO NOT prompt for another project selection!
  if (activeProject) {
    if (!activeProject.ready) {
      return (
        <Link
          href={`/projects/${activeProject.id}`}
          data-testid="btn-mrf-fix-prerequisites"
          className="btn-primary"
          style={{
            backgroundColor: '#f59e0b',
            color: '#111827',
            boxShadow: 'none',
          }}
          title={`Complete BOQ / Procurement Benchmark prerequisites for ${activeProject.name} first.`}
        >
          Complete BOQ Setup ({activeProject.name}) →
        </Link>
      );
    }

    return (
      <Link
        href={`/material-requests/create?projectId=${encodeURIComponent(activeProject.id)}`}
        data-testid="btn-create-mrf-direct"
        className="btn-primary"
      >
        + Create MRF
      </Link>
    );
  }

  // Consolidated (ALL) scope -> require explicit selection of one eligible procurement-ready project
  if (projects.length === 0) {
    return (
      <button
        className="btn-primary"
        data-testid="btn-create-mrf-disabled"
        style={{ opacity: 0.6, cursor: 'not-allowed' }}
        title="No authorized projects have a procurement-ready Master Materials List / BOQ yet."
        disabled
      >
        + Create MRF (No Ready Projects)
      </button>
    );
  }

  return (
    <div style={{ position: 'relative' }}>
      <button
        className="btn-primary"
        data-testid="btn-create-mrf-consolidated-dropdown"
        onClick={() => setIsOpen(!isOpen)}
      >
        + Create MRF (Select Project) ▾
      </button>

      {isOpen && (
        <div
          data-testid="create-mrf-project-menu"
          style={{
            position: 'absolute',
            top: '110%',
            right: 0,
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--glass-border)',
            borderRadius: '8px',
            boxShadow: '0 4px 15px rgba(0,0,0,0.5)',
            minWidth: '280px',
            zIndex: 1000,
            maxHeight: '300px',
            overflowY: 'auto',
          }}
        >
          <div
            style={{
              padding: '10px 15px',
              borderBottom: '1px solid var(--glass-border)',
              fontSize: '0.82rem',
              color: 'var(--text-secondary)',
            }}
          >
            Consolidated Scope — Choose an Eligible Project
          </div>
          {projects.map((p) => (
            <div
              key={p.id}
              onClick={() => {
                setIsOpen(false);
                router.push(`/material-requests/create?projectId=${encodeURIComponent(p.id)}`);
              }}
              style={{
                padding: '12px 15px',
                cursor: 'pointer',
                borderBottom: '1px solid rgba(255,255,255,0.05)',
                transition: 'background 0.2s',
                color: 'var(--text-primary)',
                fontSize: '0.88rem',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'rgba(0,240,255,0.1)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
            >
              {formatProjectOptionLabel(p, projects)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
