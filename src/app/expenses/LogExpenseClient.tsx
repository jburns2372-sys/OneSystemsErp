'use client';

import React, { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import LogExpenseModal from './LogExpenseModal';

interface Props {
  projects: { id: string; name: string; status?: string | null; contractNumber?: string | null }[];
  users: { id: string; name: string | null }[];
  activeProject?: { id: string; name: string; status?: string | null; contractNumber?: string | null } | null;
}

export default function LogExpenseClient({ projects, users, activeProject = null }: Props) {
  const requestedId = useSearchParams()?.get('logFor');
  const selected = projects.find(project => project.id === requestedId) || null;
  const inheritedProject = selected || activeProject || null;
  const [showModal, setShowModal] = useState(Boolean(selected));

  return (
    <>
      {requestedId && !selected && <p role="alert">The requested project is unavailable. Verify project access before logging an expense.</p>}
      <button 
        onClick={() => setShowModal(true)} 
        style={{
          padding: '8px 16px',
          backgroundColor: 'var(--accent-color)',
          color: '#000',
          border: 'none',
          borderRadius: '8px',
          fontWeight: 'bold',
          cursor: 'pointer'
        }}
      >
        + Log Expense
      </button>

      {showModal && (
        <LogExpenseModal 
          projects={selected ? [selected, ...projects.filter(project => project.id !== selected.id)] : projects} 
          users={users} 
          activeProject={inheritedProject}
          onClose={() => setShowModal(false)} 
        />
      )}
    </>
  );
}
