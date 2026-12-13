import Link from 'next/link';

export type VisibleProject = {id:string; name:string; status:string; contractAmount:number;start?:string;target?:string};

export default function ProjectCoverage({projects, partial}: {projects:VisibleProject[]; partial:boolean}) {
  const active = projects.filter(p => ['ACTIVE','ONGOING','STARTED'].includes(p.status));
  const planning = projects.filter(p => p.status === 'PLANNING');
  return <section style={{padding:20,marginBottom:20,background:'#102039',color:'#f1f5f9',borderRadius:12}}>
    <h2 style={{color:'#fff',textShadow:'none',marginTop:0}}>{partial?'Recent projects only':'Project directory'}</h2>
    <p>{projects.length} visible · {active.length} active · {planning.length} planning</p>
    {partial && <p style={{color:'#fde68a'}}>Limited directory access. Company totals are unavailable.</p>}
    {projects.map(p=><article key={p.id} style={{borderTop:'1px solid #475569',paddingBlock:15,display:'flex',gap:22,flexWrap:'wrap',alignItems:'center'}}>
      <div><Link style={{color:'#67e8f9',textDecoration:'underline'}} href={'/projects/'+encodeURIComponent(p.id)}>{p.name}</Link><br/>{p.status}</div>
      <div>Awarded contract<br/><strong>{p.contractAmount>0?p.contractAmount.toLocaleString('en-PH',{style:'currency',currency:'PHP'}):'Pending'}</strong></div>
      <div>Start · Target<br/>{p.start || 'Pending'} → {p.target || 'Pending'}</div>
      <Link style={{color:'#67e8f9'}} href={'/material-requests?projectId='+encodeURIComponent(p.id)}>Material requests →</Link>
    </article>)}
  </section>;
}
