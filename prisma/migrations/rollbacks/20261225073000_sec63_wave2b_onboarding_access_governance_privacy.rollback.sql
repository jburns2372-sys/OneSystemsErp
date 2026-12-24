-- Reversible Rollback for Migration #66: Section 63 V2.1 Wave 2B
DROP TABLE IF EXISTS public."RetentionPolicyRule";
DROP TABLE IF EXISTS public."DataSubjectRequest";
DROP TABLE IF EXISTS public."ApprovalProxyDelegation";
DROP TABLE IF EXISTS public."OnboardingWizardState";

ALTER TABLE public."Company"
  DROP COLUMN IF EXISTS "secondaryLogoUrl",
  DROP COLUMN IF EXISTS "letterheadUrl",
  DROP COLUMN IF EXISTS "accentColor",
  DROP COLUMN IF EXISTS "brandingVersion",
  DROP COLUMN IF EXISTS "pcabLicenseNumber",
  DROP COLUMN IF EXISTS "pcabCategory",
  DROP COLUMN IF EXISTS "pcabClassification",
  DROP COLUMN IF EXISTS "pcabSizeRangeCap",
  DROP COLUMN IF EXISTS "pcabExpiryDate",
  DROP COLUMN IF EXISTS "dpoName",
  DROP COLUMN IF EXISTS "dpoEmail",
  DROP COLUMN IF EXISTS "dpoPhone";

ALTER TABLE public."Project"
  DROP COLUMN IF EXISTS "performanceBondProvider",
  DROP COLUMN IF EXISTS "performanceBondNumber",
  DROP COLUMN IF EXISTS "performanceBondAmount",
  DROP COLUMN IF EXISTS "performanceBondExpiryDate";

ALTER TABLE public."User"
  DROP COLUMN IF EXISTS "mfaEnabled",
  DROP COLUMN IF EXISTS "mfaEnforced",
  DROP COLUMN IF EXISTS "mfaSecretEncrypted",
  DROP COLUMN IF EXISTS "mfaEnrolledAt";
