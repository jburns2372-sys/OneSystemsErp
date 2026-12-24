/**
 * Section 63 V2.1 — Workstream 63.5 Onboarding, Starter BOQ Library, Branding & PCAB Advisory Helpers
 */

export const MAX_LOGO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB configurable default
export const ALLOWED_LOGO_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface StarterBoqTemplateItem {
  readonly code: string;
  readonly trade: 'CIVIL' | 'ARCHITECTURAL' | 'STRUCTURAL' | 'MECHANICAL' | 'ELECTRICAL' | 'PLUMBING' | 'FIRE_PROTECTION';
  readonly description: string;
  readonly defaultUnit: string;
}

/**
 * Editable Starter BOQ / Cost Code Library (never imposes unverified unit costs or overwrites awarded BOQs).
 */
export const STARTER_BOQ_COST_CODE_LIBRARY: ReadonlyArray<StarterBoqTemplateItem> = [
  { code: 'CIV-0100', trade: 'CIVIL', description: 'Site Clearing, Grading & Earthworks', defaultUnit: 'cu.m' },
  { code: 'CIV-0200', trade: 'CIVIL', description: 'Excavation, Backfilling & Compaction', defaultUnit: 'cu.m' },
  { code: 'STR-0100', trade: 'STRUCTURAL', description: 'Reinforced Concrete Substructure & Footings', defaultUnit: 'cu.m' },
  { code: 'STR-0200', trade: 'STRUCTURAL', description: 'Structural Steel & Reinforcing Bars (Rebar)', defaultUnit: 'kg' },
  { code: 'ARC-0100', trade: 'ARCHITECTURAL', description: 'CHB Masonry Walls & Cement Plastering', defaultUnit: 'sq.m' },
  { code: 'ARC-0200', trade: 'ARCHITECTURAL', description: 'Architectural Finishes, Painting & Tileworks', defaultUnit: 'sq.m' },
  { code: 'MEC-0100', trade: 'MECHANICAL', description: 'HVAC Ductwork, Chilled Water & Ventilation', defaultUnit: 'lot' },
  { code: 'ELC-0100', trade: 'ELECTRICAL', description: 'Power Distribution, Panelboards & Conduits', defaultUnit: 'lot' },
  { code: 'PLM-0100', trade: 'PLUMBING', description: 'Waterline, Sanitary Drainage & Fixtures', defaultUnit: 'lot' },
  { code: 'FPR-0100', trade: 'FIRE_PROTECTION', description: 'Automatic Fire Sprinkler & FDAS Installation', defaultUnit: 'lot' },
];

export function validateLogoUpload(params: { mimeType: string; byteSize: number }): {
  valid: boolean;
  error?: string;
} {
  if (!ALLOWED_LOGO_MIME_TYPES.has(params.mimeType.toLowerCase())) {
    return { valid: false, error: 'Only PNG, JPG, and WebP logos are permitted.' };
  }
  if (!Number.isFinite(params.byteSize) || params.byteSize <= 0 || params.byteSize > MAX_LOGO_SIZE_BYTES) {
    return { valid: false, error: 'Logo file size must be between 1 byte and 5 MB.' };
  }
  return { valid: true };
}

export function evaluatePcabComplianceAdvisory(params: {
  pcabExpiryDate?: Date | string | null;
  pcabSizeRangeCap?: number | null;
  activeContractValue?: number | null;
  now?: Date;
}): {
  status: 'OK' | 'RENEWAL_WARNING' | 'EXPIRED' | 'CAP_ADVISORY' | 'UNCONFIGURED';
  alerts: string[];
} {
  const alerts: string[] = [];
  const now = params.now ?? new Date();
  let status: 'OK' | 'RENEWAL_WARNING' | 'EXPIRED' | 'CAP_ADVISORY' | 'UNCONFIGURED' = 'OK';

  if (!params.pcabExpiryDate && !params.pcabSizeRangeCap) {
    return { status: 'UNCONFIGURED', alerts: ['PCAB license details have not been configured yet.'] };
  }

  if (params.pcabExpiryDate) {
    const expiry = new Date(params.pcabExpiryDate);
    const daysRemaining = Math.ceil((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (daysRemaining <= 0) {
      status = 'EXPIRED';
      alerts.push(`PCAB license expired ${Math.abs(daysRemaining)} day(s) ago. Renew immediately.`);
    } else if (daysRemaining <= 60) {
      status = 'RENEWAL_WARNING';
      alerts.push(`PCAB license expires in ${daysRemaining} day(s). Initiate renewal.`);
    }
  }

  if (
    typeof params.pcabSizeRangeCap === 'number' &&
    params.pcabSizeRangeCap > 0 &&
    typeof params.activeContractValue === 'number' &&
    params.activeContractValue > params.pcabSizeRangeCap
  ) {
    if (status === 'OK') status = 'CAP_ADVISORY';
    alerts.push(
      `Advisory: Contract value (${params.activeContractValue.toLocaleString('en-PH')}) exceeds configured PCAB size-range cap (${params.pcabSizeRangeCap.toLocaleString('en-PH')}). Verify PCAB classification.`
    );
  }

  return { status, alerts };
}

export function computeOnboardingReadinessScore(completedStages: number[]): number {
  const unique = new Set(completedStages.filter((s) => s >= 1 && s <= 6));
  return Math.round((unique.size / 6) * 100);
}
