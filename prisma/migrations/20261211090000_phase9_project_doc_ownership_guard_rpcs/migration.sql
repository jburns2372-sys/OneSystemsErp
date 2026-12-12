-- Phase 9 Preview-only migration (AWAITING EXPLICIT OWNER AUTHORIZATION — DO NOT AUTO-APPLY):
-- Bounded, privacy-safe SECURITY DEFINER tenant-wide identity & document ownership lookup RPCs
-- plus SHA-256 index on UboqSourceDocument.
--
-- Security Model (matches 20261118090000_phase9_project_creator_bootstrap):
--   - Owned by existing NOLOGIN oserp_migrations_owner (NOT granted to oserp_compat_app).
--   - Zero table-level RLS weakening, zero runtime SELECT grants widened to cross-project rows.
--   - Enforces session_user membership in oserp_compat_app, signed RLS proof
--     (public.uboq_verify_signed_rls_proof), active user status, sessionVersion,
--     PROJECT_MANAGEMENT.canCreate (for project creation check), and
--     public.uboq_verify_bound_actor_for_project (for document ownership check).
--   - Honors strict organizational/employer scope (`p."employerId" IS NOT DISTINCT FROM v_selected_employer_id`):
--     legacy single-company projects (`employerId IS NULL`) stay compatible with each other while
--     strictly excluded from assigned multi-employer tenants, and distinct employers never cross-match.
--   - Never leaks confidential owning project IDs/titles/clients to unauthorized actors;
--     reveals existingProjectId / owningProjectId ONLY when the verified actor is global admin
--     (SUPER_ADMIN, SYSTEM_ADMIN, PRESIDENT, VP_OPERATIONS — aligned with uboq_verify_bound_actor_for_project),
--     project manager, or holds an active ProjectUserAssignment on the owning project.
--   - Forward-only rollback: create a Neon recovery branch/snapshot of br-jolly-bird-bcrfzacf before
--     applying; because _prisma_migrations is immutable once applied, logical rollback uses a
--     forward corrective migration (DROP FUNCTION IF EXISTS ...; DROP INDEX IF EXISTS ...) or
--     Neon PITR branch restore. Zero existing rows are deleted, reassigned, approved, or rewritten.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_migrations_owner'
                 AND NOT rolcanlogin AND NOT rolsuper AND rolbypassrls)
     OR pg_has_role('oserp_compat_app', 'oserp_migrations_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'Phase 9 requires independently verified command ownership';
  END IF;
END $$;

-- Complete indexed SHA-256 lookup across all projects (eliminates full-table scan on exact hash)
CREATE INDEX IF NOT EXISTS "UboqSourceDocument_sha256Hash_idx"
  ON public."UboqSourceDocument" ("sha256Hash");

-- Read-only privileges strictly scoped to the NOLOGIN SECURITY DEFINER owner role
GRANT SELECT ON public."User", public."Role", public."RolePermission",
                public."Employer", public."EmployerPayrollAuthority",
                public."Project", public."ProjectUserAssignment",
                public."UboqSourceDocument", public."UboqOperationalSnapshot",
                public."UboqContractAuthority", public."AwardedBOQItem"
  TO oserp_migrations_owner;

CREATE OR REPLACE FUNCTION public.phase9_check_project_identity_scope(
  p_project text,
  p_name text,
  p_client text,
  p_contract_number text,
  p_sector text,
  p_employer_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor text := NULLIF(current_setting('app.current_user_id', true), '');
  v_version text := NULLIF(current_setting('app.current_session_version', true), '');
  v_role text;
  v_is_global boolean := false;
  v_requested_employer_id text := NULLIF(pg_catalog.btrim(COALESCE(p_employer_id, '')), '');
  v_actor_employers text[];
  v_actor_has_legacy_null boolean := false;
  v_selected_employer_id text := NULL;
  v_norm_ref text := pg_catalog.regexp_replace(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_contract_number, ''))), '[^A-Z0-9]', '', 'g');
  v_meaningful_ref boolean := false;
  v_norm_client text := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(p_client, '')), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g'));
  v_norm_name text := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(p_name, '')), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g'));
  v_canonical_key text := NULL;
  v_scanned integer := 0;
  v_similar_count integer := 0;
  rec record;
  v_rec_ref text;
  v_rec_meaningful boolean;
  v_rec_client text;
  v_rec_name text;
  v_is_approved boolean;
  v_can_access boolean;
BEGIN
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     OR pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER')
     OR p_project IS NULL OR p_project = ''
     OR p_project IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(p_project, v_actor, v_version,
          NULLIF(current_setting('app.current_rls_proof', true), '')) IS NOT TRUE THEN
    RAISE EXCEPTION 'Project identity scope check requires signed actor context' USING ERRCODE = '42501';
  END IF;

  SELECT u.role INTO v_role
  FROM public."User" u
  WHERE u.id = v_actor
    AND pg_catalog.upper(COALESCE(u.status, '')) = 'ACTIVE'
    AND u."sessionVersion"::text = v_version
    AND NOT COALESCE(u."mustChangePassword", false)
    AND (u."lockedUntil" IS NULL OR u."lockedUntil" <= pg_catalog.now());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Actor session is no longer operational' USING ERRCODE = '42501';
  END IF;

  -- Check 2: Enforce PROJECT_MANAGEMENT.canCreate directly in DB (matches phase9_create_project_profile)
  PERFORM rp.id
  FROM public."RolePermission" rp
  JOIN public."Role" r ON r.id = rp."roleId"
  WHERE r."roleCode" = v_role AND r."isActive"
    AND rp."moduleName" = 'PROJECT_MANAGEMENT' AND rp."canCreate";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Actor lacks PROJECT_MANAGEMENT create permission' USING ERRCODE = '42501';
  END IF;

  -- Check 3: Aligned strictly with public.uboq_verify_bound_actor_for_project global admin roles
  v_is_global := pg_catalog.upper(COALESCE(v_role, '')) IN (
    'SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS'
  );

  -- Check 1 (Pre-Create Verified Organizational Scope):
  -- Because p_project does NOT exist yet before creation, derive employer scope strictly from
  -- verified actor/organizational authority (Employer, EmployerPayrollAuthority, active assignments/management).
  SELECT ARRAY(
    SELECT DISTINCT emp_id
    FROM (
      SELECT p."employerId" AS emp_id
      FROM public."Project" p
      WHERE p."employerId" IS NOT NULL
        AND (
          p."managerId" = v_actor
          OR EXISTS (
            SELECT 1 FROM public."ProjectUserAssignment" pua
            WHERE pua."projectId" = p.id
              AND pua."userId" = v_actor
              AND pg_catalog.upper(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
          )
        )
      UNION
      SELECT epa."employerId" AS emp_id
      FROM public."EmployerPayrollAuthority" epa
      WHERE epa."userId" = v_actor
        AND epa.enabled = true
        AND epa."revokedAt" IS NULL
    ) scoped
    ORDER BY emp_id
  ) INTO v_actor_employers;

  SELECT EXISTS (
    SELECT 1
    FROM public."Project" p
    WHERE p."employerId" IS NULL
      AND (
        p."managerId" = v_actor
        OR EXISTS (
          SELECT 1 FROM public."ProjectUserAssignment" pua
          WHERE pua."projectId" = p.id
            AND pua."userId" = v_actor
            AND pg_catalog.upper(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
        )
      )
  ) INTO v_actor_has_legacy_null;

  IF v_requested_employer_id IS NOT NULL THEN
    PERFORM 1 FROM public."Employer" e WHERE e.id = v_requested_employer_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Requested organizational employer scope does not exist' USING ERRCODE = '22023';
    END IF;
    IF NOT v_is_global AND NOT (v_requested_employer_id = ANY(COALESCE(v_actor_employers, ARRAY[]::text[]))) THEN
      RAISE EXCEPTION 'Actor lacks verified organizational authority for requested employer scope' USING ERRCODE = '42501';
    END IF;
    v_selected_employer_id := v_requested_employer_id;
  ELSIF COALESCE(pg_catalog.array_length(v_actor_employers, 1), 0) > 1 THEN
    RAISE EXCEPTION 'Explicit organizational employer scope is required for multi-employer actors' USING ERRCODE = '22023';
  ELSIF COALESCE(pg_catalog.array_length(v_actor_employers, 1), 0) = 1 THEN
    IF v_actor_has_legacy_null THEN
      RAISE EXCEPTION 'Explicit organizational employer scope is required when actor spans employer and legacy scopes' USING ERRCODE = '22023';
    END IF;
    v_selected_employer_id := v_actor_employers[1];
  ELSE
    -- Legacy single-company mode (all existing projects with employerId IS NULL); strictly excludes assigned employers
    v_selected_employer_id := NULL;
  END IF;

  v_meaningful_ref := (
    pg_catalog.length(v_norm_ref) >= 4
    AND pg_catalog.lower(v_norm_ref) NOT IN ('0','00','000','001','1','na','tbd','none','test','draft','temp','sample')
    AND (v_norm_ref ~ '[A-Z]' OR pg_catalog.length(v_norm_ref) >= 5)
  );

  IF v_meaningful_ref THEN
    v_canonical_key := COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_sector, ''))), ''), 'ANY')
      || '::' || COALESCE(NULLIF(v_norm_client, ''), 'UNSPECIFIED')
      || '::' || v_norm_ref;
  END IF;

  -- Complete scan across ALL projects in the applicable organizational scope (zero 500-project cap)
  FOR rec IN
    SELECT
      p.id,
      p.name,
      p."projectCategory",
      p.client,
      p."contractNumber",
      p."contractAmount",
      p."boqLocked",
      p."managerId",
      EXISTS (
        SELECT 1 FROM public."UboqOperationalSnapshot" s
        WHERE s."projectId" = p.id AND s.status = 'APPROVED' AND s."approvedAt" IS NOT NULL
      ) AS has_approved_snap,
      EXISTS (
        SELECT 1 FROM public."UboqContractAuthority" ca
        WHERE ca."projectId" = p.id AND ca.status = 'APPROVED' AND ca."approvedAt" IS NOT NULL
      ) AS has_approved_ca,
      EXISTS (
        SELECT 1 FROM public."AwardedBOQItem" ab
        WHERE ab."projectId" = p.id
      ) AS has_awarded_items,
      EXISTS (
        SELECT 1 FROM public."ProjectUserAssignment" pua
        WHERE pua."projectId" = p.id AND pua."userId" = v_actor
          AND pg_catalog.upper(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
      ) AS has_assignment
    FROM public."Project" p
    WHERE p."employerId" IS NOT DISTINCT FROM v_selected_employer_id
  LOOP
    v_scanned := v_scanned + 1;
    v_rec_ref := pg_catalog.regexp_replace(pg_catalog.upper(pg_catalog.btrim(COALESCE(rec."contractNumber", ''))), '[^A-Z0-9]', '', 'g');
    v_rec_meaningful := (
      pg_catalog.length(v_rec_ref) >= 4
      AND pg_catalog.lower(v_rec_ref) NOT IN ('0','00','000','001','1','na','tbd','none','test','draft','temp','sample')
      AND (v_rec_ref ~ '[A-Z]' OR pg_catalog.length(v_rec_ref) >= 5)
    );
    v_rec_client := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(rec.client, '')), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g'));
    v_rec_name := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.lower(COALESCE(rec.name, '')), '[^a-z0-9\s]', ' ', 'g'), '\s+', ' ', 'g'));

    -- Authoritative approval status (NOT bare contractAmount alone)
    v_is_approved := (
      rec.has_approved_snap
      OR rec.has_approved_ca
      OR (COALESCE(rec."boqLocked", false) AND (rec.has_awarded_items OR COALESCE(rec."contractAmount", 0) > 0))
      OR (rec.has_awarded_items AND COALESCE(rec."contractAmount", 0) > 0)
    );

    IF v_meaningful_ref AND v_rec_meaningful AND v_rec_ref = v_norm_ref THEN
      IF (v_norm_client = '' OR v_rec_client = '' OR v_norm_client = v_rec_client)
         AND (
           v_is_approved
           OR (v_rec_client <> '' AND v_norm_client <> '' AND v_rec_client = v_norm_client
               AND (rec."projectCategory" IS NULL OR p_sector IS NULL OR pg_catalog.upper(rec."projectCategory") = pg_catalog.upper(p_sector)))
         ) THEN
        v_can_access := v_is_global OR rec."managerId" = v_actor OR rec.has_assignment;
        RETURN pg_catalog.jsonb_build_object(
          'decision', 'BLOCK_CONFIRMED_DUPLICATE_CONTRACT',
          'canonicalContractKey', v_canonical_key,
          'canOpenExistingProject', v_can_access,
          'existingProjectId', CASE WHEN v_can_access THEN rec.id ELSE NULL END,
          'scannedCount', v_scanned
        );
      END IF;
    END IF;

    IF NOT (v_meaningful_ref AND v_rec_meaningful AND v_rec_ref <> v_norm_ref) THEN
      IF v_rec_name <> '' AND (v_rec_name = v_norm_name OR pg_catalog.position(v_norm_name IN v_rec_name) > 0 OR pg_catalog.position(v_rec_name IN v_norm_name) > 0) THEN
        v_similar_count := v_similar_count + 1;
      END IF;
    END IF;
  END LOOP;

  IF v_similar_count > 0 THEN
    RETURN pg_catalog.jsonb_build_object(
      'decision', 'WARN_SIMILAR_NAME',
      'similarProjectCount', v_similar_count,
      'canonicalContractKey', v_canonical_key,
      'scannedCount', v_scanned
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'decision', CASE WHEN v_meaningful_ref THEN 'ALLOW_DIFFERENT_CONTRACT' ELSE 'ALLOW_PROVISIONAL' END,
    'canonicalContractKey', v_canonical_key,
    'scannedCount', v_scanned
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.phase9_check_document_ownership_scope(
  p_project text,
  p_sha256 text,
  p_role text,
  p_boq_hash text,
  p_contract_hash text,
  p_text_hash text,
  p_contract_refs text[],
  p_recalculated_total numeric,
  p_pay_item_count integer,
  p_is_generic_template boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor text := NULLIF(current_setting('app.current_user_id', true), '');
  v_version text := NULLIF(current_setting('app.current_session_version', true), '');
  v_role text;
  v_is_global boolean := false;
  v_selected_employer_id text := NULL;
  v_same_doc_id text;
  v_scanned integer := 0;
  v_hold_reason text := NULL;
  rec record;
  v_fp jsonb;
  v_ce_fields jsonb;
  v_review_state text;
  v_is_auth_doc boolean;
  v_is_approved boolean;
  v_can_access boolean;
  v_rec_boq_hash text;
  v_rec_contract_hash text;
  v_rec_text_hash text;
  v_legacy_missing boolean;
  v_legacy_total numeric;
  v_legacy_refs text[];
  v_legacy_ref_candidate text;
  v_incoming_has_refs boolean := (p_contract_refs IS NOT NULL AND pg_catalog.array_length(p_contract_refs, 1) > 0);
  v_legacy_distinct_by_ref boolean;
  v_ref text;
BEGIN
  -- Check 2: Enforce signed RLS proof AND authoritative actor-to-project binding in DB (matches uboq_check_tenant_rls)
  IF NOT pg_has_role(session_user, 'oserp_compat_app', 'MEMBER')
     OR pg_has_role(session_user, 'oserp_legacy_app', 'MEMBER')
     OR p_project IS NULL OR p_project = ''
     OR p_project IS DISTINCT FROM NULLIF(current_setting('app.current_project_id', true), '')
     OR public.uboq_verify_signed_rls_proof(p_project, v_actor, v_version,
          NULLIF(current_setting('app.current_rls_proof', true), '')) IS NOT TRUE
     OR public.uboq_verify_bound_actor_for_project(p_project, v_actor, v_version) IS NOT TRUE THEN
    RAISE EXCEPTION 'Document ownership scope check requires signed authorized project context' USING ERRCODE = '42501';
  END IF;

  SELECT u.role INTO v_role
  FROM public."User" u
  WHERE u.id = v_actor
    AND pg_catalog.upper(COALESCE(u.status, '')) = 'ACTIVE'
    AND u."sessionVersion"::text = v_version
    AND NOT COALESCE(u."mustChangePassword", false)
    AND (u."lockedUntil" IS NULL OR u."lockedUntil" <= pg_catalog.now());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Actor session is no longer operational' USING ERRCODE = '42501';
  END IF;

  -- Check 3: Aligned strictly with public.uboq_verify_bound_actor_for_project global admin roles
  v_is_global := pg_catalog.upper(COALESCE(v_role, '')) IN (
    'SUPER_ADMIN', 'SYSTEM_ADMIN', 'PRESIDENT', 'VP_OPERATIONS'
  );

  -- Check 1: Determine selected project's organizational/employer boundary
  SELECT p."employerId" INTO v_selected_employer_id
  FROM public."Project" p
  WHERE p.id = p_project;

  -- Case A: Same project, exact SHA-256 -> idempotent reuse
  SELECT d.id INTO v_same_doc_id
  FROM public."UboqSourceDocument" d
  WHERE d."projectId" = p_project AND d."sha256Hash" = p_sha256
  LIMIT 1;
  IF v_same_doc_id IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'decision', 'ALLOW_SAME_PROJECT_IDEMPOTENT',
      'existingDocumentId', v_same_doc_id,
      'scannedCount', 1
    );
  END IF;

  -- Case C-precheck: Exact SHA-256 match against an approved authoritative non-generic document runs BEFORE generic-template allow
  IF COALESCE(p_is_generic_template, false) THEN
    FOR rec IN
      SELECT
        d."projectId" AS proj_id,
        d."metadataJson"::jsonb AS meta,
        p."contractAmount" AS proj_contract_amount,
        p."boqLocked" AS proj_boq_locked,
        p."managerId" AS proj_manager_id,
        EXISTS (
          SELECT 1 FROM public."UboqOperationalSnapshot" s
          WHERE s."sourceDocumentId" = d.id AND s.status = 'APPROVED' AND s."approvedAt" IS NOT NULL
        ) AS doc_approved_snap,
        EXISTS (
          SELECT 1 FROM public."UboqOperationalSnapshot" s
          WHERE s."projectId" = p.id AND s.status = 'APPROVED' AND s."approvedAt" IS NOT NULL
        ) AS proj_approved_snap,
        EXISTS (
          SELECT 1 FROM public."UboqContractAuthority" ca
          WHERE ca."projectId" = p.id AND ca.status = 'APPROVED' AND ca."approvedAt" IS NOT NULL
        ) AS proj_approved_ca,
        EXISTS (
          SELECT 1 FROM public."AwardedBOQItem" ab
          WHERE ab."projectId" = p.id
        ) AS proj_awarded_items,
        EXISTS (
          SELECT 1 FROM public."ProjectUserAssignment" pua
          WHERE pua."projectId" = p.id AND pua."userId" = v_actor
            AND pg_catalog.upper(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
        ) AS has_assignment
      FROM public."UboqSourceDocument" d
      JOIN public."Project" p ON p.id = d."projectId"
      WHERE d."projectId" <> p_project
        AND d."sha256Hash" = p_sha256
        AND p."employerId" IS NOT DISTINCT FROM v_selected_employer_id
    LOOP
      v_fp := rec.meta -> 'documentOwnership';
      v_review_state := pg_catalog.upper(COALESCE(rec.meta ->> 'reviewState', ''));
      v_is_auth_doc := (
        rec.doc_approved_snap
        OR (
          v_review_state NOT IN ('PENDING_PROJECT_RELEVANCE_CONFIRMATION', 'UNVERIFIED_EXTRACTION_HOLD', 'REJECTED', 'SUPERSEDED')
          AND COALESCE((rec.meta ->> 'operationalProcessingHeld')::boolean, false) = false
          AND COALESCE((rec.meta ->> 'superseded')::boolean, false) = false
        )
      );
      IF v_is_auth_doc AND COALESCE((v_fp ->> 'isGenericTemplate')::boolean, false) = false THEN
        v_is_approved := (
          rec.doc_approved_snap OR rec.proj_approved_snap OR rec.proj_approved_ca
          OR (COALESCE(rec.proj_boq_locked, false) AND (rec.proj_awarded_items OR COALESCE(rec.proj_contract_amount, 0) > 0))
          OR (rec.proj_awarded_items AND COALESCE(rec.proj_contract_amount, 0) > 0)
        );
        IF v_is_approved THEN
          v_can_access := v_is_global OR rec.proj_manager_id = v_actor OR rec.has_assignment;
          RETURN pg_catalog.jsonb_build_object(
            'decision', 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE',
            'matchBasis', 'EXACT_SHA256',
            'canOpenExistingProject', v_can_access,
            'owningProjectId', CASE WHEN v_can_access THEN rec.proj_id ELSE NULL END,
            'scannedCount', 1
          );
        END IF;
      END IF;
    END LOOP;
    RETURN pg_catalog.jsonb_build_object(
      'decision', 'ALLOW_GENERIC_TEMPLATE',
      'scannedCount', 0
    );
  END IF;

  -- Complete scan across ALL cross-project documents in the applicable organizational scope (zero 200-doc cap!)
  FOR rec IN
    SELECT
      d.id AS doc_id,
      d."projectId" AS proj_id,
      d."sha256Hash" AS doc_sha256,
      d."documentRole" AS doc_role,
      d."metadataJson"::jsonb AS meta,
      p."contractNumber" AS proj_contract_number,
      p."contractAmount" AS proj_contract_amount,
      p."boqLocked" AS proj_boq_locked,
      p."managerId" AS proj_manager_id,
      EXISTS (
        SELECT 1 FROM public."UboqOperationalSnapshot" s
        WHERE s."sourceDocumentId" = d.id AND s.status = 'APPROVED' AND s."approvedAt" IS NOT NULL
      ) AS doc_approved_snap,
      EXISTS (
        SELECT 1 FROM public."UboqOperationalSnapshot" s
        WHERE s."projectId" = p.id AND s.status = 'APPROVED' AND s."approvedAt" IS NOT NULL
      ) AS proj_approved_snap,
      EXISTS (
        SELECT 1 FROM public."UboqContractAuthority" ca
        WHERE ca."projectId" = p.id AND ca.status = 'APPROVED' AND ca."approvedAt" IS NOT NULL
      ) AS proj_approved_ca,
      EXISTS (
        SELECT 1 FROM public."AwardedBOQItem" ab
        WHERE ab."projectId" = p.id
      ) AS proj_awarded_items,
      EXISTS (
        SELECT 1 FROM public."ProjectUserAssignment" pua
        WHERE pua."projectId" = p.id AND pua."userId" = v_actor
          AND pg_catalog.upper(COALESCE(pua."assignmentStatus", '')) = 'ACTIVE'
      ) AS has_assignment
    FROM public."UboqSourceDocument" d
    JOIN public."Project" p ON p.id = d."projectId"
    WHERE d."projectId" <> p_project
      AND p."employerId" IS NOT DISTINCT FROM v_selected_employer_id
  LOOP
    v_scanned := v_scanned + 1;
    v_fp := rec.meta -> 'documentOwnership';
    v_ce_fields := rec.meta -> 'contractExtraction' -> 'fields';
    v_review_state := pg_catalog.upper(COALESCE(rec.meta ->> 'reviewState', ''));
    v_is_auth_doc := (
      rec.doc_approved_snap
      OR (
        v_review_state NOT IN ('PENDING_PROJECT_RELEVANCE_CONFIRMATION', 'UNVERIFIED_EXTRACTION_HOLD', 'REJECTED', 'SUPERSEDED')
        AND COALESCE((rec.meta ->> 'operationalProcessingHeld')::boolean, false) = false
        AND COALESCE((rec.meta ->> 'superseded')::boolean, false) = false
      )
    );
    v_is_approved := (
      rec.doc_approved_snap
      OR rec.proj_approved_snap
      OR rec.proj_approved_ca
      OR (COALESCE(rec.proj_boq_locked, false) AND (rec.proj_awarded_items OR COALESCE(rec.proj_contract_amount, 0) > 0))
      OR (rec.proj_awarded_items AND COALESCE(rec.proj_contract_amount, 0) > 0)
    );
    v_can_access := v_is_global OR rec.proj_manager_id = v_actor OR rec.has_assignment;

    v_rec_boq_hash := NULLIF(COALESCE(v_fp ->> 'boqStructureHash', ''), '');
    v_rec_contract_hash := NULLIF(COALESCE(v_fp ->> 'contractIdentityHash', ''), '');
    v_rec_text_hash := NULLIF(COALESCE(v_fp ->> 'normalizedTextHash', ''), '');

    -- Build normalized meaningful contract references from Project + legacy contractExtraction + documentOwnership
    v_legacy_refs := ARRAY[]::text[];
    FOREACH v_legacy_ref_candidate IN ARRAY ARRAY[
      rec.proj_contract_number,
      v_ce_fields -> 'contractReference' ->> 'value',
      v_ce_fields -> 'projectReference' ->> 'value',
      v_ce_fields -> 'noticeOfAwardRef' ->> 'value',
      v_ce_fields -> 'noticeToProceedRef' ->> 'value'
    ] LOOP
      v_legacy_ref_candidate := pg_catalog.regexp_replace(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_legacy_ref_candidate, ''))), '[^A-Z0-9]', '', 'g');
      IF pg_catalog.length(v_legacy_ref_candidate) >= 4
         AND pg_catalog.lower(v_legacy_ref_candidate) NOT IN ('0','00','000','001','1','na','tbd','none','test','draft','temp','sample')
         AND (v_legacy_ref_candidate ~ '[A-Z]' OR pg_catalog.length(v_legacy_ref_candidate) >= 5) THEN
        v_legacy_refs := pg_catalog.array_append(v_legacy_refs, v_legacy_ref_candidate);
      END IF;
    END LOOP;

    -- 1. Exact SHA-256 cross-project match
    IF rec.doc_sha256 = p_sha256 THEN
      IF v_is_approved AND v_is_auth_doc THEN
        RETURN pg_catalog.jsonb_build_object(
          'decision', 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE',
          'matchBasis', 'EXACT_SHA256',
          'canOpenExistingProject', v_can_access,
          'owningProjectId', CASE WHEN v_can_access THEN rec.proj_id ELSE NULL END,
          'scannedCount', v_scanned
        );
      ELSE
        v_hold_reason := COALESCE(v_hold_reason, 'An identical file is already attached to another provisional project; ownership must be verified before import.');
      END IF;
    END IF;

    -- 2. Canonical BOQ structure match (renamed / column-reordered / reformatted)
    IF p_boq_hash IS NOT NULL AND v_rec_boq_hash IS NOT NULL AND v_rec_boq_hash = p_boq_hash THEN
      IF v_is_approved AND v_is_auth_doc THEN
        RETURN pg_catalog.jsonb_build_object(
          'decision', 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE',
          'matchBasis', 'CANONICAL_BOQ_CONTENT',
          'canOpenExistingProject', v_can_access,
          'owningProjectId', CASE WHEN v_can_access THEN rec.proj_id ELSE NULL END,
          'scannedCount', v_scanned
        );
      ELSE
        v_hold_reason := COALESCE(v_hold_reason, 'Substantially equivalent BOQ data already exists in another provisional project; verify ownership before import.');
      END IF;
    END IF;

    -- 3. Canonical contract identity match (cross-format PDF <-> JPEG/OCR)
    IF p_contract_hash IS NOT NULL AND v_rec_contract_hash IS NOT NULL AND v_rec_contract_hash = p_contract_hash THEN
      IF v_is_approved AND v_is_auth_doc THEN
        RETURN pg_catalog.jsonb_build_object(
          'decision', 'HARD_BLOCK_CROSS_PROJECT_DUPLICATE',
          'matchBasis', 'CANONICAL_CONTRACT_CONTENT',
          'canOpenExistingProject', v_can_access,
          'owningProjectId', CASE WHEN v_can_access THEN rec.proj_id ELSE NULL END,
          'scannedCount', v_scanned
        );
      ELSE
        v_hold_reason := COALESCE(v_hold_reason, 'Substantially equivalent contract evidence already exists in another provisional project; verify ownership before import.');
      END IF;
    END IF;

    -- 4. Foreign contract reference match (covers BOTH fingerprinted AND legacy contractExtraction/Project refs!)
    IF v_incoming_has_refs THEN
      FOREACH v_ref IN ARRAY p_contract_refs LOOP
        IF (v_ref = ANY(v_legacy_refs))
           OR (v_fp ? 'contractRefs' AND v_fp -> 'contractRefs' @> pg_catalog.to_jsonb(v_ref)) THEN
          IF v_is_approved AND v_is_auth_doc THEN
            RETURN pg_catalog.jsonb_build_object(
              'decision', 'HARD_BLOCK_FOREIGN_CONTRACT_IDENTITY',
              'matchBasis', 'FOREIGN_CONTRACT_REF',
              'canOpenExistingProject', v_can_access,
              'owningProjectId', CASE WHEN v_can_access THEN rec.proj_id ELSE NULL END,
              'scannedCount', v_scanned
            );
          ELSE
            v_hold_reason := COALESCE(v_hold_reason, 'Document references a contract identifier already linked to another provisional project.');
          END IF;
        END IF;
      END LOOP;
    END IF;

    -- 5. Normalized text match
    IF p_text_hash IS NOT NULL AND v_rec_text_hash IS NOT NULL AND v_rec_text_hash = p_text_hash THEN
      v_hold_reason := COALESCE(v_hold_reason, 'Document text closely matches a file in another project without confirmed separate contract identity.');
    END IF;

    -- 6. Checks 4 & 5: Legacy approved document protection WITHOUT falsely holding verifiably distinct unrelated projects
    v_legacy_missing := (v_fp IS NULL OR (v_rec_boq_hash IS NULL AND v_rec_contract_hash IS NULL AND v_rec_text_hash IS NULL));
    IF v_is_approved AND v_is_auth_doc AND v_legacy_missing THEN
      -- If BOTH sides carry verified meaningful contract refs and zero overlap (already checked in #4), they are verifiably distinct!
      v_legacy_distinct_by_ref := (v_incoming_has_refs AND pg_catalog.array_length(v_legacy_refs, 1) > 0);

      IF NOT v_legacy_distinct_by_ref THEN
        IF p_boq_hash IS NOT NULL AND rec.doc_role = 'CONTRACT_BOQ' THEN
          BEGIN
            v_legacy_total := COALESCE(
              (rec.meta -> 'awardedBoqVerification' ->> 'recalculatedTotal')::numeric,
              CASE WHEN COALESCE(rec.proj_contract_amount, 0) > 0 THEN rec.proj_contract_amount::numeric ELSE NULL END
            );
          EXCEPTION WHEN OTHERS THEN
            v_legacy_total := NULL;
          END;
          -- Hold ONLY when legacy total is unknown or matches incoming total within 0.01
          IF v_legacy_total IS NULL OR p_recalculated_total IS NULL OR pg_catalog.abs(v_legacy_total - p_recalculated_total) <= 0.01 THEN
            v_hold_reason := COALESCE(v_hold_reason, 'An existing approved project BOQ lacks stored ownership fingerprint metadata and requires verification before import.');
          END IF;
        ELSIF p_contract_hash IS NOT NULL AND rec.doc_role = p_role THEN
          BEGIN
            v_legacy_total := COALESCE(
              (v_ce_fields -> 'awardedAmount' ->> 'value')::numeric,
              CASE WHEN COALESCE(rec.proj_contract_amount, 0) > 0 THEN rec.proj_contract_amount::numeric ELSE NULL END
            );
          EXCEPTION WHEN OTHERS THEN
            v_legacy_total := NULL;
          END;
          -- Hold ONLY when legacy contract cannot be verified distinct by contract ref OR contract amount
          IF v_legacy_total IS NULL OR p_recalculated_total IS NULL OR pg_catalog.abs(v_legacy_total - p_recalculated_total) <= 0.01 THEN
            v_hold_reason := COALESCE(v_hold_reason, 'An existing approved contract document lacks stored ownership fingerprint metadata and requires verification before import.');
          END IF;
        END IF;
      END IF;
    END IF;
  END LOOP;

  IF v_hold_reason IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'decision', 'HOLD_UNCERTAIN_OWNERSHIP',
      'reason', v_hold_reason,
      'scannedCount', v_scanned
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'decision', 'ALLOW_NEW_OWNERSHIP',
    'scannedCount', v_scanned
  );
END;
$$;

ALTER FUNCTION public.phase9_check_project_identity_scope(text,text,text,text,text,text)
  OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_check_project_identity_scope(text,text,text,text,text,text)
  FROM PUBLIC, oserp_legacy_app, oserp_maint_cleanup_role;
GRANT EXECUTE ON FUNCTION public.phase9_check_project_identity_scope(text,text,text,text,text,text)
  TO oserp_compat_app;

ALTER FUNCTION public.phase9_check_document_ownership_scope(text,text,text,text,text,text,text[],numeric,integer,boolean)
  OWNER TO oserp_migrations_owner;
REVOKE ALL ON FUNCTION public.phase9_check_document_ownership_scope(text,text,text,text,text,text,text[],numeric,integer,boolean)
  FROM PUBLIC, oserp_legacy_app, oserp_maint_cleanup_role;
GRANT EXECUTE ON FUNCTION public.phase9_check_document_ownership_scope(text,text,text,text,text,text,text[],numeric,integer,boolean)
  TO oserp_compat_app;
