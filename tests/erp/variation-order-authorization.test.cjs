/**
 * Variation Order backend authorization guard (static regression).
 * Ensures VO create/item/submit/stage routes require a verified signed actor and project access,
 * ignore client-supplied approver identity, enforce stage sequence, and restrict final approval roles.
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

for (const r of ['createVariationOrder', 'addVariationOrderItem', 'deleteVariationOrderItem', 'recalculateVariationOrderTotals', 'submitVariationOrder', 'approveVariationOrderStage']) {
  const body = routeBody(r);
  assert.ok(body.includes('requireVerifiedVoActor(req)'), `${r} must require verified signed actor`);
  assert.ok(/assert(BackendProjectAccess|VoProjectAccessForActor|EditableVoForActor)\(/.test(body), `${r} must enforce project access`);
}

const stage = routeBody('approveVariationOrderStage');
assert.ok(stage.includes('actionById: actor.userId'), 'stage approval must record verified actor identity');
assert.ok(!/actionById:\s*userId/.test(stage), 'stage approval must not trust client userId');
assert.ok(stage.includes('VO_STAGE_OUT_OF_SEQUENCE'), 'stage approval must enforce sequence');
assert.ok(stage.includes('VO_FINAL_APPROVAL_FORBIDDEN'), 'final approval must be role-restricted');

const create = routeBody('createVariationOrder');
assert.ok(create.includes('VO_SERVER_CONTROLLED_FIELDS'), 'create must strip server-controlled fields');
assert.ok(create.includes("data.currentStatus = 'DRAFT'"), 'create must force DRAFT status');
assert.ok(create.includes('data.requestedById = actor.userId'), 'create must bind requester to verified actor');

console.log('PASS: Variation Order backend authorization guards (6 routes) verified');
