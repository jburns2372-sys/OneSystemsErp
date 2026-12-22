import 'server-only';
import {cookies} from 'next/headers';
import {verifyOperationalSession} from '@/lib/dal/auth';
import {getUserPermissions} from '@/lib/permissions';
import {prisma} from '@/lib/prisma';
import {isConsolidatedScopeValue} from '@/lib/project-scope-constants';
import {withUboqRlsContext,assertProjectGraphOwnership} from '@/lib/uboq/project-ownership';

export async function receivingScope(kind:'delivery'|'payable',id?:string,create=false) {
  const actor=await verifyOperationalSession();
  if (!actor) return null;
  const {userId,sessionVersion,role}=actor;
  const permissions=await getUserPermissions(userId);
  const allowed=kind==='delivery' ? permissions.DELIVERY_RECEIVING?.[create?'canCreate':'canView']
    : permissions.PAYMENT_ISSUANCE?.canView || permissions.SUPPLIER_PAYABLES?.canView || permissions.ACCOUNTS_PAYABLE?.canView;
  if (!permissions.IS_ADMIN && !allowed) return null;
  const projectId=id ? (kind==='delivery'
    ? await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_delivery_project(${id}::text) AS p`
    : await prisma.$queryRaw<Array<{p:string}>>`SELECT public.uboq_resolve_payable_project(${id}::text) AS p`)[0]?.p
    : (await cookies()).get('activeProjectId')?.value;
  if (!projectId || isConsolidatedScopeValue(projectId)) return null;
  const run=<T>(task:()=>Promise<T>)=>withUboqRlsContext({userId,sessionVersion,projectId},async()=>{
    await assertProjectGraphOwnership(prisma,{userId,userRole:role,projectId});
    return task();
  });
  return {run,projectId,permissions,role,userId};
}

export async function readDelivery(id:string) {
  const scope=await receivingScope('delivery',id);
  if (!scope) return null;
  const delivery=await scope.run(()=>prisma.delivery.findFirst({
    where:{id,po:{mr:{projectId:scope.projectId}}},
    include:{po:{include:{supplier:true,mr:{include:{project:true}}}},
      items:{include:{consolidatedBoqItem:true,canonicalResource:true}},receivedBy:{select:{name:true}},approvedBy:{select:{name:true}}}
  }));
  return delivery ? {delivery,permissions:scope.permissions} : null;
}
