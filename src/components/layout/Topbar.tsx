import { verifySession } from '@/lib/dal/auth';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { logout } from '@/app/actions/auth';
import { resolveAuthoritativeProjectScope } from '@/lib/project-scope';
import { resolveEffectiveHeaderAccessContext } from '@/lib/uboq/ux-helpers';
import ActiveProjectSelector from './ActiveProjectSelector';
import ExitRolePreviewButton from './ExitRolePreviewButton';
import PageTitle from './PageTitle';
import { OfflineSyncIndicator } from './OfflineSyncIndicator';

export default async function Topbar() {
  const cookieStore = await cookies();
  const __session = await verifySession();
  const sessionId = __session?.id || '';
  const rawSimulatedRole = cookieStore.get('simulatedRole')?.value || null;

  let user: { id: string; name: string | null; role: string } | null = null;
  let assignments: Array<{
    projectId: string;
    project: {
      name: string;
      status: string;
      companyId?: string | null;
      companyCode?: string | null;
      companyName?: string | null;
      contractNumber?: string | null;
      location?: string | null;
      contractAmount: number;
      originalContractDuration: number | null;
    };
    projectRole: string;
    accessLevel: string;
  }> = [];
  let authorizedCompanies: Array<{
    id: string;
    code: string;
    legalName: string;
    status: string;
  }> = [];
  let accessContext = resolveEffectiveHeaderAccessContext(null, null);
  let activeScopeValue = 'ALL_ASSIGNED';
  let activeProjectId: string | null = null;
  let activeCompanyId: string | null = null;
  let companyScopeValue = 'ALL_COMPANIES';
  let canViewAllCompaniesOption = false;
  let staleCookieDetected = false;

  if (sessionId) {
    const dbUser = await prisma.user.findUnique({ where: { id: sessionId } });
    user = dbUser;
    if (dbUser) {
      accessContext = resolveEffectiveHeaderAccessContext(dbUser.role, rawSimulatedRole);
      const scope = await resolveAuthoritativeProjectScope();
      activeScopeValue = scope.scopeValue;
      activeProjectId = scope.activeProjectId;
      activeCompanyId = scope.activeCompanyId;
      companyScopeValue = scope.companyScope.scopeValue;
      canViewAllCompaniesOption = scope.companyScope.canViewAllCompaniesOption;
      staleCookieDetected = scope.staleCookieDetected;
      authorizedCompanies = scope.authorizedCompanies.map((c) => ({
        id: c.id,
        code: c.code,
        legalName: c.legalName,
        status: c.status,
      }));
      assignments = scope.authorizedProjects.map((p) => ({
        projectId: p.id,
        project: {
          name: p.name,
          status: p.status,
          companyId: p.companyId ?? null,
          companyCode: p.companyCode ?? null,
          companyName: p.companyName ?? null,
          contractNumber: p.contractNumber ?? null,
          location: p.location ?? null,
          contractAmount: p.contractAmount ?? 0,
          originalContractDuration: p.originalContractDuration ?? null,
        },
        projectRole: accessContext.realRoleCode,
        accessLevel: accessContext.isGlobalProjectReader ? 'FULL' : 'ASSIGNED',
      }));
    }
  }

  return (
    <header style={{
      minHeight: 'var(--header-height)',
      backgroundColor: 'var(--glass-bg)',
      backdropFilter: 'blur(10px)',
      borderBottom: '1px solid var(--glass-border)',
      display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '10px',
      padding: '8px 20px',
      position: 'sticky',
      top: 0,
      zIndex: 10
    }}>
      <PageTitle />
      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>

        {user && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px', flexWrap: 'wrap' }}>

            <ActiveProjectSelector
              companies={authorizedCompanies}
              activeCompanyId={activeCompanyId}
              companyScopeValue={companyScopeValue}
              canViewAllCompaniesOption={canViewAllCompaniesOption}
              assignments={assignments}
              activeProjectId={activeProjectId}
              activeScopeValue={activeScopeValue}
              staleCookieDetected={staleCookieDetected}
              isGlobalProjectReader={accessContext.isGlobalProjectReader}
            />

            <OfflineSyncIndicator />

            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', borderLeft: '1px solid var(--glass-border)', paddingLeft: '16px' }}>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-primary)' }}>{user.name || 'Signed-in User'}</div>
                {accessContext.isSimulating ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '4px', marginTop: '2px' }}>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        color: '#fbbf24',
                        fontWeight: 700,
                      }}
                      title="Role preview adjusts dashboard navigation only. Approvals always require your real authenticated account."
                    >
                      Previewing: {accessContext.activePreviewRoleLabel} (Signed in: {accessContext.realRoleLabel})
                    </span>
                    <ExitRolePreviewButton />
                  </div>
                ) : (
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-color)', fontWeight: 500 }}>
                    {accessContext.realRoleLabel}
                  </div>
                )}
              </div>

              <form action={logout}>
                <button
                  type="submit"
                  className="allow-guest"
                  style={{
                    background: 'none', border: '1px solid var(--glass-border)', padding: '6px 12px',
                    borderRadius: '6px', color: '#f87171', cursor: 'pointer', fontSize: '0.8rem',
                    fontWeight: 600, transition: 'all 0.2s'
                  }}
                >
                  Sign Out
                </button>
              </form>
            </div>
          </div>
        )}

      </div>
    </header>
  );
}
