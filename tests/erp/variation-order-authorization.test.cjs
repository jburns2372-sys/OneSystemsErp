/**
 * Complete Variation Order backend security guard (static regression across all 16 routes).
 * Verifies:
 *  - Every route enforces requireVerifiedVoActor(req) & project isolation (read + write)
 *  - Every mutating route blocks writes during role simulation (SIMULATION_WRITE_BLOCKED)
 *  - Explicit field allowlists (pickVoHeaderCreateInput / pickVoHeaderUpdateInput / pickVoItemCreateInput) — zero raw ...data spreads
 *  - Cross-project subcontractPackageId & originalBoqItemId validation
 *  - Editable status lock (DRAFT / FOR_REVISION only)
 *  - Atomic compare-and-swap stage claim inside prisma.$transaction (prevents double-approval race)
 *  - Stage-specific role matrix + maker-checker SoD on PD_APPROVAL
 *  - Verified actor identity bound to VariationOrderApproval.actionById & MaterialRequest.requesterId
 *  - Approved Variation Orders cannot be destructively deleted (VO_APPROVED_DELETE_BLOCKED)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(process.cwd(), 'apps/aws-backend/src/routes/variationOrderActions.ts'), 'utf8');

function routeBody(name) {
  const start = src.indexOf(`router.post('/${name}'`);
  assert.ok(start >= 0, `route ${name} missing`);
  const next = src.indexOf('router.post(', start + 10);
  return src.slice(start, next === -1 ? undefined : next);
}

const READ_ROUTES = [
  'getAllVariationOrders',
  'getAllClientVariationOrders',
  'getAllSubcontractorVariationOrders',
  'getVariationOrders',
  'getVariationOrderById',
  'getProjectAwardedBOQItems',
];

const WRITE_ROUTES = [
  'createVariationOrder',
  'addVariationOrderItem',
  'deleteVariationOrderItem',
  'recalculateVariationOrderTotals',
  'submitVariationOrder',
  'approveVariationOrderStage',
  'createMRFFromVO',
  'createSubcontractFromVO',
  'deleteVariationOrder',
  'updateVariationOrderDetails',
];

for (const r of READ_ROUTES) {
  const body = routeBody(r);
  assert.ok(body.includes('requireVerifiedVoActor(req)'), `${r} must require verified actor`);
  assert.ok(
    /resolveAuthorizedProjectScopeForRead|assertVoProjectAccessForActor|assertBackendProjectAccess/.test(body),
    `${r} must enforce project-scoped read isolation`
  );
}

for (const r of WRITE_ROUTES) {
  const body = routeBody(r);
  assert.ok(body.includes('requireVerifiedVoActor(req, { requireWrite: true })'), `${r} must require verified write actor (blocks role simulation)`);
  assert.ok(
    /assertBackendProjectAccess|assertVoProjectAccessForActor|assertEditableVoForActor/.test(body),
    `${r} must enforce project access`
  );
}

// Explicit allowlists — zero raw client spread into Prisma create/update
assert.ok(src.includes('SIMULATION_WRITE_BLOCKED'), 'requireVerifiedVoActor must block writes while simulating');
assert.ok(src.includes("VO_EDITABLE_STATUSES = new Set(['DRAFT', 'FOR_REVISION'])"), 'editable statuses must be restricted to DRAFT and FOR_REVISION');
assert.ok(!/data:\s*\{\s*\.\.\.data\b/.test(src), 'must never spread raw req.body.data into Prisma');

const create = routeBody('createVariationOrder');
assert.ok(create.includes('pickVoHeaderCreateInput('), 'createVariationOrder must use strict header allowlist');
assert.ok(create.includes('VO_CROSS_PROJECT_SUBCONTRACT_PACKAGE'), 'createVariationOrder must verify subcontractPackage.projectId');
assert.ok(create.includes("currentStatus: 'DRAFT'"), 'createVariationOrder must force DRAFT');
assert.ok(create.includes('requestedById: actor.userId'), 'createVariationOrder must bind requester to verified actor');

const addItem = routeBody('addVariationOrderItem');
assert.ok(addItem.includes('pickVoItemCreateInput('), 'addVariationOrderItem must use strict item allowlist');
assert.ok(addItem.includes('VO_CROSS_PROJECT_BOQ_ITEM'), 'addVariationOrderItem must verify originalBoqItemId project ownership');

const update = routeBody('updateVariationOrderDetails');
assert.ok(update.includes('assertEditableVoForActor'), 'updateVariationOrderDetails must require editable VO');
assert.ok(update.includes('pickVoHeaderUpdateInput('), 'updateVariationOrderDetails must use strict update allowlist');

const stage = routeBody('approveVariationOrderStage');
assert.ok(stage.includes('VO_STAGE_ALLOWED_ROLES'), 'stage approval must enforce stage-specific roles');
assert.ok(stage.includes('VO_SELF_APPROVAL_FORBIDDEN'), 'PD_APPROVAL must enforce maker-checker SoD');
assert.ok(stage.includes('VO_CONCURRENT_STAGE_CONFLICT'), 'stage approval must use atomic compare-and-swap claim');
assert.ok(stage.includes('prisma.$transaction'), 'stage approval must execute claim + audit row atomically');
assert.ok(stage.includes('actionById: actor.userId'), 'stage approval must bind verified actor identity');
assert.ok(!/actionById:\s*userId/.test(stage), 'stage approval must never trust client userId');

const del = routeBody('deleteVariationOrder');
assert.ok(del.includes('VO_DELETE_ROLES'), 'deleteVariationOrder must enforce delete role');
assert.ok(del.includes('VO_APPROVED_DELETE_BLOCKED'), 'approved VOs must never be destructively deleted');

const mrf = routeBody('createMRFFromVO');
assert.ok(!/\|\|\s*userId/.test(mrf), 'createMRFFromVO must not fall back to client userId');
assert.ok(mrf.includes('requesterId: actor.userId'), 'createMRFFromVO must bind requesterId to verified actor');

// Next final-approve route must preserve immutable Original Project.contractAmount (preventing VO double-counting)
const nextApproveSrc = fs.readFileSync(
  path.join(process.cwd(), 'src/app/api/projects/[id]/variation-orders/[voId]/approve/route.ts'),
  'utf8'
);
assert.ok(
  !/contractAmount:\s*\{\s*increment:/.test(nextApproveSrc),
  'Next VO final-approve route must NOT increment Project.contractAmount (causes VO double-counting in Workspace/Collections)'
);

console.log(`PASS: All ${READ_ROUTES.length + WRITE_ROUTES.length} Variation Order backend routes + VO double-counting guard verified`);
