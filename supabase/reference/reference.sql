-- Rows every App DB needs before it can work. The baseline holds structure only, so rows added by hand or by a
-- migration it covers are not in it; until 23 Dec 2026 these existed on live and nowhere else.
-- Settings only: no client, request or bank.
--
-- scripts/app_schema_baseline.py loads this after the last migration. Rows already there are kept, so loading it
-- twice changes nothing. Live is changed in the admin site, never here.

-- The ready-made questions and answers in the chat. Without them no ready-made message can be sent.
INSERT INTO public.request_message_template (code, sender_type, label, body_template, sort_order, params_schema)
SELECT code, sender_type, label, body_template, sort_order, params_schema
  FROM jsonb_populate_recordset(NULL::public.request_message_template, $j$[
  {"code": "q.docs_required", "sender_type": "client", "label": "What documents will you need?", "body_template": "What documents will you need from me?", "sort_order": 10, "params_schema": {}},
  {"code": "q.processing_time", "sender_type": "client", "label": "How long does approval take?", "body_template": "How long does approval take?", "sort_order": 20, "params_schema": {}},
  {"code": "q.rate_negotiable", "sender_type": "client", "label": "Is this rate negotiable?", "body_template": "Is the offered rate negotiable?", "sort_order": 30, "params_schema": {}},
  {"code": "q.early_repayment", "sender_type": "client", "label": "Any early repayment penalty?", "body_template": "Is there a penalty for early repayment?", "sort_order": 40, "params_schema": {}},
  {"code": "q.fees_breakdown", "sender_type": "client", "label": "Can you break down the fees?", "body_template": "Can you break down the fees on this offer?", "sort_order": 50, "params_schema": {}},
  {"code": "q.disbursement", "sender_type": "client", "label": "How soon are funds disbursed?", "body_template": "How soon would funds be disbursed after approval?", "sort_order": 60, "params_schema": {}},
  {"code": "q.insurance", "sender_type": "client", "label": "Is insurance required?", "body_template": "Is insurance required for this facility?", "sort_order": 70, "params_schema": {}},
  {"code": "q.conditions", "sender_type": "client", "label": "Can you clarify the conditions?", "body_template": "Can you clarify the conditions attached to this offer?", "sort_order": 80, "params_schema": {}},
  {"code": "a.docs_list", "sender_type": "institution", "label": "List required documents", "body_template": "We will need the following: {documents}.", "sort_order": 10, "params_schema": {"documents": {"type": "string_list", "max_len": 60, "max_items": 12}}},
  {"code": "a.processing_days", "sender_type": "institution", "label": "State processing time", "body_template": "Approval typically takes {days} business days.", "sort_order": 20, "params_schema": {"days": {"max": 365, "min": 1, "type": "int"}}},
  {"code": "a.rate_final", "sender_type": "institution", "label": "Rate is final", "body_template": "The offered rate is final.", "sort_order": 30, "params_schema": {}},
  {"code": "a.rate_negotiable", "sender_type": "institution", "label": "Rate may improve", "body_template": "The rate may be improved subject to review.", "sort_order": 31, "params_schema": {}},
  {"code": "a.early_rep_none", "sender_type": "institution", "label": "No early repayment penalty", "body_template": "There is no penalty for early repayment.", "sort_order": 40, "params_schema": {}},
  {"code": "a.early_rep_fee", "sender_type": "institution", "label": "Early repayment fee applies", "body_template": "Early repayment carries a fee of {percent}% of the outstanding balance.", "sort_order": 41, "params_schema": {"percent": {"max": 100, "min": 0, "type": "decimal"}}},
  {"code": "a.fees_breakdown", "sender_type": "institution", "label": "Break down the fees", "body_template": "Fee breakdown: {fees}.", "sort_order": 50, "params_schema": {"fees": {"type": "label_amount_list", "max_items": 12}}},
  {"code": "a.disbursement_days", "sender_type": "institution", "label": "State disbursement time", "body_template": "Funds are disbursed within {days} business days of approval.", "sort_order": 60, "params_schema": {"days": {"max": 365, "min": 1, "type": "int"}}},
  {"code": "a.insurance_yes", "sender_type": "institution", "label": "Insurance required", "body_template": "Insurance is required for this facility.", "sort_order": 70, "params_schema": {}},
  {"code": "a.insurance_no", "sender_type": "institution", "label": "Insurance not required", "body_template": "Insurance is not required for this facility.", "sort_order": 71, "params_schema": {}},
  {"code": "a.conditions_note", "sender_type": "institution", "label": "Clarify a condition", "body_template": "Clarification on conditions: {note}.", "sort_order": 80, "params_schema": {"note": {"type": "enum", "values": ["salary_domiciliation", "guarantor_required", "collateral_valuation", "min_tenure", "employment_confirmation"]}}}
]$j$)
ON CONFLICT DO NOTHING;

-- The lowest app version allowed to run. The app ignores the policy unless both platforms are present.
INSERT INTO public.app_release_policy (platform, min_version, latest_version, store_url) VALUES
  ('ios',     '1.0.0', '1.0.0', ''),
  ('android', '1.0.0', '1.0.0', 'https://play.google.com/store/apps/details?id=net.ficium.app')
ON CONFLICT DO NOTHING;

-- Platform facts the admin site shows (the other settings come from migrations).
INSERT INTO admin.platform_config (key, value, value_type, description) VALUES
  ('platform.audit_retention_days', '2555',     'integer', 'Audit log retention in days (7 years for FSC)'),
  ('platform.country',              '"MU"',     'string',  'Primary operating country'),
  ('platform.currency',             '"MUR"',    'string',  'Default currency'),
  ('platform.kyc_required',         'true',     'boolean', 'KYC required before requests go live'),
  ('platform.maker_checker_on',     'true',     'boolean', 'Enforce maker-checker for all material actions'),
  ('platform.name',                 '"Ficium"', 'string',  'Platform display name')
ON CONFLICT (key) DO NOTHING;

-- The one row of identity checks, at the table's defaults: every check on. Live's own choices are not copied; an
-- admin decides per environment. guard_kyc_settings refuses every insert, so without this row no check could
-- ever be changed. The guard is off for this one insert only, inside the transaction, and only on an empty table.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.kyc_settings) THEN
    ALTER TABLE public.kyc_settings DISABLE TRIGGER trg_guard_kyc_settings;
    INSERT INTO public.kyc_settings (id) VALUES (1);
    ALTER TABLE public.kyc_settings ENABLE TRIGGER trg_guard_kyc_settings;
  END IF;
END $$;
