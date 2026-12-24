'use client';

import { useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createCanvassForm } from '@/app/actions/canvass';
import { ErpModuleShell, ErpFormSection, ErpFormActions } from '@/components/erp';

export default function StartCanvassPage() {
  const router = useRouter();
  const mrId = useSearchParams()?.get('mrId');
  const busy = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function start() {
    if (!mrId || busy.current) return;
    busy.current = true;
    setIsBusy(true);
    setMessage('Preparing canvass draft...');
    try {
      const res = await createCanvassForm(mrId);
      if (!res.success || !res.canvassId) {
        setMessage(res.error || 'Could not confirm creation. Check Active Canvass Forms before retrying.');
        busy.current = false;
        setIsBusy(false);
        return;
      }
      router.replace('/procurement/canvassing/' + encodeURIComponent(res.canvassId));
    } catch {
      setMessage('Could not confirm creation. Check Active Canvass Forms before retrying.');
      busy.current = false;
      setIsBusy(false);
    }
  }

  return (
    <ErpModuleShell
      title="Prepare Canvass Form"
      subtitle="Initialize a supplier quotation comparison draft from an approved Material Request."
      breadcrumbs={[
        { label: 'Dashboard', href: '/' },
        { label: 'Procurement', href: '/procurement' },
        { label: 'Canvassing', href: '/procurement/canvassing' },
        { label: 'Prepare Draft' },
      ]}
      testId="start-canvass-page"
    >
      <div className="erp-form-layout-1col">
        <ErpFormSection
          title={mrId ? 'Ready to Prepare Canvass Draft' : 'Select an Approved Material Request First'}
          subtitle={
            mrId
              ? 'Create a draft from the approved items. No external supplier emails or messages will be sent.'
              : 'Canvassing must be linked to an approved Material Request under your active project scope.'
          }
        >
          {message && (
            <div className="erp-alert erp-alert-info" role="status">
              {message}
            </div>
          )}

          {mrId ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '0.86rem', color: '#cbd5e1' }}>
                Source Request:{' '}
                <Link href={'/material-requests/' + encodeURIComponent(mrId)} style={{ color: '#67e8f9', fontWeight: 600 }}>
                  Review Approved Material Request →
                </Link>
              </div>
              <ErpFormActions align="between">
                <Link href="/procurement/canvassing" className="erp-btn erp-btn-secondary">
                  Cancel
                </Link>
                <button type="button" className="erp-btn erp-btn-primary" disabled={isBusy} onClick={start}>
                  {isBusy ? 'Preparing...' : 'Create or Open Draft'}
                </button>
              </ErpFormActions>
            </div>
          ) : (
            <ErpFormActions align="between">
              <Link href="/procurement/canvassing" className="erp-btn erp-btn-secondary">
                Open Canvassing Register
              </Link>
              <Link href="/material-requests" className="erp-btn erp-btn-primary">
                Browse Approved Material Requests →
              </Link>
            </ErpFormActions>
          )}
        </ErpFormSection>
      </div>
    </ErpModuleShell>
  );
}
