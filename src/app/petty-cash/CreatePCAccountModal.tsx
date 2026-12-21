'use client';

import { useState } from 'react';
import { createPettyCashAccount } from '../actions/pettyCashActions';
import { InheritedProjectField } from '@/components/project-scope/ProjectContextBanner';
import { useRouter } from 'next/navigation';

export default function CreatePCAccountModal({ onClose, projects, users, activeProject = null }: { onClose: () => void, projects: any[], users: any[], activeProject?: { id: string; name: string; status?: string | null; contractNumber?: string | null } | null }) {
  const router = useRouter();
  const [accountName, setAccountName] = useState('');
  const [projectId, setProjectId] = useState(activeProject?.id || '');
  const [scopeDrifted, setScopeDrifted] = useState(false);
  const [custodianId, setCustodianId] = useState('');
  const [fundLimit, setFundLimit] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (scopeDrifted) {
      setError('Active project scope changed in another tab. Close and reopen before creating this account.');
      return;
    }
    if (!accountName || !custodianId || !fundLimit) {
      setError('Please fill in Account Name, Custodian, and Fund Limit.');
      return;
    }

    setLoading(true);
    const res = await createPettyCashAccount({
      accountName,
      projectId: projectId || undefined,
      custodianId,
      fundLimit: parseFloat(fundLimit)
    });

    if (res.success) {
      router.refresh();
      onClose();
    } else {
      setError(res.error || 'Failed to create account');
      setLoading(false);
    }
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 99999,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      backdropFilter: 'blur(4px)', padding: '20px'
    }}>
      <div style={{
        backgroundColor: 'var(--bg-dark, #1a1a2e)',
        borderRadius: '16px',
        border: '1px solid var(--glass-border, rgba(255,255,255,0.1))',
        width: '100%',
        maxWidth: '500px',
        padding: '30px',
        boxShadow: '0 25px 60px rgba(0,0,0,0.5)',
      }}>
        <h2 style={{ margin: '0 0 20px 0', color: 'var(--accent-color)' }}>Create Petty Cash Account</h2>
        
        {error && <div style={{ background: 'rgba(255,50,50,0.1)', color: '#ff6b6b', padding: '10px', borderRadius: '6px', marginBottom: '15px' }}>{error}</div>}

        {activeProject && (
          <InheritedProjectField
            projectId={activeProject.id}
            projectName={activeProject.name}
            projectStatus={activeProject.status}
            contractNumber={activeProject.contractNumber}
            formKey="petty-cash-create"
            formLabel="Create Petty Cash Account"
            isDirty={Boolean(accountName.trim() || fundLimit.trim())}
            onScopeDrift={setScopeDrifted}
          />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <div>
            <label style={{ display: 'block', marginBottom: '5px', color: '#aaa', fontSize: '0.85rem' }}>Account Name *</label>
            <input type="text" value={accountName} onChange={e => setAccountName(e.target.value)} placeholder="e.g. Site A Petty Cash" style={{ width: '100%', padding: '10px', borderRadius: '6px', backgroundColor: '#16213e', color: '#fff', border: '1px solid var(--glass-border)' }} />
          </div>

          {!activeProject && (
            <div>
              <label style={{ display: 'block', marginBottom: '5px', color: '#aaa', fontSize: '0.85rem' }}>Project (Optional — Consolidated Scope)</label>
              <select value={projectId} onChange={e => setProjectId(e.target.value)} style={{ width: '100%', padding: '10px', borderRadius: '6px', backgroundColor: '#16213e', color: '#fff', border: '1px solid var(--glass-border)' }}>
                <option value="">-- No specific project --</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}

          <div>
            <label style={{ display: 'block', marginBottom: '5px', color: '#aaa', fontSize: '0.85rem' }}>Custodian *</label>
            <select value={custodianId} onChange={e => setCustodianId(e.target.value)} style={{ width: '100%', padding: '10px', borderRadius: '6px', backgroundColor: '#16213e', color: '#fff', border: '1px solid var(--glass-border)' }}>
              <option value="">-- Select Custodian --</option>
              {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '5px', color: '#aaa', fontSize: '0.85rem' }}>Fund Limit (₱) *</label>
            <input type="number" step="0.01" value={fundLimit} onChange={e => setFundLimit(e.target.value)} placeholder="e.g. 10000" style={{ width: '100%', padding: '10px', borderRadius: '6px', backgroundColor: '#16213e', color: '#fff', border: '1px solid var(--glass-border)' }} />
          </div>

          <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
            <button onClick={onClose} style={{ flex: 1, padding: '12px', background: 'transparent', border: '1px solid #444', color: '#fff', borderRadius: '6px', cursor: 'pointer' }}>Cancel</button>
            <button onClick={handleSubmit} disabled={loading || scopeDrifted} style={{ flex: 1, padding: '12px', background: 'var(--accent-color)', border: 'none', color: '#000', borderRadius: '6px', cursor: (loading || scopeDrifted) ? 'not-allowed' : 'pointer', fontWeight: 'bold', opacity: (loading || scopeDrifted) ? 0.65 : 1 }}>
              {loading ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
