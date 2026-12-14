'use client';

import React, { useTransition } from 'react';
import { deleteProject } from '@/app/actions/project';
import { useRouter } from 'next/navigation';

export default function DeleteProjectButton({ projectId }: { projectId: string }) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  const handleDelete = () => {
    if (confirm('Delete this empty project permanently? Projects with linked records are protected.')) {
      startTransition(async () => {
        try {
          const res = await deleteProject(projectId);
          if (!res?.success) {
            alert(res?.error || 'Deletion was not confirmed.');
          } else {
            router.refresh();
          }
        } catch (error: any) {
          alert('Error: ' + (error.message || 'Error deleting project'));
        }
      });
    }
  };

  return (
    <button
      onClick={handleDelete}
      disabled={isPending}
      style={{
        background: 'transparent',
        border: 'none',
        color: '#ef4444',
        cursor: isPending ? 'not-allowed' : 'pointer',
        fontSize: '0.85rem',
        textDecoration: 'underline',
        opacity: isPending ? 0.5 : 1
      }}
    >
      {isPending ? 'Deleting...' : 'Delete'}
    </button>
  );
}
