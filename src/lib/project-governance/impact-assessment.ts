import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { withUboqRlsContext } from '@/lib/uboq/project-ownership';

export type ProjectGovernanceOperation =
  | 'RESET_TRANSACTIONS'
  | 'DELETE_PROJECT'
  | 'ARCHIVE_PROJECT'
  | 'RECOVER_PROJECT';

export interface BlockingDependencyItem {
  readonly code: string;
  readonly severity: 'BLOCKING' | 'WARNING';
  readonly category: string;
  readonly message: string;
  readonly count: number;
  readonly recommendedWorkflow?: string;
}

export interface ProjectImpactAssessment {
  readonly projectId: string;
  readonly projectName: string;
  readonly projectStatus: string;
  readonly environment: string;
  readonly operationType: ProjectGovernanceOperation;
  readonly assessedAt: string;
  readonly counts: {
    readonly boqAndDocuments: {
      readonly awardedBoqItems: number;
      readonly consolidatedBoqItems: number;
      readonly procurementBenchmarkItems: number;
      readonly approvedSnapshots: number;
      readonly sourceDocuments: number;
      readonly legacyDocuments: number;
    };
    readonly procurementAndDeliveries: {
      readonly materialRequests: number;
      readonly pendingMaterialRequests: number;
      readonly canvassForms: number;
      readonly purchaseOrders: number;
      readonly pendingPurchaseOrders: number;
      readonly deliveries: number;
    };
    readonly inventoryIssuanceReturns: {
      readonly materialIssuances: number;
      readonly materialReturns: number;
      readonly consumptionLogs: number;
      readonly resourceLedgerEntries: number;
    };
    readonly subcontractingAndBillings: {
      readonly subcontractPackages: number;
      readonly jobOrders: number;
      readonly subcontractBillings: number;
    };
    readonly payrollAndBatches: {
      readonly payrollPeriods: number;
      readonly lockedPayrollPeriods: number;
      readonly payrollRows: number;
      readonly dailyTimeRecords: number;
      readonly paymentBatches: number;
      readonly inflightPaymentBatches: number;
    };
    readonly equipmentAndFleet: {
      readonly equipmentDeployments: number;
      readonly equipmentUtilizations: number;
      readonly fleetTrips: number;
    };
    readonly accomplishmentsAndScheduling: {
      readonly accomplishments: number;
      readonly projectSchedules: number;
      readonly baselineActivations: number;
    };
    readonly variationOrders: {
      readonly variationOrders: number;
      readonly pendingVariationOrders: number;
      readonly variationOrderDocuments: number;
    };
    readonly financeAndCollections: {
      readonly accountsPayableTotal: number;
      readonly unsettledAccountsPayable: number;
      readonly unsettledApBalance: number;
      readonly expenses: number;
      readonly approvedOrPaidExpenses: number;
      readonly pettyCashAccounts: number;
      readonly billings: number;
      readonly clientReceipts: number;
      readonly verifiedClientReceipts: number;
      readonly projectCostLedgerRows: number;
    };
    readonly attachmentsAndUsers: {
      readonly assignedUsers: number;
      readonly evidenceFiles: number;
      readonly accomplishmentFiles: number;
    };
  };
  readonly sharedMasterDataPreserved: {
    readonly suppliers: number;
    readonly subcontractors: number;
    readonly workers: number;
    readonly equipmentMasters: number;
    readonly activeUsers: number;
    readonly roles: number;
    readonly knowledgeRecords: number;
  };
  readonly documentHashes: string[];
  readonly blockingDependencies: BlockingDependencyItem[];
  readonly eligibleForExecution: boolean;
  readonly recommendedAlternative: 'ARCHIVE_PROJECT' | null;
  readonly manifestHash: string;
}

export function getEffectiveEnvironmentName(): string {
  return (
    process.env.UBOQ_VAULT_ENV_NAMESPACE ||
    process.env.VERCEL_ENV ||
    process.env.NODE_ENV ||
    'preview'
  )
    .trim()
    .toLowerCase();
}

export async function computeProjectImpactAssessment(params: {
  projectId: string;
  operationType: ProjectGovernanceOperation;
  actorUserId: string;
  actorSessionVersion: number;
  targetRecoverySnapshotId?: string | null;
}): Promise<ProjectImpactAssessment> {
  const { projectId, operationType, actorUserId, actorSessionVersion, targetRecoverySnapshotId } = params;
  const environment = getEffectiveEnvironmentName();

  return withUboqRlsContext(
    { userId: actorUserId, sessionVersion: actorSessionVersion, projectId },
    async () => {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, status: true, uboqGovernanceEnabled: true, updatedAt: true },
      });

      let targetSnapshot: {
        id: string;
        projectId: string;
        projectNameSnapshot: string;
        operationType: string;
        verifiedAt: Date;
        plaintextSha256: string;
        verifiedReadBackSha256: string;
      } | null = null;

      if (targetRecoverySnapshotId) {
        targetSnapshot = await prisma.projectRecoverySnapshot.findUnique({
          where: { id: targetRecoverySnapshotId },
          select: {
            id: true,
            projectId: true,
            projectNameSnapshot: true,
            operationType: true,
            verifiedAt: true,
            plaintextSha256: true,
            verifiedReadBackSha256: true,
          },
        });
      }

      if (!project && !(operationType === 'RECOVER_PROJECT' && targetSnapshot?.operationType === 'DELETE_PROJECT')) {
        throw new Error('PROJECT_NOT_FOUND_OR_UNAUTHORIZED');
      }

      const projectName = project?.name ?? targetSnapshot?.projectNameSnapshot ?? projectId;
      const projectStatus = project?.status ?? 'DELETED';

      // Collect project-scoped counts & shared master counts in parallel
      const [
        awardedBoqItems,
        consolidatedBoqItems,
        procurementBenchmarkItems,
        approvedSnapshots,
        sourceDocs,
        legacyDocuments,
        materialRequests,
        pendingMaterialRequests,
        canvassForms,
        purchaseOrders,
        pendingPurchaseOrders,
        deliveries,
        materialIssuances,
        materialReturns,
        consumptionLogs,
        resourceLedgerEntries,
        subcontractPackages,
        jobOrders,
        subcontractBillings,
        payrollPeriods,
        lockedPayrollPeriods,
        payrollRows,
        dailyTimeRecords,
        paymentBatches,
        inflightPaymentBatches,
        equipmentDeployments,
        equipmentUtilizations,
        fleetTrips,
        accomplishments,
        projectSchedules,
        baselineActivations,
        variationOrders,
        pendingVariationOrders,
        variationOrderDocuments,
        apRows,
        expenses,
        approvedOrPaidExpenses,
        pettyCashAccounts,
        billings,
        clientReceipts,
        verifiedClientReceipts,
        projectCostLedgerRows,
        assignedUsers,
        evidenceFiles,
        accomplishmentFiles,
        suppliers,
        subcontractors,
        workers,
        equipmentMasters,
        activeUsers,
        roles,
        knowledgeRecords,
      ] = await Promise.all([
        prisma.awardedBOQItem.count({ where: { projectId } }),
        prisma.consolidatedBOQItem.count({ where: { projectId } }),
        prisma.procurementBenchmarkItem.count({ where: { projectId } }),
        prisma.uboqOperationalSnapshot.count({ where: { projectId, status: { in: ['APPROVED', 'SUPERSEDED'] } } }),
        prisma.uboqSourceDocument.findMany({ where: { projectId }, select: { id: true, sha256Hash: true }, orderBy: { id: 'asc' } }),
        prisma.document.count({ where: { projectId } }),
        prisma.materialRequest.count({ where: { projectId } }),
        prisma.materialRequest.count({ where: { projectId, status: { in: ['PENDING', 'PENDING_APPROVAL', 'FOR_REVIEW', 'SUBMITTED'] } } }),
        prisma.canvassForm.count({ where: { projectId } }),
        prisma.purchaseOrder.count({ where: { mr: { projectId } } }),
        prisma.purchaseOrder.count({ where: { mr: { projectId }, status: { in: ['PENDING', 'PENDING_APPROVAL', 'FOR_REVIEW', 'SUBMITTED'] } } }),
        prisma.delivery.count({ where: { po: { mr: { projectId } } } }),
        prisma.materialIssuance.count({ where: { projectId } }),
        prisma.materialReturn.count({ where: { projectId } }),
        prisma.consumptionLog.count({ where: { projectId } }),
        prisma.uboqResourceLedgerEntry.count({ where: { projectId } }),
        prisma.subcontractPackage.count({ where: { projectId } }),
        prisma.jobOrder.count({ where: { projectId } }),
        prisma.subcontractBilling.count({ where: { projectId } }),
        prisma.payrollPeriod.count({ where: { projectId } }),
        prisma.payrollPeriod.count({ where: { projectId, OR: [{ status: { not: 'DRAFT' } }, { isLocked: true }] } }),
        prisma.payroll.count({ where: { projectId } }),
        prisma.dailyTimeRecord.count({ where: { projectId } }),
        prisma.paymentBatch.count({ where: { payrollPeriod: { projectId } } }),
        prisma.paymentBatch.count({ where: { payrollPeriod: { projectId }, status: { in: ['PROCESSING', 'PENDING_APPROVAL'] } } }),
        prisma.equipmentDeployment.count({ where: { projectId } }),
        prisma.equipmentUtilization.count({ where: { projectId } }),
        prisma.fleetTrip.count({ where: { projectId } }),
        prisma.accomplishment.count({ where: { projectId } }),
        prisma.projectSchedule.count({ where: { projectId } }),
        prisma.baselineActivation.count({ where: { projectId } }),
        prisma.variationOrder.count({ where: { projectId } }),
        prisma.variationOrder.count({ where: { projectId, currentStatus: { in: ['PENDING', 'PENDING_APPROVAL', 'FOR_REVIEW', 'SUBMITTED'] } } }),
        prisma.variationOrderDocument.count({ where: { variationOrder: { projectId } } }),
        prisma.accountsPayable.findMany({
          where: { po: { mr: { projectId } } },
          select: { status: true, amount: true, paidAmount: true },
        }),
        prisma.expense.count({ where: { projectId } }),
        prisma.expense.count({ where: { projectId, status: { in: ['APPROVED', 'PAID'] } } }),
        prisma.pettyCashAccount.count({ where: { projectId } }),
        prisma.billing.count({ where: { projectId } }),
        prisma.uboqClientReceipt.count({ where: { projectId } }),
        prisma.uboqClientReceipt.count({ where: { projectId, status: 'VERIFIED' } }),
        prisma.projectCostLedger.count({ where: { projectId } }),
        prisma.projectUserAssignment.count({ where: { projectId, assignmentStatus: { in: ['active', 'ACTIVE'] } } }),
        prisma.evidenceFile.count({ where: { projectId } }),
        prisma.projectAccomplishmentFile.count({ where: { projectId } }),
        prisma.supplier.count(),
        prisma.subcontractor.count(),
        prisma.worker.count(),
        prisma.equipment.count(),
        prisma.user.count({ where: { status: 'ACTIVE' } }),
        prisma.role.count({ where: { isActive: true } }),
        prisma.knowledgeRecord.count(),
      ]);

      const unsettledApList = apRows.filter((ap) => {
        const st = String(ap.status || '').toUpperCase();
        const rem = Number(ap.amount || 0) - Number(ap.paidAmount || 0);
        // G-03: Block uncleared PDCs ('ACCRUED') unconditionally and partially paid / pending payables with remaining balance
        if (st === 'ACCRUED') return true;
        return ['UNPAID', 'PENDING', 'PARTIAL', 'PARTIALLY_PAID'].includes(st) && rem > 0.01;
      });
      const unsettledApBalance = Number(
        unsettledApList
          .reduce((acc, ap) => {
            const st = String(ap.status || '').toUpperCase();
            const rem = Math.max(0, Number(ap.amount || 0) - Number(ap.paidAmount || 0));
            return acc + (st === 'ACCRUED' && rem <= 0.01 ? Number(ap.amount || 0) : rem);
          }, 0)
          .toFixed(2)
      );

      const counts: ProjectImpactAssessment['counts'] = {
        boqAndDocuments: {
          awardedBoqItems,
          consolidatedBoqItems,
          procurementBenchmarkItems,
          approvedSnapshots,
          sourceDocuments: sourceDocs.length,
          legacyDocuments,
        },
        procurementAndDeliveries: {
          materialRequests,
          pendingMaterialRequests,
          canvassForms,
          purchaseOrders,
          pendingPurchaseOrders,
          deliveries,
        },
        inventoryIssuanceReturns: {
          materialIssuances,
          materialReturns,
          consumptionLogs,
          resourceLedgerEntries,
        },
        subcontractingAndBillings: {
          subcontractPackages,
          jobOrders,
          subcontractBillings,
        },
        payrollAndBatches: {
          payrollPeriods,
          lockedPayrollPeriods,
          payrollRows,
          dailyTimeRecords,
          paymentBatches,
          inflightPaymentBatches,
        },
        equipmentAndFleet: {
          equipmentDeployments,
          equipmentUtilizations,
          fleetTrips,
        },
        accomplishmentsAndScheduling: {
          accomplishments,
          projectSchedules,
          baselineActivations,
        },
        variationOrders: {
          variationOrders,
          pendingVariationOrders,
          variationOrderDocuments,
        },
        financeAndCollections: {
          accountsPayableTotal: apRows.length,
          unsettledAccountsPayable: unsettledApList.length,
          unsettledApBalance,
          expenses,
          approvedOrPaidExpenses,
          pettyCashAccounts,
          billings,
          clientReceipts,
          verifiedClientReceipts,
          projectCostLedgerRows,
        },
        attachmentsAndUsers: {
          assignedUsers,
          evidenceFiles,
          accomplishmentFiles,
        },
      };

      const sharedMasterDataPreserved = {
        suppliers,
        subcontractors,
        workers,
        equipmentMasters,
        activeUsers,
        roles,
        knowledgeRecords,
      };

      const blockingDependencies: BlockingDependencyItem[] = [];
      let recommendedAlternative: 'ARCHIVE_PROJECT' | null = null;

      if (operationType === 'RESET_TRANSACTIONS') {
        if (projectStatus.toUpperCase() === 'ARCHIVED') {
          blockingDependencies.push({
            code: 'PROJECT_IS_ARCHIVED',
            severity: 'BLOCKING',
            category: 'Lifecycle',
            message: 'Project is currently ARCHIVED. Recover/unarchive the project before resetting transactions.',
            count: 1,
            recommendedWorkflow: 'RECOVER_PROJECT',
          });
        }
        if (verifiedClientReceipts > 0) {
          blockingDependencies.push({
            code: 'VERIFIED_CLIENT_RECEIPTS_PROTECTED',
            severity: 'BLOCKING',
            category: 'Finance / Collections',
            message: `${verifiedClientReceipts} sealed VERIFIED client receipt(s) exist and are protected historical financial evidence.`,
            count: verifiedClientReceipts,
            recommendedWorkflow: 'ARCHIVE_PROJECT',
          });
          recommendedAlternative = 'ARCHIVE_PROJECT';
        }
        if (unsettledApList.length > 0) {
          blockingDependencies.push({
            code: 'UNSETTLED_ACCOUNTS_PAYABLE',
            severity: 'BLOCKING',
            category: 'Accounts Payable',
            message: `${unsettledApList.length} unsettled Accounts Payable record(s) totaling PHP ${unsettledApBalance.toLocaleString('en-PH', { minimumFractionDigits: 2 })} must be settled or resolved before reset.`,
            count: unsettledApList.length,
          });
        }
        if (inflightPaymentBatches > 0) {
          blockingDependencies.push({
            code: 'INFLIGHT_PAYMENT_BATCH',
            severity: 'BLOCKING',
            category: 'Payroll / Payments',
            message: `${inflightPaymentBatches} in-flight Payment Batch(es) cannot be reset while processing or awaiting approval.`,
            count: inflightPaymentBatches,
          });
        }
        if (pendingMaterialRequests > 0 || pendingPurchaseOrders > 0 || pendingVariationOrders > 0) {
          const totalPending = pendingMaterialRequests + pendingPurchaseOrders + pendingVariationOrders;
          blockingDependencies.push({
            code: 'PENDING_APPROVALS_EXIST',
            severity: 'BLOCKING',
            category: 'Workflow Approvals',
            message: `${totalPending} pending approval record(s) (MR=${pendingMaterialRequests}, PO=${pendingPurchaseOrders}, VO=${pendingVariationOrders}) must be completed or cancelled before reset.`,
            count: totalPending,
          });
        }
      } else if (operationType === 'DELETE_PROJECT') {
        const protectedChecks: Array<[boolean, string, string, string, number]> = [
          [Boolean(project?.uboqGovernanceEnabled) || approvedSnapshots > 0, 'PROTECTED_UBOQ_SNAPSHOT', 'Universal BOQ', 'Project holds approved or governed Universal BOQ baseline snapshot(s) and cannot be permanently deleted.', Math.max(approvedSnapshots, project?.uboqGovernanceEnabled ? 1 : 0)],
          [sourceDocs.length > 0, 'PROTECTED_VAULT_DOCUMENTS', 'Private Document Vault', `${sourceDocs.length} immutable vaulted source document(s) exist on this project.`, sourceDocs.length],
          [baselineActivations > 0, 'PROTECTED_SCHEDULE_BASELINE', 'Scheduling', `${baselineActivations} official BaselineActivation record(s) exist on this project.`, baselineActivations],
          [clientReceipts > 0 || billings > 0, 'PROTECTED_BILLING_COLLECTIONS', 'Billing & Collections', `Project holds billing (${billings}) or client receipt (${clientReceipts}) financial records.`, billings + clientReceipts],
          [apRows.length > 0 || approvedOrPaidExpenses > 0 || subcontractBillings > 0, 'PROTECTED_FINANCIAL_OBLIGATIONS', 'Finance / AP', `Project holds financial obligations (AP=${apRows.length}, Expenses=${approvedOrPaidExpenses}, Subcontract Billings=${subcontractBillings}).`, apRows.length + approvedOrPaidExpenses + subcontractBillings],
          [lockedPayrollPeriods > 0 || paymentBatches > 0, 'PROTECTED_PAYROLL_RECORDS', 'Payroll', `Project holds locked/approved payroll periods (${lockedPayrollPeriods}) or payment batches (${paymentBatches}).`, lockedPayrollPeriods + paymentBatches],
        ];
        for (const [cond, code, category, message, count] of protectedChecks) {
          if (cond) {
            blockingDependencies.push({
              code,
              severity: 'BLOCKING',
              category,
              message,
              count,
              recommendedWorkflow: 'ARCHIVE_PROJECT',
            });
            recommendedAlternative = 'ARCHIVE_PROJECT';
          }
        }
      } else if (operationType === 'ARCHIVE_PROJECT') {
        if (projectStatus.toUpperCase() === 'ARCHIVED') {
          blockingDependencies.push({
            code: 'PROJECT_ALREADY_ARCHIVED',
            severity: 'BLOCKING',
            category: 'Lifecycle',
            message: 'Project is already ARCHIVED.',
            count: 1,
          });
        }
        if (inflightPaymentBatches > 0) {
          blockingDependencies.push({
            code: 'INFLIGHT_PAYMENT_BATCH',
            severity: 'BLOCKING',
            category: 'Payroll / Payments',
            message: `${inflightPaymentBatches} in-flight Payment Batch(es) must complete before archiving.`,
            count: inflightPaymentBatches,
          });
        }
      } else if (operationType === 'RECOVER_PROJECT') {
        if (!targetSnapshot || targetSnapshot.projectId !== projectId || targetSnapshot.plaintextSha256 !== targetSnapshot.verifiedReadBackSha256) {
          blockingDependencies.push({
            code: 'VALID_RECOVERY_SNAPSHOT_REQUIRED',
            severity: 'BLOCKING',
            category: 'Recovery Custody',
            message: 'A verified encrypted ProjectRecoverySnapshot belonging to this exact project is required for recovery.',
            count: 1,
          });
        } else if (targetSnapshot.operationType === 'ARCHIVE_PROJECT' && projectStatus.toUpperCase() !== 'ARCHIVED') {
          blockingDependencies.push({
            code: 'PROJECT_NOT_ARCHIVED',
            severity: 'BLOCKING',
            category: 'Recovery State',
            message: 'Project is not currently ARCHIVED; archive recovery cannot overwrite an active project.',
            count: 1,
          });
        } else if (targetSnapshot.operationType === 'DELETE_PROJECT' && project) {
          blockingDependencies.push({
            code: 'PROJECT_ALREADY_EXISTS',
            severity: 'BLOCKING',
            category: 'Recovery State',
            message: 'Project already exists; refusing to overwrite existing project records.',
            count: 1,
          });
        } else if (targetSnapshot.operationType === 'RESET_TRANSACTIONS') {
          const subsequentTx =
            materialRequests +
            expenses +
            projectCostLedgerRows +
            projectSchedules +
            accomplishments +
            billings +
            payrollPeriods +
            subcontractPackages +
            variationOrders;
          if (subsequentTx > 0) {
            blockingDependencies.push({
              code: 'SUBSEQUENT_TRANSACTIONS_EXIST',
              severity: 'BLOCKING',
              category: 'Recovery Isolation',
              message: `${subsequentTx} subsequent transactional record(s) exist on this project; recovery refuses to overwrite newer transactions.`,
              count: subsequentTx,
            });
          }
        }
      }

      const documentHashes = sourceDocs.map((d) => `${d.id}:${d.sha256Hash}`);
      const canonicalPayload = JSON.stringify({
        projectId,
        environment,
        operationType,
        projectStatus,
        targetRecoverySnapshotId: targetRecoverySnapshotId ?? null,
        counts,
        documentHashes,
      });
      const manifestHash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');

      return {
        projectId,
        projectName,
        projectStatus,
        environment,
        operationType,
        assessedAt: new Date().toISOString(),
        counts,
        sharedMasterDataPreserved,
        documentHashes,
        blockingDependencies,
        eligibleForExecution: blockingDependencies.filter((b) => b.severity === 'BLOCKING').length === 0,
        recommendedAlternative,
        manifestHash,
      };
    }
  );
}
