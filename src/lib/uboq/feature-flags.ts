/**
 * Runtime Feature Flags for Universal BOQ & Phase 9 Rollout Controls (Directive V1.2.2 Item 7).
 * Fail-safe env-backed booleans: all approved Phase 9 features default to ON in Local/Preview,
 * while uncertified statutory outputs remain strictly fail-closed unless explicitly certified.
 */

export interface UboqRuntimeFeatureFlags {
  readonly uboqIntakeEnabled: boolean;
  readonly masterReportBuilderEnabled: boolean;
  readonly companyWideTemplatesEnabled: boolean;
  readonly binaryPdfExportEnabled: boolean;
  readonly scheduleSyncEnabled: boolean;
  readonly strictStatutoryFailClosed: boolean;
}

function parseEnvBool(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw === null || raw.trim() === '') return defaultValue;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  return defaultValue;
}

export function getUboqFeatureFlags(env: Record<string, string | undefined> = process.env): UboqRuntimeFeatureFlags {
  return {
    uboqIntakeEnabled: parseEnvBool(env.UBOQ_ENABLE_INTAKE, true),
    masterReportBuilderEnabled: parseEnvBool(env.UBOQ_ENABLE_MASTER_REPORT_BUILDER, true),
    companyWideTemplatesEnabled: parseEnvBool(env.UBOQ_ENABLE_COMPANY_TEMPLATES, true),
    binaryPdfExportEnabled: parseEnvBool(env.UBOQ_ENABLE_PDF_EXPORT, true),
    scheduleSyncEnabled: parseEnvBool(env.UBOQ_ENABLE_SCHEDULE_SYNC, true),
    // Safety invariant: statutory certification fail-closed defaults to TRUE
    strictStatutoryFailClosed: parseEnvBool(env.UBOQ_STRICT_STATUTORY_BLOCK, true),
  };
}
