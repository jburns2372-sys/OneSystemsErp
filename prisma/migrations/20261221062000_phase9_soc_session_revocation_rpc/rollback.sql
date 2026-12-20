-- Exact Rollback for Migration #49 (20261221062000_phase9_soc_session_revocation_rpc)
DROP FUNCTION IF EXISTS public.phase9_soc_revoke_user_sessions(text, text);
