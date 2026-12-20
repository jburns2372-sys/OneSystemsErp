'use client';

export default function PrintOrder() {
  return <button type="button" onClick={() => window.print()} style={{
    background:'transparent',border:'1px solid var(--text-secondary)',color:'var(--text-primary)',
    padding:'10px 20px',borderRadius:'4px',cursor:'pointer'
  }}>Print PO</button>;
}
