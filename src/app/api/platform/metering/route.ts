import { NextResponse } from 'next/server';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { resolveAuthoritativeTenantScope } from '@/lib/tenant-scope';
import { captureTenantUsageSnapshot, METERING_ENFORCEMENT_MODE } from '@/lib/sec63/usage-metering';

export const dynamic = 'force-dynamic';

export async function GET() {
  const actor = await verifyOperationalSession();
  if (!actor) {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const scope = await resolveAuthoritativeTenantScope();
  if (!scope.activeTenantId) {
    return NextResponse.json(
      { success: true, enforcementMode: METERING_ENFORCEMENT_MODE, metrics: [] },
      { status: 200 }
    );
  }
  const snapshot = await captureTenantUsageSnapshot({
    actor,
    tenantId: scope.activeTenantId,
  });
  return NextResponse.json(
    { success: true, enforcementMode: METERING_ENFORCEMENT_MODE, metric: snapshot },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
