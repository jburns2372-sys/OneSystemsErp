'use client';

import { useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createCanvassForm } from '@/app/actions/canvass';

export default function StartCanvassPage() {
  const router = useRouter();
  const mrId = useSearchParams()?.get('mrId');
  const busy = useRef(false);
  const [message,setMessage] = useState('');
  async function start() {
    if (!mrId || busy.current) return;
    busy.current=true;
    setMessage('Preparing form…');
    try {
      const res = await createCanvassForm(mrId);
      if (!res.success || !res.canvassId) {
        setMessage(res.error || 'Could not confirm creation. Check Active Canvass Forms before retrying.');
        busy.current = false;
        return;
      }
      router.replace('/procurement/canvassing/' + encodeURIComponent(res.canvassId));
    } catch {
      setMessage('Could not confirm creation. Check Active Canvass Forms before retrying.');
      busy.current = false;
    }
  }
  return <section><h1>Prepare canvass form</h1>
    {mrId ? <><p><Link href={'/material-requests/'+encodeURIComponent(mrId)}>Review approved request</Link></p>
      <p>Create a draft from the approved items. No supplier emails will be sent.</p>
      <button disabled={busy.current} onClick={start}>Create or open draft</button></> : <p>Select a request first.</p>}
    <p role="status">{message}</p>
    <Link href="/procurement/canvassing">Return to Canvassing</Link>
  </section>;
}
