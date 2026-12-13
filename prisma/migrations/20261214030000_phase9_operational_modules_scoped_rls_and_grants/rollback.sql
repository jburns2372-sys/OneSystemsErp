-- Rollback for 20261214030000_phase9_operational_modules_scoped_rls_and_grants
-- Revokes runtime grants first (both oserp_compat_app and guarded oserp_preview_runtime_app),
-- then drops explicitly named policies added by this migration only (preserves any pre-existing grants/policies).

DO $rb$
DECLARE
  v_tbl text;
  v_pol text;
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
  v_policy_names text[] := ARRAY[
    'rls_permissive_app_access',
    'rls_restrictive_tenant_scope',
    'rls_restrictive_petty_cash_expense',
    'rls_restrictive_nullable_tenant_scope',
    'rls_restrictive_petty_cash_replenishment',
    'rls_restrictive_acc_file_version',
    'rls_restrictive_acc_record',
    'rls_restrictive_ai_report_ver',
    'rls_restrictive_payroll_child',
    'rls_restrictive_payment_exception',
    'rls_restrictive_payroll_period_child',
    'rls_restrictive_worker_child',
    'rls_restrictive_payroll_bank_ledger',
    'rls_restrictive_finance_ref',
    'rls_restrictive_hikvision_restricted',
    'rls_restrictive_ops_select',
    'rls_restrictive_ops_write',
    'rls_restrictive_ops_update',
    'rls_restrictive_user_self',
    'rls_restrictive_ai_val_scope',
    'rls_restrictive_ai_select',
    'rls_restrictive_ai_write',
    'rls_restrictive_ai_update'
  ];
  v_has_preview boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oserp_preview_runtime_app');
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM oserp_compat_app', v_tbl);
    IF v_has_preview THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM oserp_preview_runtime_app', v_tbl);
    END IF;
    FOREACH v_pol IN ARRAY v_policy_names LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol, v_tbl);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I NO FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', v_tbl);
  END LOOP;
END
$rb$;

DROP FUNCTION IF EXISTS public.uboq_actor_has_operational_write_role(text[]);
DROP FUNCTION IF EXISTS public.uboq_actor_has_verified_session();
