import Link from 'next/link';
import { cookies } from 'next/headers';
import { getPreviewCoverage } from '../actions/executiveActions';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import { withUboqRlsContext, assertProjectGraphOwnership } from '@/lib/uboq/project-ownership';
import { requirePermission } from '@/lib/permissions';

type Score = { riskLevel:string; validationConfidenceScore:number; latestValidationDate:Date|null };
type Report = { reportCode:string; title:string; status:string; createdAt:Date };
type Mode = 'portfolio'|'validation'|'reports';

export async function previewProjects(mode:Mode, id?:string) {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  const failure = <section role="alert" style={{color:'#881337'}}>Unable to verify project access. <Link href="/executive/home">Return to Executive Home</Link></section>;
  try {
    const actor = await verifyOperationalSession();
    if (!actor) return failure;
    const selected = id || (await cookies()).get('executive_projectId')?.value || 'ALL';
    const coverage = await getPreviewCoverage(selected);
    if (!coverage) return mode === 'reports' ? failure : null;
    if (mode === 'validation') await requirePermission(actor.userId,'PROJECT_MANAGEMENT','canView');
    const rows = await Promise.all(coverage.projects.map(async p => {
      const ctx = {userId:actor.userId,sessionVersion:actor.sessionVersion,projectId:p.id};
      const details = await withUboqRlsContext(ctx,async()=>{
        await assertProjectGraphOwnership(prisma,{...ctx,userRole:actor.role});
        return prisma.$transaction(async tx=>{
          if (mode === 'reports') {
            const reports = await tx.$queryRaw<Report[]>`SELECT * FROM public.p9_preview_report_index WHERE "projectId"=${p.id} ORDER BY "createdAt" DESC`;
            return {reports,score:null,pending:null};
          }
          const [score] = await tx.$queryRaw<Score[]>`SELECT * FROM public.p9_preview_score_index WHERE "projectId"=${p.id}`;
          const pending = await tx.aIValidationRecord.count({where:{projectId:p.id,status:'PENDING'}});
          return {score,pending,reports:[] as Report[]};
        });
      }).catch(()=>null);
      return {p,details};
    }));
    const title = mode==='portfolio'?'Project Portfolio':mode==='reports'?'AI Reports Library':'AI Validation';
    return <section style={{color:'#172033'}}>
      <h1 style={{color:'#111827',textShadow:'none'}}>{title}</h1>
      {coverage.partial && <p>Recent authorized projects only. The full directory is unavailable.</p>}
      {!rows.length && <p role="alert">No projects could be verified in this selection. Check the project selector.</p>}
      {rows.map(({p,details})=><article key={p.id} style={{padding:22,background:'white',border:'1px solid #cbd5e1',borderRadius:12,marginBottom:16}}>
        <h2 style={{color:'#172033',textShadow:'none',marginTop:0}}><Link style={{color:'#174eb6'}} href={'/projects/'+p.id}>{p.name}</Link> · {p.status}</h2>
        {mode==='portfolio' && <p>Awarded contract <strong>{p.contractAmount>0?p.contractAmount.toLocaleString('en-PH',{style:'currency',currency:'PHP'}):'Pending'}</strong> · Start {p.start || 'Pending'} · Target {p.target || 'Pending'}</p>}
        {!details ? <p role="alert">Unable to load {mode==='reports'?'project reports':'validation data'}. Retry or check access.</p> :
          mode==='reports' ? details.reports.length ? details.reports.map(r=><p key={r.reportCode}>{r.reportCode} · {r.title} · {r.status} · {r.createdAt.toISOString().slice(0,10)}</p>) : <p>No AI reports have been generated for this project.</p> :
          <><p>{details.score ? 'Risk '+details.score.riskLevel+' · Confidence '+details.score.validationConfidenceScore+'%' : 'No AI score recorded.'} · Pending validations {details.pending}</p>
          {mode==='validation' && id && <Link href={'/projects/'+p.id+'?tab=awarded-boq'}>Review BOQ verification</Link>}</>}
        <p style={{color:'#174eb6'}}>{!id && <Link href={'/executive/validation/'+p.id}>View validation →</Link>} {id && <Link href="/executive/portfolio">Project Portfolio →</Link>} · <Link href={'/material-requests?projectId='+p.id}>Material requests →</Link></p>
      </article>)}
      <Link href="/executive/home">Back to Executive Home</Link>
    </section>;
  } catch { return failure; }
}
