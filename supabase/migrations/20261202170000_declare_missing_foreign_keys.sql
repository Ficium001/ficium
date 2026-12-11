-- Declare the missing foreign keys, and say why the rest have none.
--
-- The December 2026 database review found 50 uuid *_id columns on the App DB with no foreign
-- key, including the core borrower ones: nothing stopped a request, a notification or a KYC
-- detail row pointing at a client that does not exist.
--
-- Same rule as the Portal DB (ficium-portal-api db/077, db/README.md "References"):
--   * a reference to a row in THIS database is a declared foreign key with ON DELETE written out;
--   * a reference to anything outside it (identity subjects, bank-side ids, integration contract
--     ids, admin DB events) is a plain uuid with a COMMENT saying what it is and why.
--
-- ON DELETE follows close_account() and the 7-year FIAMLA retention:
--   CASCADE   personal detail that only exists for its client (compliance_details,
--             employment_details, notifications), like client_dossier and kyc_submissions already.
--   RESTRICT  requests -> clients and bid_acceptances -> requests. These are financial records:
--             a purge after retain_until must remove them on purpose, never as a side effect.
--   Audit and access logs keep their subject as a plain uuid so they outlive it.
--
-- Checked on live before writing (2 Dec 2026): 0 orphan rows for all 5 keys; every referencing
-- column already has an index led by it.
--
-- compat: adds constraints and comments only; nothing is dropped, renamed or retyped. Installed
-- apps only ever write these columns with the signed-in client's own id.

BEGIN;

-- ---------------------------------------------------------------------------
-- A. In-database references
-- ---------------------------------------------------------------------------
ALTER TABLE public.requests           ADD CONSTRAINT requests_client_id_fkey           FOREIGN KEY (client_id)  REFERENCES public.clients (id)  ON DELETE RESTRICT;
ALTER TABLE public.bid_acceptances    ADD CONSTRAINT bid_acceptances_request_id_fkey   FOREIGN KEY (request_id) REFERENCES public.requests (id) ON DELETE RESTRICT;
ALTER TABLE public.compliance_details ADD CONSTRAINT compliance_details_user_id_fkey   FOREIGN KEY (user_id)    REFERENCES public.clients (id)  ON DELETE CASCADE;
ALTER TABLE public.employment_details ADD CONSTRAINT employment_details_user_id_fkey   FOREIGN KEY (user_id)    REFERENCES public.clients (id)  ON DELETE CASCADE;
ALTER TABLE public.notifications      ADD CONSTRAINT notifications_user_id_fkey        FOREIGN KEY (user_id)    REFERENCES public.clients (id)  ON DELETE CASCADE;

-- ---------------------------------------------------------------------------
-- B. Every other *_id uuid without a foreign key, by kind
-- ---------------------------------------------------------------------------
-- Bank side (Portal DB) — known here only by id
COMMENT ON COLUMN public.requests.accepted_bid_id          IS 'Bid id on the Portal DB (the accepted bid). Opaque: other database.';
COMMENT ON COLUMN public.bid_acceptances.bid_id            IS 'Bid id on the Portal DB. Opaque: other database.';
COMMENT ON COLUMN public.bid_acceptances.institution_id    IS 'Bank id on the Portal DB. Opaque: other database.';
COMMENT ON COLUMN public.request_decisions.institution_id  IS 'Bank id on the Portal DB. Opaque: other database.';

-- Identity subjects and audit/access logs (must outlive their subject)
COMMENT ON COLUMN public.request_messages.sender_id        IS 'Identity subject of the sender (borrower or bank user). Never shown to the other side. Opaque.';
COMMENT ON COLUMN public.client_vault_access_log.client_id IS 'Owner of the document accessed. Opaque on purpose: the access log is evidence and outlives the client.';
COMMENT ON COLUMN public.client_vault_access_log.actor_id  IS 'Identity subject who viewed or uploaded. Opaque: evidence outlives the actor.';
COMMENT ON COLUMN public.account_closures.client_id        IS 'Client whose account was closed. Opaque on purpose: the closure record proves the retention date and must outlive a later purge.';
COMMENT ON COLUMN public.audit_events.actor_id             IS 'Identity subject who acted. Opaque: audit outlives the actor.';
COMMENT ON COLUMN public.audit_events.resource_id          IS 'Id of the audited record; resource_type names its table. Opaque by design.';
COMMENT ON COLUMN public.audit_events.pending_action_id    IS 'Four-eyes action id from the admin DB. Opaque: other database.';
COMMENT ON COLUMN public.audit_logs.actor_id               IS 'Identity subject who acted. Opaque: the append-only audit log (write_audit, trg_audit_row_change) outlives the actor.';
COMMENT ON COLUMN public.audit_logs.resource_id            IS 'Id of the audited row; resource_type names its table. Opaque by design.';
COMMENT ON COLUMN public.audit_logs.institution_id         IS 'Bank id on the Portal DB, when the event concerns a bank. Opaque: other database.';

-- Dead columns: their tables (client_journeys, client_goals) were dropped in v2; always NULL
COMMENT ON COLUMN public.client_documents.journey_id       IS 'Dead: client_journeys was dropped in v2. Always NULL. To be removed (add-then-remove, see check-migrations.mjs).';
COMMENT ON COLUMN public.activity_events.goal_id           IS 'Dead: client_goals was dropped in v2. Always NULL. To be removed (add-then-remove, see check-migrations.mjs).';

-- Admin DB (Neon) publish path
COMMENT ON COLUMN admin.sync_state.last_event_id           IS 'Last admin DB outbox event applied here. Opaque: other database.';
COMMENT ON COLUMN admin.sync_log.event_id                  IS 'Admin DB outbox event id. Opaque: other database.';
COMMENT ON COLUMN admin.audit_events.actor_id              IS 'Dormant legacy table (admin audit lives in the Neon admin DB). Opaque.';
COMMENT ON COLUMN admin.audit_events.resource_id           IS 'Dormant legacy table (admin audit lives in the Neon admin DB). Opaque.';
COMMENT ON COLUMN admin.audit_events.institution_id        IS 'Dormant legacy table (admin audit lives in the Neon admin DB). Opaque.';

-- Integration contract (ficium-integration): ids as carried in contract messages. Inbox rows are
-- stored before they are applied, so they must not be rejected for a row that is not there yet.
COMMENT ON COLUMN integration.bid_shadow.bid_id                 IS 'Contract id of the bid (Portal DB). Opaque: integration boundary.';
COMMENT ON COLUMN integration.bid_shadow.request_id             IS 'Contract id of the request. Opaque: integration boundary.';
COMMENT ON COLUMN integration.identity_release.anon_borrower_id IS 'Pseudonymous borrower id (salted hash). Opaque by design.';
COMMENT ON COLUMN integration.identity_release.bid_id           IS 'Contract id of the accepted bid. Opaque: integration boundary.';
COMMENT ON COLUMN integration.identity_release.client_id        IS 'Client whose identity is released, as named in the contract. Opaque: integration boundary.';
COMMENT ON COLUMN integration.identity_release.institution_id   IS 'Bank id on the Portal DB. Opaque: other database.';
COMMENT ON COLUMN integration.identity_release.request_id       IS 'Contract id of the request. Opaque: integration boundary.';
COMMENT ON COLUMN integration.deal_documents.bid_id             IS 'Contract id of the bid. Opaque: integration boundary.';
COMMENT ON COLUMN integration.deal_documents.client_id          IS 'Client as named in the contract. Opaque: integration boundary.';
COMMENT ON COLUMN integration.deal_documents.pipeline_id        IS 'Deal id on the Portal DB. Opaque: other database.';
COMMENT ON COLUMN integration.deal_documents.request_id         IS 'Contract id of the request. Opaque: integration boundary.';
COMMENT ON COLUMN integration.document_submission.client_id     IS 'Client as named in the contract. Opaque: integration boundary.';
COMMENT ON COLUMN integration.document_submission.pipeline_id   IS 'Deal id on the Portal DB. Opaque: other database.';
COMMENT ON COLUMN integration.document_submission.requirement_id IS 'Contract id of the document requirement. Opaque: integration boundary.';
COMMENT ON COLUMN integration.document_submission.upload_id     IS 'Upload id as carried in the contract. Opaque: integration boundary.';
COMMENT ON COLUMN integration.deal_progress.bid_id              IS 'Contract id of the bid. Opaque: integration boundary.';
COMMENT ON COLUMN integration.deal_progress.client_id           IS 'Client as named in the contract. Opaque: integration boundary.';
COMMENT ON COLUMN integration.deal_progress.pipeline_id         IS 'Deal id on the Portal DB. Opaque: other database.';
COMMENT ON COLUMN integration.deal_progress.request_id          IS 'Contract id of the request. Opaque: integration boundary.';
COMMENT ON COLUMN integration.chat_refused.institution_id       IS 'Bank id on the Portal DB. Opaque: error log.';
COMMENT ON COLUMN integration.chat_refused.message_id           IS 'Contract id of the refused message. Opaque: error log.';
COMMENT ON COLUMN integration.chat_refused.request_id           IS 'Contract id of the request. Opaque: error log.';
COMMENT ON COLUMN integration.emit_error.request_id             IS 'Request whose event failed to emit. Opaque: error log outlives the request.';

SELECT admin.migration_applied('20261202170000_declare_missing_foreign_keys');

COMMIT;
