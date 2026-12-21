'use client';

import React from 'react';

/**
 * Unmistakable environment banner shown ONLY when NEXT_PUBLIC_TRAINING_MODE === 'true'.
 * Ensures trainees and reviewers never confuse the isolated training workspace with Preview or Production.
 */
export default function TrainingEnvironmentBanner() {
  if (process.env.NEXT_PUBLIC_TRAINING_MODE !== 'true') {
    return null;
  }

  const label =
    process.env.NEXT_PUBLIC_TRAINING_ENV_LABEL ||
    'TRAINING / DEMONSTRATION ENVIRONMENT — SYNTHETIC DATA ONLY · NO REAL PAYMENTS, PAYROLL TRANSFERS, OR EXTERNAL NOTIFICATIONS';

  return (
    <div
      role="status"
      data-testid="training-environment-banner"
      style={{
        width: '100%',
        backgroundColor: '#b45309',
        color: '#fffbeb',
        borderBottom: '2px solid #f59e0b',
        padding: '7px 16px',
        fontSize: '0.78rem',
        fontWeight: 800,
        letterSpacing: '0.04em',
        textAlign: 'center',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        zIndex: 9999,
        position: 'relative',
      }}
    >
      <span
        style={{
          backgroundColor: '#fef3c7',
          color: '#78350f',
          padding: '2px 8px',
          borderRadius: '4px',
          fontSize: '0.72rem',
          fontWeight: 900,
        }}
      >
        TRAINING ONLY
      </span>
      <span>{label}</span>
    </div>
  );
}
