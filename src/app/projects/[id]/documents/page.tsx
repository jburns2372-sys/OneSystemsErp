import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { verifyOperationalSession } from '@/lib/dal/auth';
import { assertUboqStageAuthorization, isRolePermittedForUboqStage } from '@/lib/uboq/security/stage-rbac';
import { withUboqRlsContext, applyProjectRlsSessionVars } from '@/lib/uboq/project-ownership';
import ProjectDocumentIntakeClient from './ProjectDocumentIntakeClient';
import ContractReconciliationBanner from '../ContractReconciliationBanner';
import {
  type ExtractedContractDocument,
} from '@/lib/uboq/contract-document-extractor';
import {
  buildProjectContractExtractionSummary,
  loadProjectDocumentProcessingOverlays,
  mergeDocumentMetadataWithOverlay,
} from '@/lib/uboq/document-processing-overlay';
import { requireProjectDocumentPermission } from '@/lib/uboq/security/document-permissions';
import { evaluateDocumentAccessPolicy } from '@/lib/uboq/security/document-access-policy';

export const dynamic = 'force-dynamic';

export default async function ProjectDocumentsPage({
  params,
}: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const actor = await verifyOperationalSession();
  if (!actor) redirect('/login');

  let data: {
    project: {
      id: string;
      name: string;
      projectCategory: string | null;
      client: string | null;
      contractor: string | null;
      contractAmount: number;
      startDate: Date | null;
      originalCompletionDate: Date | null;
      revisedCompletionDate: Date | null;
      originalContractDuration: number | null;
      manager: { name: string | null; role: string } | null;
    } | null;
    files: Array<{
      id: string; fileName: string; documentRole: string; byteSize: number;
      createdAt: Date; sha256Hash: string; metadataJson: unknown;
      snapshots: Array<{ status: string }>;
    }>;
    reprocessOverlays: Record<string, Record<string, unknown>>;
  };

  try {
    data = await withUboqRlsContext(
      { projectId, userId: actor.userId, sessionVersion: actor.sessionVersion },
      async () => {
        await assertUboqStageAuthorization(prisma, {
          userId: actor.userId, projectId, capability: 'UBOQ_VIEW',
        });
        await requireProjectDocumentPermission(actor.role, 'canView');
        return prisma.$transaction(async (tx) => {
          await applyProjectRlsSessionVars(tx, {
            projectId, userId: actor.userId, sessionVersion: actor.sessionVersion,
          });
          const [project, files] = await Promise.all([
            tx.project.findUnique({
              where: { id: projectId },
              select: {
                id: true,
                name: true,
                projectCategory: true,
                client: true,
                contractor: true,
                contractAmount: true,
                startDate: true,
                originalCompletionDate: true,
                revisedCompletionDate: true,
                originalContractDuration: true,
                manager: { select: { name: true, role: true } },
              },
            }),
            tx.uboqSourceDocument.findMany({
              where: { projectId },
              select: {
                id: true, fileName: true, documentRole: true,
                byteSize: true, createdAt: true, sha256Hash: true, metadataJson: true,
                snapshots: { select: { status: true }, take: 1, orderBy: { versionNumber: 'desc' } },
              },
              orderBy: { createdAt: 'desc' },
            }),
          ]);
          const docIds = files.map((f) => f.id);
          const reprocessOverlays = await loadProjectDocumentProcessingOverlays(tx, projectId, docIds);
          return { project, files, reprocessOverlays };
        });
      }
    );
  } catch {
    return (
      <main style={{padding:32,maxWidth:720,margin:'0 auto',color:'#f8fafc'}}>
        <h1 style={{color:'#fca5a5'}}>Project documents unavailable</h1>
        <p style={{color:'#cbd5e1'}}>Project access was denied or the private document register could not be loaded.</p>
        <Link href="/projects" style={{color:'#38bdf8',fontWeight:600}}>&larr; Back to Projects</Link>
      </main>
    );
  }

  if (!data.project) return <main style={{padding:32,color:'#fca5a5'}}>Project not found.</main>;

  const roleVariants = Array.from(
    new Set([
      actor.role.trim().toUpperCase(),
      actor.role.trim().toUpperCase().replace(/_/g, ' '),
      actor.role.trim().toUpperCase().replace(/\s+/g, '_'),
    ])
  );
  const [uploadGrant, downloadGrant] = await Promise.all([
    prisma.rolePermission.findFirst({
      where: { moduleName: 'DOCUMENTS', canUploadAttachment: true, role: { roleCode: { in: roleVariants }, isActive: true } },
      select: { id: true },
    }),
    prisma.rolePermission.findFirst({
      where: { moduleName: 'DOCUMENTS', canDownloadAttachment: true, role: { roleCode: { in: roleVariants }, isActive: true } },
      select: { id: true },
    }),
  ]);

  const { reconciliation: contractReconciliation, needsConfirmationDocs } =
    buildProjectContractExtractionSummary(data.files, data.reprocessOverlays);

  return (
    <main style={{padding:'20px clamp(14px, 3vw, 28px)',maxWidth:1360,margin:'0 auto',color:'#f8fafc'}}>
      <nav
        aria-label="Project documents workflow navigation"
        style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:16}}
      >
        <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',fontSize:'0.84rem',color:'#94a3b8'}}>
          <Link href="/projects" style={{color:'#cbd5e1'}}>Projects</Link>
          <span aria-hidden="true">/</span>
          <Link href={`/projects/${projectId}`} style={{color:'#38bdf8',fontWeight:600}}>{data.project.name}</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page" style={{color:'#f8fafc',fontWeight:700}}>Upload Documents &amp; BOQ</span>
          <span aria-hidden="true">&rarr;</span>
          <Link href={`/projects/${projectId}/uboq`} style={{color:'#cbd5e1'}}>Review BOQ</Link>
          <span aria-hidden="true">&rarr;</span>
          <Link href={`/projects/${projectId}/scheduling`} style={{color:'#cbd5e1'}}>Scheduling</Link>
        </div>

        <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
          <Link
            href={`/projects/${projectId}`}
            style={{padding:'7px 12px',borderRadius:8,background:'rgba(15,23,42,0.7)',border:'1px solid rgba(148,163,184,0.3)',color:'#e2e8f0',fontSize:'0.82rem',fontWeight:600,textDecoration:'none'}}
          >
            &larr; Back to Project
          </Link>
          <Link
            href={`/projects/${projectId}/uboq`}
            style={{padding:'7px 13px',borderRadius:8,background:'rgba(56,189,248,0.14)',border:'1px solid rgba(56,189,248,0.45)',color:'#38bdf8',fontSize:'0.82rem',fontWeight:700,textDecoration:'none'}}
          >
            Review BOQ &rarr;
          </Link>
          <Link
            href={`/projects/${projectId}/scheduling`}
            style={{padding:'7px 12px',borderRadius:8,background:'rgba(15,23,42,0.7)',border:'1px solid rgba(148,163,184,0.3)',color:'#cbd5e1',fontSize:'0.82rem',fontWeight:600,textDecoration:'none'}}
          >
            Scheduling &rarr;
          </Link>
        </div>
      </nav>

      <div style={{marginBottom:20}}>
        <div style={{fontSize:'0.75rem',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.06em',color:'#38bdf8'}}>
          Step 2 of 4
        </div>
        <h1 style={{margin:'4px 0 6px',fontSize:'clamp(1.3rem, 2.5vw, 1.7rem)'}}>Upload Project Documents &amp; Awarded BOQ</h1>
        <p style={{color:'#94a3b8',margin:0,fontSize:'0.9rem'}}>
          <strong style={{color:'#e2e8f0'}}>{data.project.name}</strong> &middot; Sector: {data.project.projectCategory || 'Not confirmed'}
          {data.project.manager?.name ? ` · PM: ${data.project.manager.name}` : ''}
          {data.project.startDate ? ` · Start: ${data.project.startDate.toISOString().slice(0, 10)}` : ''}
          {data.project.originalContractDuration ? ` (${data.project.originalContractDuration}d)` : ''}
        </p>
      </div>
      {!['GOVERNMENT','CORPORATE','PRIVATE'].includes(data.project.projectCategory || '') && (
        <p style={{border:'1px solid #fbbf24',borderRadius:8,padding:12,color:'#fde68a'}}>
          This legacy project has no verified sector classification. Supporting evidence may be stored,
          but BOQ staging requires an approved sector and tax profile.
        </p>
      )}
      <ContractReconciliationBanner
        projectClient={data.project.client}
        projectContractor={data.project.contractor}
        recordedAmount={data.project.contractAmount}
        start={data.project.startDate?.toISOString().slice(0, 10) ?? undefined}
        finish={(data.project.revisedCompletionDate || data.project.originalCompletionDate)?.toISOString().slice(0, 10) ?? undefined}
        duration={data.project.originalContractDuration}
        reconciliation={contractReconciliation}
        needsConfirmationDocs={needsConfirmationDocs}
      />
      <ProjectDocumentIntakeClient
        projectId={projectId}
        sector={data.project.projectCategory || ''}
        canStageBoq={isRolePermittedForUboqStage(actor.role, 'UBOQ_INTAKE_STAGE')}
        canUploadEvidence={Boolean(uploadGrant) && isRolePermittedForUboqStage(actor.role, 'UBOQ_INTAKE_STAGE')}
        canDownloadFiles={Boolean(downloadGrant)}
        files={data.files
          .filter(f => evaluateDocumentAccessPolicy(actor.role, f, 'VIEW').allowed)
          .map(f => {
          const meta = mergeDocumentMetadataWithOverlay(f.metadataJson, data.reprocessOverlays[f.id]);
          const snapStatus = f.snapshots[0]?.status ?? null;
          const explicitStatus = typeof meta.processingStatus === 'string' ? meta.processingStatus : null;
          const hasContractExt = Boolean(meta.contractExtraction && typeof meta.contractExtraction === 'object');
          const hasBoqVer = Boolean(meta.awardedBoqVerification && typeof meta.awardedBoqVerification === 'object');
          const extractionVerified = meta.extractionVerified === true;
          const extractionErrorCode = typeof meta.extractionErrorCode === 'string' ? meta.extractionErrorCode : null;
          const diagnosticRef = typeof meta.lastDiagnosticRef === 'string' ? meta.lastDiagnosticRef : null;
          const derivedStatus =
            explicitStatus ??
            (snapStatus === 'APPROVED'
              ? 'APPROVED'
              : f.documentRole === 'CONTRACT_BOQ' && hasBoqVer
                ? 'EXTRACTED'
                : extractionErrorCode || (f.documentRole === 'CONTRACT' && !hasContractExt && meta.extractionVerified === false)
                  ? 'PROCESSING_FAILED'
                  : hasContractExt
                    ? 'VERIFICATION_REQUIRED'
                    : extractionVerified
                      ? 'EXTRACTED'
                      : 'STORED');
          const ce = hasContractExt ? (meta.contractExtraction as ExtractedContractDocument) : null;
          const extractedParts: string[] = [];
          if (ce?.fields?.noticeOfAwardRef?.value) extractedParts.push(`NOA ${ce.fields.noticeOfAwardRef.value}`);
          if (ce?.fields?.projectReference?.value) extractedParts.push(`Ref ${ce.fields.projectReference.value}`);
          if (typeof ce?.fields?.awardedAmount?.value === 'number') {
            extractedParts.push(`Award PHP ${ce.fields.awardedAmount.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
          }
          if (typeof ce?.fields?.approvedBudgetAmount?.value === 'number') {
            extractedParts.push(`ABC PHP ${ce.fields.approvedBudgetAmount.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
          }
          if (ce?.fields?.commencementDate?.value) extractedParts.push(`Start ${ce.fields.commencementDate.value}`);
          if (typeof ce?.fields?.contractDurationDays?.value === 'number') extractedParts.push(`${ce.fields.contractDurationDays.value} days`);
          const trace =
            meta.traceability && typeof meta.traceability === 'object'
              ? (meta.traceability as Record<string, unknown>)
              : null;
          if (typeof trace?.documentRef === 'string') extractedParts.push(`Ref ${trace.documentRef}`);
          if (typeof trace?.moduleName === 'string') extractedParts.push(`Module ${trace.moduleName}`);
          if (typeof trace?.transactionRef === 'string') extractedParts.push(`Tx ${trace.transactionRef}`);
          if (typeof trace?.revisionLabel === 'string') extractedParts.push(trace.revisionLabel);
          return {
            id: f.id,
            fileName: f.fileName,
            documentRole: f.documentRole,
            byteSize: f.byteSize,
            createdAt: f.createdAt.toISOString(),
            sha256: f.sha256Hash,
            latestSnapshotStatus: snapStatus,
            processingStatus: derivedStatus,
            extractionErrorCode,
            diagnosticRef,
            extractedSummary: extractedParts.length > 0 ? extractedParts.join(' · ') : null,
            canDownload: Boolean(downloadGrant) && evaluateDocumentAccessPolicy(actor.role, f, 'DOWNLOAD').allowed,
          };
        })}
      />
    </main>
  );
}
