/**
 * OneSystemsERP — Section 62.18.5 V1.0 Centralized 20-Point PO Pre-Submission Safeguard
 * Validates governed Purchase Orders before transitioning DRAFT -> FOR_REVIEW.
 * Preserves legitimate direct-purchase (non-canvass) paths while blocking incomplete
 * commercial terms, missing approval evidence, unresolved commercial review flags,
 * duplicate POs, and concurrent/duplicate submissions.
 */
import { parseDeliveryPeriod, parsePaymentTerms } from './commercialTerms';
import { hasPermission } from './permissions';
import { assertBackendProjectAccess } from './uboq/backendResourceGuard';

export interface PoValidationFailure {
  rule: string;
  code: string;
  message: string;
  actionRequired: string;
}

export interface PoSubmissionValidationResult {
  valid: boolean;
  httpStatus: number;
  code: string;
  error?: string;
  failures: PoValidationFailure[];
  resolvedCommercialTerms?: {
    deliveryCommitment: string;
    paymentTerms: string;
    paymentTermsDays: number | null;
    paymentTrigger: string | null;
    source: string;
  };
  approvalEvidenceClass?:
    | 'VERIFIED_AUDIT_CHAIN'
    | 'VERIFIED_LEGACY_WORKFLOW'
    | 'PRESENT_DAY_RATIFIED'
    | 'DIRECT_PURCHASE_EXEMPTION'
    | 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE';
}

function safeJsonParse(raw: string | null | undefined): any {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function validatePurchaseOrderForSubmission(
  prisma: any,
  params: {
    poId: string;
    userId: string;
    userRole?: string;
    simulatedRole?: string;
  }
): Promise<PoSubmissionValidationResult> {
  const { poId, userId, userRole, simulatedRole } = params;
  const failures: PoValidationFailure[] = [];

  // 01. Active authorized user
  if (!userId) {
    return {
      valid: false,
      httpStatus: 401,
      code: 'UNAUTHENTICATED',
      error: 'Authentication required before submitting a Purchase Order.',
      failures: [{ rule: '01', code: 'UNAUTHENTICATED', message: 'Not authenticated.', actionRequired: 'Sign in and retry.' }],
    };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true, lockedUntil: true },
  });
  if (!currentUser || currentUser.status !== 'ACTIVE' || (currentUser.lockedUntil && currentUser.lockedUntil > new Date())) {
    return {
      valid: false,
      httpStatus: 403,
      code: 'USER_INACTIVE',
      error: 'Active user account required to submit a Purchase Order.',
      failures: [{ rule: '01', code: 'USER_INACTIVE', message: 'User account is missing, inactive, or locked.', actionRequired: 'Contact System Administrator.' }],
    };
  }

  // 02. PURCHASE_ORDER.canSubmit permission
  const canSubmit = await hasPermission(userId, 'PURCHASE_ORDER', 'canSubmit', simulatedRole);
  if (!canSubmit) {
    return {
      valid: false,
      httpStatus: 403,
      code: 'PO_SUBMIT_PERMISSION_DENIED',
      error: 'Access denied: PURCHASE_ORDER submit permission is required.',
      failures: [{ rule: '02', code: 'PO_SUBMIT_PERMISSION_DENIED', message: 'Role lacks PURCHASE_ORDER.canSubmit.', actionRequired: 'Have an authorized Purchasing Officer submit this PO.' }],
    };
  }

  const po = await prisma.purchaseOrder.findUnique({
    where: { id: poId },
    include: {
      supplier: true,
      mr: {
        include: {
          project: true,
          items: { include: { canonicalResource: true, uboqResourceRequirement: true } },
        },
      },
      canvassForm: {
        include: {
          quotations: { include: { supplier: true, items: true } },
          items: true,
        },
      },
      items: {
        include: {
          mrItem: true,
          canvassItem: true,
          canonicalResource: true,
          uboqResourceRequirement: true,
        },
      },
    },
  });

  if (!po) {
    return {
      valid: false,
      httpStatus: 404,
      code: 'PO_NOT_FOUND',
      error: 'Purchase Order not found.',
      failures: [{ rule: '04', code: 'PO_NOT_FOUND', message: 'Purchase Order does not exist.', actionRequired: 'Refresh the Purchase Orders list.' }],
    };
  }

  // 04. Project ownership & linkage
  const projectId = po.mr?.projectId ?? po.canvassForm?.projectId;
  if (!projectId) {
    failures.push({
      rule: '04',
      code: 'PO_MISSING_PROJECT',
      message: 'Purchase Order is missing a valid owning project linkage.',
      actionRequired: 'Verify MRF and Canvass project assignment.',
    });
  } else {
    try {
      await assertBackendProjectAccess(prisma, userId, userRole || currentUser.role, projectId);
    } catch {
      return {
        valid: false,
        httpStatus: 403,
        code: 'PROJECT_ACCESS_DENIED',
        error: 'Access denied: you do not have active assignment to this project.',
        failures: [{ rule: '01/04', code: 'PROJECT_ACCESS_DENIED', message: 'User is not actively assigned to owning project.', actionRequired: 'Verify project assignment.' }],
      };
    }
  }

  if (po.mr?.projectId && po.canvassForm?.projectId && po.mr.projectId !== po.canvassForm.projectId) {
    failures.push({
      rule: '04',
      code: 'CROSS_PROJECT_LINKAGE_MISMATCH',
      message: 'Purchase Order MRF and Canvass belong to different projects.',
      actionRequired: 'Cancel this PO and regenerate from a project-consistent canvass.',
    });
  }

  // 03 & 18. Valid existing DRAFT status (blocks duplicate submission)
  if (po.status !== 'DRAFT') {
    return {
      valid: false,
      httpStatus: 409,
      code: 'PO_ALREADY_SUBMITTED',
      error: `Only DRAFT Purchase Orders can be submitted for approval (current status: ${po.status}).`,
      failures: [{ rule: '03/18', code: 'PO_ALREADY_SUBMITTED', message: `PO ${po.poNumber} is already in ${po.status} status.`, actionRequired: 'Refresh the page; do not resubmit.' }],
    };
  }

  const isGoverned =
    Boolean(po.mr?.project?.uboqGovernanceEnabled) ||
    po.items.some((i: any) => Boolean(i.canonicalResourceId));

  // 05. Valid approved source MRF
  if (po.mr && isGoverned && po.mr.status !== 'APPROVED' && po.mr.status !== 'FULLY_PROCURED') {
    failures.push({
      rule: '05',
      code: 'SOURCE_MRF_NOT_APPROVED',
      message: `Source Material Request ${po.mr.mrNumber} is in ${po.mr.status} status instead of APPROVED.`,
      actionRequired: 'Obtain independent MRF approval before submitting this PO.',
    });
  }

  // Gather additive AuditLog supplements, PO commercial updates, and canvass approval events
  const auditTxIds = [po.id, po.canvassFormId].filter(Boolean);
  const relatedLogs = auditTxIds.length
    ? await prisma.auditLog.findMany({
        where: { transactionId: { in: auditTxIds } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      })
    : [];

  const poCommercialLog = relatedLogs.find(
    (l: any) => l.transactionId === po.id && l.actionType === 'PO_COMMERCIAL_TERMS_UPDATED'
  );
  const poCommercialPayload = safeJsonParse(poCommercialLog?.newValue);

  let approvalEvidenceClass: PoSubmissionValidationResult['approvalEvidenceClass'] = 'DIRECT_PURCHASE_EXEMPTION';
  let resolvedDeliveryRaw: string | null = poCommercialPayload?.deliveryCommitment || null;
  let resolvedPaymentRaw: string | null = poCommercialPayload?.paymentTerms || null;
  let resolvedSource = poCommercialPayload ? `PO_COMMERCIAL_TERMS_UPDATED (${poCommercialPayload.evidenceRef || 'Confirmed'})` : '';

  if (po.canvassFormId && po.canvassForm) {
    const cf = po.canvassForm;
    // 06. Valid originating canvass status
    if (!['APPROVED', 'COMPLETED'].includes(cf.status)) {
      failures.push({
        rule: '06',
        code: 'CANVASS_NOT_APPROVED',
        message: `Originating Canvass ${cf.canvassNumber} is in ${cf.status} status (must be APPROVED or COMPLETED).`,
        actionRequired: 'Complete independent endorsement and approval of the canvass first.',
      });
    }

    // 18. Duplicate non-cancelled PO guard for same canvass
    const otherPos = await prisma.purchaseOrder.count({
      where: {
        canvassFormId: cf.id,
        id: { not: po.id },
        status: { not: 'CANCELLED' },
      },
    });
    if (otherPos > 0) {
      failures.push({
        rule: '18',
        code: 'DUPLICATE_PO_FOR_CANVASS',
        message: `Another active Purchase Order already exists for Canvass ${cf.canvassNumber}.`,
        actionRequired: 'Void/cancel the duplicate draft instead of submitting a second PO.',
      });
    }

    // 10. Supplier consistency with approved recommendation
    if (!cf.recommendedSupplierId || cf.recommendedSupplierId !== po.supplierId) {
      failures.push({
        rule: '10',
        code: 'SUPPLIER_MISMATCH_WITH_CANVASS',
        message: `PO supplier does not match the approved recommended supplier on Canvass ${cf.canvassNumber}.`,
        actionRequired: 'Regenerate PO for the approved winning supplier.',
      });
    }

    // Inspect canvass audit logs for approval lineage & commercial supplements
    const canvLogs = relatedLogs.filter((l: any) => l.transactionId === cf.id);
    const latestReset = canvLogs.find(
      (l: any) => l.actionType === 'CANVASS_QUOTATION_UPDATED' || l.actionType === 'CANVASS_RETURNED'
    );
    const resetAtMs = latestReset ? new Date(latestReset.createdAt).getTime() : 0;

    const recLog = canvLogs.find((l: any) => l.actionType === 'CANVASS_COMPARE_AND_RECOMMEND' && new Date(l.createdAt).getTime() >= resetAtMs);
    const endLog = canvLogs.find((l: any) => l.actionType === 'CANVASS_ENDORSED' && new Date(l.createdAt).getTime() >= (recLog ? new Date(recLog.createdAt).getTime() : resetAtMs));
    const appLog = canvLogs.find((l: any) => l.actionType === 'CANVASS_APPROVED' && new Date(l.createdAt).getTime() >= (endLog ? new Date(endLog.createdAt).getTime() : resetAtMs));
    const ratifyLog = canvLogs.find((l: any) => l.actionType === 'CANVASS_LEGACY_APPROVAL_RATIFIED');

    // Also check legacy TransactionWorkflow for originating canvass (valid legacy approval reconciliation!)
    const legacyWf = await prisma.transactionWorkflow.findFirst({
      where: {
        transactionId: cf.id,
        currentStatus: 'APPROVED',
        approvedBy: { not: null },
      },
    });

    // 08 & 09. Approval evidence & independent actor SoD verification
    if (recLog && endLog && appLog) {
      approvalEvidenceClass = 'VERIFIED_AUDIT_CHAIN';
      const actors = [cf.preparedById, recLog.userId, endLog.userId, appLog.userId];
      if (
        endLog.userId === cf.preparedById ||
        endLog.userId === recLog.userId ||
        appLog.userId === cf.preparedById ||
        appLog.userId === recLog.userId ||
        appLog.userId === endLog.userId
      ) {
        failures.push({
          rule: '09',
          code: 'CANVASS_SOD_INTEGRITY_VIOLATION',
          message: `Canvass ${cf.canvassNumber} approval audit shows overlapping preparer/recommender/endorser/approver (${actors.filter(Boolean).join(', ')}).`,
          actionRequired: 'Require independent Project Director review and ratification.',
        });
      }
    } else if (legacyWf && legacyWf.approvedBy && legacyWf.approvedBy !== cf.preparedById) {
      approvalEvidenceClass = 'VERIFIED_LEGACY_WORKFLOW';
    } else if (ratifyLog && ratifyLog.userId && ratifyLog.userId !== cf.preparedById) {
      approvalEvidenceClass = 'PRESENT_DAY_RATIFIED';
    } else {
      approvalEvidenceClass = 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE';
      failures.push({
        rule: '08',
        code: 'LEGACY_APPROVAL_EVIDENCE_UNAVAILABLE',
        message: `Persisted historical endorsement/approval audit evidence is unavailable for Canvass ${cf.canvassNumber}.`,
        actionRequired: 'Have an independent Project Director complete present-day ratification on the canvass or PO detail page before submission.',
      });
    }

    // 19. Check for unresolved material commercial revision (COMMERCIAL_REVIEW_REQUIRED)
    const latestSupplement = canvLogs.find((l: any) => l.actionType === 'CANVASS_COMMERCIAL_SUPPLEMENT');
    const latestReviewCleared = canvLogs.find((l: any) => l.actionType === 'CANVASS_COMMERCIAL_REVIEW_CLEARED');
    if (latestSupplement) {
      const supPayload = safeJsonParse(latestSupplement.newValue);
      const clearedAfter =
        latestReviewCleared &&
        new Date(latestReviewCleared.createdAt).getTime() >= new Date(latestSupplement.createdAt).getTime();
      if (supPayload?.commercialReviewRequired && !clearedAfter) {
        failures.push({
          rule: '19',
          code: 'COMMERCIAL_REVIEW_REQUIRED',
          message: `A commercial terms supplement on Canvass ${cf.canvassNumber} changed supplier ranking or winning supplier and requires independent review.`,
          actionRequired: 'Obtain independent Project Director review clearance on the commercial supplement before submitting the PO.',
        });
      }
      // Pull recovered winning supplier terms from latest supplement if PO commercial terms weren't directly supplemented
      const winSupEntry = Array.isArray(supPayload?.quotations)
        ? supPayload.quotations.find((q: any) => q.supplierId === po.supplierId)
        : null;
      if (winSupEntry) {
        if (!resolvedDeliveryRaw && winSupEntry.deliveryPeriod) {
          resolvedDeliveryRaw = winSupEntry.deliveryPeriod;
          resolvedSource = `CANVASS_COMMERCIAL_SUPPLEMENT rev ${supPayload.revisionNumber || 1}`;
        }
        if (!resolvedPaymentRaw && winSupEntry.paymentTerms) {
          resolvedPaymentRaw = winSupEntry.paymentTerms;
          resolvedSource = `CANVASS_COMMERCIAL_SUPPLEMENT rev ${supPayload.revisionNumber || 1}`;
        }
      }
    }

    // Fallback to originating winning SupplierQuotation terms
    const winningQuote = cf.quotations.find((q: any) => q.supplierId === po.supplierId);
    if (!winningQuote) {
      failures.push({
        rule: '10',
        code: 'WINNING_QUOTATION_NOT_FOUND',
        message: `No matching supplier quotation found on Canvass ${cf.canvassNumber} for PO supplier.`,
        actionRequired: 'Verify quotation linkage on the canvass form.',
      });
    } else {
      if (!resolvedDeliveryRaw && winningQuote.deliveryPeriod) {
        resolvedDeliveryRaw = winningQuote.deliveryPeriod;
        resolvedSource = resolvedSource || `SupplierQuotation (${winningQuote.id})`;
      }
      if (!resolvedPaymentRaw && winningQuote.paymentTerms) {
        resolvedPaymentRaw = winningQuote.paymentTerms;
        resolvedSource = resolvedSource || `SupplierQuotation (${winningQuote.id})`;
      }
      // 13. Reconcile PO total against winning quotation total
      if (Math.abs(Number(po.totalAmount) - Number(winningQuote.totalAmount)) > 0.02) {
        failures.push({
          rule: '13',
          code: 'PO_AMOUNT_MISMATCH_WITH_QUOTATION',
          message: `PO total (PHP ${Number(po.totalAmount).toFixed(2)}) does not match winning quotation total (PHP ${Number(winningQuote.totalAmount).toFixed(2)}).`,
          actionRequired: 'Reconcile PO item unit costs and quantities against the approved quotation.',
        });
      }
    }
  } else {
    // Direct-purchase / exception path (no canvassFormId): preserve valid direct-purchase workflow!
    approvalEvidenceClass = 'DIRECT_PURCHASE_EXEMPTION';
    if (!resolvedDeliveryRaw && po.deliveryDate) {
      resolvedDeliveryRaw = 'On-hand';
      resolvedSource = 'PO deliveryDate (direct-purchase)';
    }
    if (!resolvedPaymentRaw && typeof po.paymentTermsDays === 'number' && po.paymentTermsDays >= 0) {
      resolvedPaymentRaw = po.paymentTermsDays === 0 ? 'COD' : `${po.paymentTermsDays} Days after Delivery`;
      resolvedSource = resolvedSource || 'PO paymentTermsDays (direct-purchase)';
    }
  }

  // Fallback to explicit PO fields if present
  if (!resolvedDeliveryRaw && po.deliveryDate) {
    resolvedDeliveryRaw = 'On-hand';
    resolvedSource = resolvedSource || 'PO deliveryDate';
  }
  if (!resolvedPaymentRaw && typeof po.paymentTermsDays === 'number' && po.paymentTermsDays >= 0) {
    resolvedPaymentRaw = po.paymentTermsDays === 0 ? 'COD' : `${po.paymentTermsDays} Days after Delivery`;
    resolvedSource = resolvedSource || 'PO paymentTermsDays';
  }

  // 07, 15, 16. Commercial terms validation (delivery commitment + payment terms & due-date trigger)
  const parsedDelivery = parseDeliveryPeriod(resolvedDeliveryRaw);
  const parsedPayment = parsePaymentTerms(resolvedPaymentRaw);

  if (!parsedDelivery.valid) {
    failures.push({
      rule: '07/15',
      code: 'PO_MISSING_DELIVERY_COMMITMENT',
      message: parsedDelivery.reason || 'Verified supplier delivery period / commitment is missing on this Purchase Order.',
      actionRequired: 'Confirm and record the supplier delivery commitment (e.g., "7 Days after PO" or "On-hand") using Commercial Terms Completion before submitting.',
    });
  }

  if (!parsedPayment.valid) {
    failures.push({
      rule: '07/16',
      code: 'PO_MISSING_PAYMENT_TERMS',
      message: parsedPayment.reason || 'Verified supplier payment terms are missing on this Purchase Order.',
      actionRequired: 'Confirm and record explicit payment terms (e.g., "COD", "30 Days after Delivery", "50% Down / 50% Delivery") using Commercial Terms Completion before submitting.',
    });
  }

  // 11, 12, 13, 17. Line-level item spec, UOM, qty, price, total, and active PRR validation
  if (!po.items || po.items.length === 0) {
    failures.push({
      rule: '11/12',
      code: 'PO_NO_ITEMS',
      message: 'Purchase Order contains zero line items.',
      actionRequired: 'Ensure at least one valid line item exists.',
    });
  } else {
    let computedSum = 0;
    for (const item of po.items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.unitCost) || item.unitCost <= 0) {
        failures.push({
          rule: '12/13',
          code: 'PO_INVALID_LINE_AMOUNT',
          message: `PO item ${item.id} has non-positive quantity (${item.quantity}) or unit cost (${item.unitCost}).`,
          actionRequired: 'Correct quantity and unit cost before submission.',
        });
      }
      computedSum += Number(item.quantity) * Number(item.unitCost);

      // 11. Physical UOM consistency
      if (item.mrItem?.resourceUnit && item.resourceUnit && item.mrItem.resourceUnit !== item.resourceUnit) {
        failures.push({
          rule: '11',
          code: 'PO_UOM_MISMATCH',
          message: `PO line unit (${item.resourceUnit}) does not match MRF unit (${item.mrItem.resourceUnit}).`,
          actionRequired: 'Align physical UOM with approved MRF.',
        });
      }

      // 12. Allocation ceiling against MRF line
      if (item.mrItem) {
        const allowed = Number(item.mrItem.approvedQuantity ?? item.mrItem.quantity) - Number(item.mrItem.poAllocatedQty ?? 0);
        if (item.quantity > allowed + 0.0001) {
          failures.push({
            rule: '12',
            code: 'PO_QTY_EXCEEDS_MRF_ALLOCATION',
            message: `PO line qty (${item.quantity}) exceeds remaining MRF allocation (${allowed}).`,
            actionRequired: 'Reduce PO quantity to within the approved MRF balance.',
          });
        }
      }

      // 17. Active approved PRR for governed items
      if (item.canonicalResourceId) {
        if (
          !item.uboqResourceRequirement ||
          item.uboqResourceRequirement.status !== 'APPROVED' ||
          item.canonicalResource?.activeApprovedPrId !== item.uboqResourceRequirementId
        ) {
          failures.push({
            rule: '17',
            code: 'UBOQ_INACTIVE_PRR_ON_PO',
            message: `PO item ${item.canonicalResource?.resourceCode || item.id} references an inactive or unapproved PRR.`,
            actionRequired: 'Ensure the linked Procurement Resource Requirement is active and APPROVED.',
          });
        }
      }
    }

    if (Math.abs(computedSum - Number(po.totalAmount)) > 0.02) {
      failures.push({
        rule: '13',
        code: 'PO_TOTAL_RECONCILIATION_MISMATCH',
        message: `PO line total (PHP ${computedSum.toFixed(2)}) does not equal PO header total (PHP ${Number(po.totalAmount).toFixed(2)}).`,
        actionRequired: 'Reconcile PO totals before submission.',
      });
    }
  }

  // 14. VAT & tax arithmetic reconciliation (net + vat = total)
  const netPlusVat = Number(po.netAmount || 0) + Number(po.vatAmount || 0);
  if (Math.abs(netPlusVat - Number(po.totalAmount || 0)) > 0.05) {
    failures.push({
      rule: '14',
      code: 'PO_VAT_ARITHMETIC_MISMATCH',
      message: `PO netAmount (PHP ${Number(po.netAmount).toFixed(2)}) + vatAmount (PHP ${Number(po.vatAmount).toFixed(2)}) does not equal totalAmount (PHP ${Number(po.totalAmount).toFixed(2)}).`,
      actionRequired: 'Reconcile PO VAT breakdown before submission.',
    });
  }

  // 09. Independent approval path readiness (preparer must be recorded)
  if (!po.preparerId) {
    failures.push({
      rule: '09',
      code: 'PO_MISSING_PREPARER_IDENTITY',
      message: 'PO preparer identity is missing, preventing Segregation of Duties verification on approval.',
      actionRequired: 'Ensure preparerId is recorded before submission.',
    });
  }

  if (failures.length > 0) {
    const primary = failures[0];
    const summaryText = failures
      .map((f) => `[Rule ${f.rule} ${f.code}] ${f.message} Action: ${f.actionRequired}`)
      .join(' | ');
    return {
      valid: false,
      httpStatus: 409,
      code: primary.code,
      error: `PO submission blocked (${failures.length} safeguard check${failures.length > 1 ? 's' : ''} failed): ${summaryText}`,
      failures,
      approvalEvidenceClass,
    };
  }

  return {
    valid: true,
    httpStatus: 200,
    code: 'PO_ELIGIBLE_FOR_SUBMISSION',
    failures: [],
    approvalEvidenceClass,
    resolvedCommercialTerms: {
      deliveryCommitment: parsedDelivery.normalized || resolvedDeliveryRaw || 'Confirmed',
      paymentTerms: parsedPayment.normalized || resolvedPaymentRaw || 'Confirmed',
      paymentTermsDays: parsedPayment.paymentTermsDays,
      paymentTrigger: parsedPayment.trigger,
      source: resolvedSource || 'Verified PO Terms',
    },
  };
}
