import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import Link from 'next/link';
import { cookies } from 'next/headers';
import DeleteCanvassButton from './DeleteCanvassButton';

import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function CanvassingDashboard() {
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');
  const {userId,sessionVersion,role} = actor;
  const permissions = await getUserPermissions(userId);
  const unavailable = <section role="alert" style={{ padding: '24px' }}><h2>Canvassing unavailable</h2>
    <p>Check project access and retry. Your requests are unchanged.</p>
    <Link href="/material-requests">Open Material Requests</Link></section>;
  if (!permissions.IS_ADMIN && !(permissions.PROCUREMENT as {canView?:boolean}|undefined)?.canView) return unavailable;
  const jar = await cookies();
  const isSuperAdmin = role === 'SUPER_ADMIN' && (jar.get('simulatedRole')?.value || role) === role;
  const canCreateCanvass = Boolean(permissions.IS_ADMIN || permissions.PROCUREMENT?.canCreate);
  const scope = await resolveAuthoritativeProjectScope();
  const load = async () => {
    const projectIds = scope.activeProjectId
      ? [scope.activeProjectId]
      : scope.authorizedProjectIds;
    if (!projectIds.length) return { rows: [], partial: false };
    const rows = await Promise.all(projectIds.map((projectId) =>
      withUboqRlsContext({userId,sessionVersion,projectId},async()=>{
        await assertProjectGraphOwnership(prisma,{userId,userRole:role,projectId});
        const requests = await prisma.materialRequest.findMany({
          where:{projectId,status:'APPROVED',canvassForms:{none:{}}},
          select:{id:true,mrNumber:true,dateNeeded:true,priority:true,project:{select:{name:true}},_count:{select:{items:true}}},
          orderBy:{dateNeeded:'asc'}
        });
        const forms = await prisma.canvassForm.findMany({
          where:{projectId,mr:{projectId}},orderBy:{createdAt:'desc'},
          select:{id:true,canvassNumber:true,status:true,mr:{select:{mrNumber:true}},_count:{select:{quotations:true}}}
        });
        return {requests,forms};
      })));
    return {rows,partial:scope.discoveryStatus!=='OK'};
  };
  const data = await load().catch(()=>null);
  if (!data) return unavailable;
  const mrfForCanvass = data.rows.flatMap(r=>r.requests);
  const activeCanvassForms = data.rows.flatMap(r=>r.forms);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <h1 style={{ color: 'var(--accent-color)', margin: 0, textShadow: '0 0 10px var(--accent-glow)' }}>
          Canvassing & Supplier Comparison
        </h1>
      </div>

      {data.partial && <p>Showing recent authorized projects only.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,520px),1fr))', gap: '20px' }}>
        
        {/* MRFs Awaiting Canvass */}
        <div className="glass-card" style={{overflowX:"auto"}}>
          <h3 style={{ color: 'var(--text-primary)', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px' }}>
            📋 Approved MRFs Ready for Canvass
          </h3>
          {mrfForCanvass.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)' }}>No MRFs awaiting canvass.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '10px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--glass-border)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '8px' }}>MRF Number</th>
                  <th style={{ padding: '8px' }}>Project</th>
                  <th style={{ padding: '8px' }}>Items</th>
                  <th style={{ padding: '8px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {mrfForCanvass.map((mr) => (
                  <tr key={mr.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <td style={{ padding: '12px 8px', color: '#fff' }}><Link href={'/material-requests/'+mr.id}>{mr.mrNumber}</Link><br/><small>{mr.priority} · Needed {mr.dateNeeded?.toLocaleDateString('en-PH',{timeZone:'Asia/Manila',year:'numeric',month:'short',day:'numeric'}) || 'TBA'}</small></td>
                    <td style={{ padding: '12px 8px', color: 'var(--text-secondary)' }}>{mr.project.name}</td>
                    <td style={{ padding: '12px 8px' }}>{mr._count.items}</td>
                    <td style={{ padding: '12px 8px' }}>
                      {canCreateCanvass ? (
                        <Link href={`/procurement/canvassing/new?mrId=${mr.id}`}>
                          <button style={{
                            background: 'rgba(0, 240, 255, 0.1)',
                            border: '1px solid var(--accent-color)',
                            color: 'var(--accent-color)',
                            padding: '6px 12px',
                            borderRadius: '4px',
                            cursor: 'pointer'
                          }}>Start Canvass</button>
                        </Link>
                      ) : (
                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.82rem' }}>Awaiting Purchasing Officer</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Active Canvass Forms */}
        <div className="glass-card" style={{overflowX:"auto"}}>
          <h3 style={{ color: 'var(--text-primary)', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px' }}>
            🔍 Active Canvass Forms
          </h3>
          {activeCanvassForms.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)' }}>No active canvass forms.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '10px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--glass-border)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '8px' }}>Canvass No.</th>
                  <th style={{ padding: '8px' }}>MRF No.</th>
                  <th style={{ padding: '8px' }}>Quotations</th>
                  <th style={{ padding: '8px' }}>Status</th>
                  <th style={{ padding: '8px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {activeCanvassForms.map(cf => (
                  <tr key={cf.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <td style={{ padding: '12px 8px', color: '#fff', fontWeight: 'bold' }}>{cf.canvassNumber}</td>
                    <td style={{ padding: '12px 8px', color: 'var(--text-secondary)' }}>{cf.mr?.mrNumber}</td>
                    <td style={{ padding: '12px 8px' }}>{cf._count.quotations}</td>
                    <td style={{ padding: '12px 8px' }}>
                      <span style={{
                        padding: '4px 8px',
                        borderRadius: '12px',
                        fontSize: '0.8rem',
                        backgroundColor: cf.status === 'COMPLETED' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(234, 179, 8, 0.2)',
                        color: cf.status === 'COMPLETED' ? '#4ade80' : '#facc15'
                      }}>
                        {cf.status}
                      </span>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <Link href={`/procurement/canvassing/${cf.id}`}>
                        <button style={{
                          background: 'transparent',
                          border: '1px solid var(--text-secondary)',
                          color: 'var(--text-primary)',
                          padding: '6px 12px',
                          borderRadius: '4px',
                          cursor: 'pointer'
                        }}>View</button>
                      </Link>
                      {isSuperAdmin && (
                        <DeleteCanvassButton canvassId={cf.id} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

      </div>
    </div>
  );
}

