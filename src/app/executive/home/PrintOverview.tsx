'use client';
export default function PrintOverview(){
  return <button type="button" onClick={()=>window.print()} style={{padding:'8px 16px',cursor:'pointer'}}>Print / Save PDF</button>;
}
