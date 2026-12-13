-- Rollback for 20261214030000_phase9_operational_modules_scoped_rls_and_grants
-- Revokes runtime grants first, then removes added policies and helper functions cleanly.

DO $rb$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'PettyCashExpense','PettyCashReplenishment','BackCharge',
    'EquipmentDeployment','EquipmentUtilization','FleetTrip','Geofence','ProjectCamera',
    'EvidenceFile','ProjectAccomplishmentFile','ProjectAccomplishmentFileVersion','ProjectAccomplishmentAIFinding',
    'AccomplishmentRecord','ProjectBOQVersion','BOQExtractedItem','BOQExtractedSection',
    'UploadedWorkbookFile','WorkbookFormulaValidation','WorkbookTemplateValidation','WorkbookVersion',
    'ValueEngineeringRecord','OnlyOfficeSession',
    'AIDuplicatePhotoCheck','AIExecutiveQuery','AIGeneratedReport','AIGeneratedReportVersion',
    'AIValidationRun','AiAccessAuditLog','AiChatMessage','AiChatSession',
    'AiKnowledgeChunk','AiKnowledgeSource','AiRagEmbedding','ProjectValidationScore','ValidationEvidencePack',
    'PayrollDeduction','PayrollEarning','PaymentBatchRow','PaymentException',
    'DeductionLog','PayrollApproval','PayrollFundingRequest',
    'Allowance','DeductionLedger','PaymentFallbackRecommendation','WorkerDocument','AIWorkerValidationResult',
    'PayrollBankLedger','PaymentProvider','ReceivingBank',
    'Subcontractor','SubcontractorBOQItem',
    'Equipment','EquipmentAIValidation','EquipmentMaintenance','EquipmentTelemetry',
    'FleetAIReview','FleetEvent','HikvisionDevice','LiveCameraSnapshot','VideoEvidence',
    'ExecutiveDashboardPreference','ChatbotFeedback',
    'AIHumanReview','AIValidationEvidence','AIValidationFinding','AIValidationResult',
    'AiComparisonMap','AiIndexingJob','AiKnowledgeMap','AiRagKeywordRegistry','AiRagNoiseExclusion',
    'AiRagSchemaMap','AiRegistryCleanupReport','AiSystemEnumRegistry','AiUiActionRegistry'
  ];
  v_pol record;
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM oserp_compat_app', v_tbl);
    FOR v_pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tbl LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_tbl);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I NO FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', v_tbl);
  END LOOP;
END
$rb$;

DROP FUNCTION IF EXISTS public.uboq_actor_has_operational_write_role(text[]);
DROP FUNCTION IF EXISTS public.uboq_actor_has_verified_session();
