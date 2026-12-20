import {fetchAuthenticatedBackend} from '@/lib/backendAuth';
import {readDelivery} from '@/lib/receivingScope';

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}) {
  const {id}=await params;
  const unavailable=()=>new Response('Proof unavailable. Check the delivery and your access.',{status:404});
  if (!/^[\w-]+$/.test(id)) return unavailable();
  try {
    const record=await readDelivery(id);
    if (!record?.delivery.hasProof || !record.delivery.proofFileUrl) return unavailable();
    const result=await fetchAuthenticatedBackend('/api/delivery/'+id+'/proof',{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (!result.ok) return unavailable();
    const ct = (result.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      const body = await result.arrayBuffer();
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': ct || 'application/octet-stream',
          'Cache-Control': 'private, no-store',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    const url=new URL((await result.json()).url);
    if (url.protocol!=='https:' || !url.hostname.endsWith('.amazonaws.com')) return unavailable();
    return new Response(null,{status:302,headers:{Location:url.href,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  } catch {return unavailable();}
}
