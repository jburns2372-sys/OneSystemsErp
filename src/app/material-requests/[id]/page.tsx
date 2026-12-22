import { verifyOperationalSession } from '@/lib/dal/auth';
import { prisma } from '@/lib/prisma';
import styles from '../../projects/page.module.css';
import React from 'react';
import Link from 'next/link';
import MRWorkflowButtons from './MRWorkflowButtons';
import { redirect } from 'next/navigation';
import { getUserPermissions } from '@/lib/permissions';
import { assertProjectGraphOwnership, withUboqRlsContext } from '@/lib/uboq/project-ownership';
import LinkedTransactionDocuments from '@/components/documents/LinkedTransactionDocuments';

import { isRolePermittedForUboqStage } from '@/lib/uboq/security/stage-rbac';

export const dynamic = 'force-dynamic';

export default async function MaterialRequestDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const actor=await verifyOperationalSession();
  if(!actor) redirect('/login');
  const unavailable=<section role="alert" style={{padding:24}}>
    <h2>Unable to open this material request</h2>
    <p>Check project access and open the existing request from the register before creating another draft.</p>
    <Link href="/material-requests">Return to Material Requests</Link>
  </section>;
  const permissions=await getUserPermissions(actor.userId);
  if(!permissions.IS_ADMIN && !(permissions.PROCUREMENT as {canView?:boolean}|undefined)?.canView) return unavailable;

  // Use the request's own project for deep links, including a new browser session.
  const loaded=await (async()=>{
    const [resolved]=await prisma.$queryRaw<Array<{proj:string|null}>>`SELECT public.uboq_resolve_mr_project(${id}::text) AS proj`;
    const projectId=resolved?.proj;
    if(!projectId) return null;
    const ctx={projectId,userId:actor.userId,sessionVersion:actor.sessionVersion};
    return withUboqRlsContext(ctx,async()=>{
      await assertProjectGraphOwnership(prisma,{projectId,userId:actor.userId,userRole:actor.role,mrId:id});
      const mrRecord = await prisma.materialRequest.findFirst({
        where:{id,projectId},
        include:{
          project:true,
          preparer:{select:{id:true,name:true,role:true}},
          requester:{select:{id:true,name:true,role:true}},
          checker:{select:{id:true,name:true,role:true}},
          approver:{select:{id:true,name:true,role:true}},
          purchaseOrders:true,
          canvassForms:true,
          items:{
            include:{
              consolidatedBoqItem:true,
              canonicalResource:true,
              uboqResourceRequirement:{select:{id:true,versionNumber:true,status:true}},
            },
          },
        }
      });
      if (!mrRecord) return null;

      // Identify independent eligible approvers assigned to this project (excluding requester/preparer/service accounts)
      const assignments = await prisma.projectUserAssignment.findMany({
        where: { projectId, assignmentStatus: { in: ['active', 'ACTIVE'] } },
        select: { userId: true, projectRole: true, accessLevel: true },
      });
      const excludedIds = new Set<string>([mrRecord.requesterId]);
      if (mrRecord.preparerId) excludedIds.add(mrRecord.preparerId);

      const candidateUserIds = Array.from(
        new Set([
          ...assignments
            .filter((a) => !['VIEWER', 'VIEW_ONLY', 'READ_ONLY', 'OBSERVER', 'GUEST'].includes((a.accessLevel || '').toUpperCase()))
            .map((a) => a.userId),
          ...(mrRecord.project.managerId ? [mrRecord.project.managerId] : []),
        ])
      ).filter((uid) => !excludedIds.has(uid) && !uid.startsWith('svc_'));

      const approverUsers = candidateUserIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: candidateUserIds }, status: 'ACTIVE' },
            select: { id: true, name: true, role: true },
            orderBy: { name: 'asc' },
          })
        : [];

      const eligibleApprovers = approverUsers
        .filter((u) => isRolePermittedForUboqStage(u.role, 'UBOQ_MRF_APPROVE'))
        .map((u) => ({ id: u.id, name: u.name || u.id, role: u.role }));

      return { mr: mrRecord, eligibleApprovers };
    });
  })().catch(()=>{console.warn('MR_DETAIL_READ_UNAVAILABLE');return null;});
  if(!loaded?.mr) return unavailable;
  const { mr, eligibleApprovers } = loaded;
  const currentUser=await prisma.user.findUnique({where:{id:actor.userId},select:{id:true,name:true,role:true}});
  const hasPoAllocation =
    mr.purchaseOrders.some((po) => !['CANCELLED', 'VOID', 'REJECTED'].includes((po.status || '').toUpperCase())) ||
    mr.items.some((item) => Number(item.poAllocatedQty ?? 0) > 0);

  return (
    <div style={{ backgroundColor: '#f0f2f5', minHeight: '100vh', padding: '40px 20px', fontFamily: '"Arial", sans-serif' }}>
      
      {/* Workflow Controls (Outside the printable area) */}
      <div style={{ maxWidth: '1000px', margin: '0 auto 20px auto', backgroundColor: 'var(--bg-secondary)', padding: '20px', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Link href={'/material-requests?projectId='+encodeURIComponent(mr.projectId)} style={{ color: 'var(--accent-color)', textDecoration: 'none', fontWeight: 'bold' }}>&larr; Back to MRs</Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
            <span style={{ color: 'var(--text-secondary)' }}>{mr.project.name} · Status</span>
            <span data-testid="mrf-status-badge" className={`badge-${mr.status}`} style={{ fontWeight: 'bold', padding: '6px 12px', borderRadius: '20px', backgroundColor: 'var(--bg-dark)' }}>{mr.status.replace('_', ' ')}</span>
          </div>
        </div>
        <MRWorkflowButtons
          mrId={mr.id}
          status={mr.status}
          currentUser={currentUser}
          requesterId={mr.requesterId}
          preparerId={mr.preparerId}
          hasPoAllocation={hasPoAllocation}
          eligibleApprovers={eligibleApprovers}
        />
      </div>

      {/* Printable MRF Document */}
      <div style={{ 
        maxWidth: '1000px', margin: '0 auto', backgroundColor: '#ffffff', color: '#000000', 
        padding: '50px', borderRadius: '4px', boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
        position: 'relative'
      }}>
        
        {/* Company Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '3px solid #1e3a8a', paddingBottom: '20px', marginBottom: '30px' }}>
          <div>
            <h1 style={{ margin: '0 0 5px 0', color: '#1e3a8a', fontSize: '24px', fontWeight: '900', letterSpacing: '1px' }}>{mr.project.contractor || mr.project.name}</h1>
            <p style={{ margin: 0, fontSize: '14px', color: '#4b5563' }}>{mr.project.name}</p>
            <p style={{ margin: '5px 0 0 0', fontSize: '13px', color: '#6b7280' }}>{mr.project.location || ''}</p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <h2 style={{ margin: '0 0 10px 0', fontSize: '22px', fontWeight: 'bold', color: '#111827' }}>MATERIAL REQUEST FORM</h2>
            <div style={{ border: '1px solid #d1d5db', padding: '10px', borderRadius: '4px', backgroundColor: '#f9fafb', display: 'inline-block', textAlign: 'left' }}>
              <div style={{ marginBottom: '5px' }}><strong>MRF No.</strong> {mr.mrNumber.startsWith('DRAFT') ? <span style={{ color: '#ef4444' }}>{mr.mrNumber}</span> : mr.mrNumber}</div>
              <div><strong>Date:</strong> {new Date(mr.createdAt).toLocaleDateString()}</div>
            </div>
          </div>
        </div>

        {/* AI Validation Stamp */}
        {mr.aiValidationRisk && (
          <div style={{ 
            marginBottom: '30px', padding: '15px', border: `2px dashed ${mr.aiValidationRisk === 'CRITICAL' || mr.aiValidationRisk === 'HIGH' ? '#ef4444' : mr.aiValidationRisk === 'MEDIUM' ? '#f59e0b' : '#10b981'}`,
            backgroundColor: '#f9fafb', borderRadius: '4px', display: 'flex', alignItems: 'flex-start', gap: '15px'
          }}>
            <div style={{ fontSize: '24px' }}>🤖</div>
            <div>
              <h4 style={{ margin: '0 0 5px 0', color: '#111827' }}>AI Validation System - Risk Level: <span style={{ color: mr.aiValidationRisk === 'CRITICAL' || mr.aiValidationRisk === 'HIGH' ? '#ef4444' : mr.aiValidationRisk === 'MEDIUM' ? '#f59e0b' : '#10b981' }}>{mr.aiValidationRisk}</span></h4>
              <p style={{ margin: 0, fontSize: '13px', color: '#4b5563', whiteSpace: 'pre-wrap' }}>{mr.aiValidationNotes}</p>
            </div>
          </div>
        )}

        {/* Project & Request Info */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '30px', fontSize: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '8px' }}>
            <strong style={{ color: '#374151' }}>Project Name:</strong> <span>{mr.project.name}</span>
            <strong style={{ color: '#374151' }}>Location of Use:</strong> <span>{mr.locationOfUse || 'N/A'}</span>
            <strong style={{ color: '#374151' }}>Purpose:</strong> <span>{mr.purpose || 'N/A'}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '8px' }}>
            <strong style={{ color: '#374151' }}>Priority:</strong> <span>{mr.priority}</span>
            <strong style={{ color: '#374151' }}>Date Needed:</strong> <span>{mr.dateNeeded ? new Date(mr.dateNeeded).toLocaleDateString() : 'N/A'}</span>
            <strong style={{ color: '#374151' }}>Remarks:</strong> <span>{mr.remarks || 'None'}</span>
          </div>
        </div>

        {/* Materials Table */}
        <h3 style={{ fontSize: '16px', borderBottom: '2px solid #e5e7eb', paddingBottom: '8px', marginBottom: '15px', color: '#111827' }}>
          Requested Materials
        </h3>
        <table data-testid="mrf-items-table" style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '40px', fontSize: '13px' }}>
          <thead>
            <tr style={{ backgroundColor: '#f3f4f6' }}>
              <th style={{ padding: '10px', border: '1px solid #d1d5db', textAlign: 'center', width: '45px' }}>No.</th>
              <th style={{ padding: '10px', border: '1px solid #d1d5db', textAlign: 'left' }}>Item / Resource Code</th>
              <th style={{ padding: '10px', border: '1px solid #d1d5db', textAlign: 'left' }}>Material Description</th>
              <th style={{ padding: '10px', border: '1px solid #d1d5db', textAlign: 'center' }}>Unit</th>
              <th style={{ padding: '10px', border: '1px solid #d1d5db', textAlign: 'right' }}>
                {mr.project.uboqGovernanceEnabled ? 'Approved / Remaining Balance' : 'Benchmark less delivered'}
              </th>
              <th style={{ padding: '10px', border: '1px solid #d1d5db', textAlign: 'right', backgroundColor: '#e5e7eb', fontWeight: 'bold' }}>Requested Qty</th>
            </tr>
          </thead>
          <tbody>
            {mr.items.map((item, index) => {
              const boq = item.consolidatedBoqItem;
              const res = item.canonicalResource;
              if(!boq || boq.projectId!==mr.projectId) return <tr key={item.id}><td colSpan={6}>Material reference unavailable. Review before submission.</td></tr>;
              const isPhysicalResource = Boolean(res);
              const displayCode = isPhysicalResource ? res!.resourceCode : boq.itemCode;
              const displayDesc = isPhysicalResource ? res!.resourceDescription : boq.description;
              const displayUnit = isPhysicalResource ? (item.resourceUnit || res!.resourceUomNormalized) : boq.unit;
              const remainingBal = isPhysicalResource
                ? Number(res!.remainingProcurementQty)
                : Math.max(0, (boq.revisedQuantity || boq.quantity) - boq.deliveredQty);
              const approvedTotal = isPhysicalResource
                ? Number(res!.activeApprovedQty)
                : Number(boq.revisedQuantity || boq.quantity);
              const openReserved = isPhysicalResource ? Number(res!.openMrReservedQty) : 0;

              return (
                <React.Fragment key={item.id}>
                <tr data-testid={`mrf-item-row-${index}`}>
                  <td style={{ padding: '8px', border: '1px solid #d1d5db', textAlign: 'center' }}>{index + 1}</td>
                  <td style={{ padding: '8px', border: '1px solid #d1d5db', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                    <div>{displayCode}</div>
                    {isPhysicalResource && (
                      <div style={{ fontSize: '11px', fontWeight: 'normal', color: '#6b7280', marginTop: '2px' }}>
                        WBS: {boq.itemCode}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '8px', border: '1px solid #d1d5db' }}>
                    <div style={{ fontWeight: isPhysicalResource ? 600 : 400 }}>{displayDesc}</div>
                    {isPhysicalResource && (
                      <div style={{ fontSize: '11px', color: '#4b5563', marginTop: '3px' }}>
                        Work Group: {boq.itemCode} · {boq.description}
                        {item.uboqResourceRequirement ? ` · PRR v${item.uboqResourceRequirement.versionNumber}` : ''}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '8px', border: '1px solid #d1d5db', textAlign: 'center', fontWeight: 600 }}>{displayUnit}</td>
                  <td style={{ padding: '8px', border: '1px solid #d1d5db', textAlign: 'right' }}>
                    <div style={{ fontWeight: 600 }}>
                      {remainingBal.toLocaleString(undefined, { maximumFractionDigits: 2 })} {displayUnit}
                    </div>
                    {isPhysicalResource && (
                      <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>
                        of {approvedTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })} {displayUnit} approved
                        {openReserved > 0 ? ` (${openReserved.toLocaleString(undefined, { maximumFractionDigits: 2 })} reserved)` : ''}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '8px', border: '1px solid #d1d5db', textAlign: 'right', fontWeight: 'bold' }}>
                    {item.quantity.toLocaleString(undefined, { maximumFractionDigits: 2 })} {displayUnit}
                  </td>
                </tr>
                {item.breakdownData && Array.isArray(item.breakdownData) && item.breakdownData.length > 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: '10px 20px', backgroundColor: '#f9fafb', border: '1px solid #d1d5db' }}>
                      <div style={{ marginLeft: '40px', padding: '10px', backgroundColor: '#fff', border: '1px dashed #d1d5db', borderRadius: '4px' }}>
                        <h4 style={{ margin: '0 0 10px 0', fontSize: '13px', color: '#1e3a8a' }}>Breakdown Details</h4>
                        <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid #e5e7eb', color: '#4b5563' }}>
                              <th style={{ textAlign: 'left', padding: '4px' }}>Description</th>
                              <th style={{ textAlign: 'right', padding: '4px' }}>Qty</th>
                              <th style={{ textAlign: 'center', padding: '4px' }}>Unit</th>
                              <th style={{ textAlign: 'right', padding: '4px' }}>Est. Unit Price</th>
                              <th style={{ textAlign: 'left', padding: '4px' }}>Supplier</th>
                              <th style={{ textAlign: 'center', padding: '4px' }}>VAT?</th>
                            </tr>
                          </thead>
                          <tbody>
                            {item.breakdownData.map((bd: any, idx: number) => (
                              <tr key={idx} style={{ borderBottom: '1px solid #f3f4f6' }}>
                                <td style={{ padding: '4px' }}>{bd.description}</td>
                                <td style={{ padding: '4px', textAlign: 'right' }}>{Number(bd.quantity).toLocaleString()}</td>
                                <td style={{ padding: '4px', textAlign: 'center' }}>{bd.unit}</td>
                                <td style={{ padding: '4px', textAlign: 'right' }}>₱{Number(bd.unitPrice).toLocaleString(undefined, {minimumFractionDigits: 2})}</td>
                                <td style={{ padding: '4px' }}>{bd.supplierName || '-'}</td>
                                <td style={{ padding: '4px', textAlign: 'center' }}>{bd.isVat ? 'Yes' : 'No'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>

        {/* Signatures */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '18px', marginTop: '60px' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ borderBottom: '1px solid #000', paddingBottom: '5px', marginBottom: '10px', minHeight: '30px', fontWeight: 'bold', color: '#1e3a8a', fontSize: '13px' }}>
              {mr.preparer?.name || mr.requester?.name || '______________________'}
            </div>
            <div style={{ fontSize: '12px', fontWeight: 'bold' }}>Prepared By</div>
            <div style={{ fontSize: '11px', color: '#6b7280' }}>
              {(mr.preparer?.role || mr.requester?.role || 'Authenticated Creator').replace(/_/g, ' ')}
            </div>
          </div>

          <div style={{ textAlign: 'center' }}>
            <div style={{ borderBottom: '1px solid #000', paddingBottom: '5px', marginBottom: '10px', minHeight: '30px', fontWeight: 'bold', color: '#1e3a8a', fontSize: '13px' }}>
              {mr.requester?.name || '______________________'}
            </div>
            <div style={{ fontSize: '12px', fontWeight: 'bold' }}>Requested By</div>
            <div style={{ fontSize: '11px', color: '#6b7280' }}>
              {(mr.requester?.role || 'Requester').replace(/_/g, ' ')}
            </div>
          </div>

          <div style={{ textAlign: 'center' }}>
            <div style={{ borderBottom: '1px solid #000', paddingBottom: '5px', marginBottom: '10px', minHeight: '30px', fontWeight: 'bold', color: '#1e3a8a', fontSize: '13px' }}>
              {mr.checker?.name || '______________________'}
            </div>
            <div style={{ fontSize: '12px', fontWeight: 'bold' }}>Checked & Endorsed By</div>
            <div style={{ fontSize: '11px', color: '#6b7280' }}>
              {mr.checker?.role ? mr.checker.role.replace(/_/g, ' ') : 'Cost Control / PM'}
            </div>
          </div>

          <div style={{ textAlign: 'center', position: 'relative' }}>
            {mr.status === 'APPROVED' && (
              <div style={{
                position: 'absolute',
                top: '-30px',
                left: '50%',
                transform: 'translateX(-50%) rotate(-5deg)',
                border: '3px solid #16a34a',
                color: '#16a34a',
                padding: '4px 12px',
                borderRadius: '4px',
                fontWeight: '900',
                fontSize: '18px',
                letterSpacing: '2px',
                textTransform: 'uppercase',
                opacity: 0.8,
                pointerEvents: 'none',
                backgroundColor: 'rgba(255,255,255,0.7)',
                zIndex: 10
              }}>
                APPROVED
              </div>
            )}
            <div style={{ borderBottom: '1px solid #000', paddingBottom: '5px', marginBottom: '10px', minHeight: '30px', fontWeight: 'bold', color: '#1e3a8a', fontSize: '13px', position: 'relative', zIndex: 1 }}>
              {mr.approver?.name || '______________________'}
            </div>
            <div style={{ fontSize: '12px', fontWeight: 'bold' }}>Approved By</div>
            <div style={{ fontSize: '11px', color: '#6b7280' }}>
              {mr.approver?.role ? mr.approver.role.replace(/_/g, ' ') : 'Independent PM / Director'}
            </div>
          </div>
        </div>

      </div>

      <h2 style={{ color: 'var(--text-primary)', marginTop: '40px', marginBottom: '20px', maxWidth: '1000px', margin: '40px auto 20px auto' }}>Related Canvass Forms</h2>
      <div className={styles.tableContainer} style={{ maxWidth: '1000px', margin: '0 auto' }}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Canvass Number</th>
              <th>Date</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {!mr.canvassForms || mr.canvassForms.length === 0 ? (
              <tr>
                <td colSpan={4} className={styles.emptyState}>No canvass forms generated for this MR yet.</td>
              </tr>
            ) : mr.canvassForms.map((cf: any) => (
              <tr key={cf.id}>
                <td>{cf.canvassNumber}</td>
                <td>{new Date(cf.createdAt).toLocaleDateString()}</td>
                <td>{cf.status}</td>
                <td>
                  <Link href={`/procurement/canvassing/${cf.id}`} style={{ color: '#3b82f6', textDecoration: 'underline', fontWeight: 'bold' }}>
                    View Canvass Form
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 style={{ color: 'var(--text-primary)', marginTop: '40px', marginBottom: '20px', maxWidth: '1000px', margin: '40px auto 20px auto' }}>Related Purchase Orders</h2>
      <div className={styles.tableContainer} style={{ maxWidth: '1000px', margin: '0 auto' }}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>PO Number</th>
              <th>Date</th>
              <th>Status</th>
              <th>Total Amount</th>
            </tr>
          </thead>
          <tbody>
            {mr.purchaseOrders.length === 0 ? (
              <tr>
                <td colSpan={4} className={styles.emptyState}>No purchase orders generated for this MR yet.</td>
              </tr>
            ) : mr.purchaseOrders.map(po => (
              <tr key={po.id}>
                <td>{po.poNumber}</td>
                <td>{new Date(po.createdAt).toLocaleDateString()}</td>
                <td>{po.status}</td>
                <td>₱ {po.totalAmount?.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
        <LinkedTransactionDocuments
          projectId={mr.projectId}
          title="Linked Material Request & Benchmark Documents"
          matchTerms={[mr.mrNumber, 'MRF_', 'MASTERMATERIALSLIST', 'PROCUREMENTBENCHMARK']}
          moduleKeywords={['PROCUREMENT', 'MATERIAL']}
          documentRoles={['PROCUREMENT']}
        />
      </div>

      <style>{`
        .badge-DRAFT { background-color: rgba(148, 163, 184, 0.2); color: #cbd5e1; }
        .badge-AI_CHECKING { background-color: rgba(56, 189, 248, 0.2); color: #38bdf8; }
        .badge-SUBMITTED { background-color: rgba(250, 204, 21, 0.2); color: #facc15; }
        .badge-FOR_REVIEW { background-color: rgba(168, 85, 247, 0.2); color: #c084fc; }
        .badge-APPROVED { background-color: rgba(74, 222, 128, 0.2); color: #4ade80; }
        .badge-REJECTED { background-color: rgba(248, 113, 113, 0.2); color: #f87171; }
        .badge-RETURNED { background-color: rgba(251, 146, 60, 0.2); color: #fb923c; }
      `}</style>
    </div>
  );
}
