/**
 * Migrations the deployed app expects to find applied (api/keepalive.ts compares this with the
 * database's ledger). Generated: run `node scripts/check-migrations.mjs --write`. CI fails if it
 * does not match supabase/migrations/.
 */
export const EXPECTED_MIGRATIONS: readonly string[] = [
  "20261116120000_app_release_policy",
  "20261116150000_migration_ledger",
  "20261116160000_app_error_reports",
  "20261117090000_api_traffic",
  "20261119120000_admin_marketplace_stats",
  "20261124090000_revoke_anon_sensitive_grants",
  "20261124100000_drop_cleared_backup_schema",
  "20261124110000_drop_market_archive",
  "20261124130000_cron_urls_from_vault",
  "20261124150000_fk_indexes_and_policy_initplan",
  "20261124160000_policy_roles_and_duplicates",
  "20261124170000_drop_ficium_admin_sync_role",
  "20261125100000_audit_logs_append_only",
  "20261126090000_pg_trgm_schema_and_storage_policy",
  "20261126110000_drop_broken_institution_audit_policy",
  "20261201180000_admin_outbox_cf_access",
  "20261202150000_app_db_jobs_cf_access",
  "20261202170000_declare_missing_foreign_keys",
  "20261202190000_internal_actions_url",
  "20261203100000_ci_readonly_role",
  "20261203140000_ci_readonly_platform_reads",
  "20261211100000_rls_helpers_private_schema",
  "20261211101000_pg_net_out_of_public",
  "20261214100000_fico_consume_message_closed",
  "20261216120000_named_or_anonymous_bids",
  "20261217200000_kyc_field_rules_and_vault_copies",
  "20261218080000_kyc_vault_pending",
  "20261218190000_app_settings",
  "20261218210000_baseline_parity",
  "20261218220000_drop_dead_fico_and_flags",
  "20261218230000_close_account_without_fico",
  "20261218240000_app_settings_more",
];
