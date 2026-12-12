'use client';

import React, { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import LogExpenseModal from './LogExpenseModal';

interface Props {
  projects: { id: string; name: string }[];
  users: { id: string; name: string | null }[];
}

export default function LogExpenseClient({ projects, users }: Props) {
  const requestedId = useSearchParams()?.get('logFor');
  const selected = projects.find(project => project.id === requestedId);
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
          onClose={() => setShowModal(false)} 
        />
      )}
    </>
  );
}
