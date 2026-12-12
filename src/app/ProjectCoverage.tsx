import Link from 'next/link';

export type VisibleProject = {id:string; name:string; status:string; contractAmount:number};

export default function ProjectCoverage({projects, partial}: {projects:VisibleProject[]; partial:boolean}) {
  const active = projects.filter(p => ['ACTIVE','ONGOING','STARTED'].includes(p.status));
  const planning = projects.filter(p => p.status === 'PLANNING');
  return <section style={{padding:20, marginBottom:20, border:'1px solid #64748b',borderRadius:12}}>
    <h2>{partial ? 'Recent projects only' : 'Project directory'}</h2>
    <p>{projects.length} visible · {active.length} active · {planning.length} planning</p>
    {partial && <p>Directory access is limited. Company totals cannot be verified.</p>}
    {projects.map(p => <p key={p.id}>
      <Link style={{color:'inherit',textDecoration:'underline'}} href={'/projects/'+encodeURIComponent(p.id)}>{p.name}</Link>
      {' · '}{p.status}{' · '}{p.contractAmount > 0 ? 'Contract '+p.contractAmount.toLocaleString('en-PH',{style:'currency',currency:'PHP'}) : 'Contract pending confirmation'}
    </p>)}
  </section>;
}
