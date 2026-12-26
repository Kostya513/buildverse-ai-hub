ALTER TABLE buildverse_market_suppliers ADD COLUMN registration_number TEXT NULL CHECK(registration_number IS NULL OR length(trim(registration_number)) BETWEEN 1 AND 120);
CREATE UNIQUE INDEX buildverse_market_supplier_legal_identity_idx ON buildverse_market_suppliers(country_code,registration_number) WHERE registration_number IS NOT NULL;
ALTER TABLE buildverse_supplier_onboarding_audit_events DROP CONSTRAINT buildverse_supplier_onboarding_audit_events_action_check,
 ADD CONSTRAINT buildverse_supplier_onboarding_audit_action_check CHECK(action IN ('application.submitted','application.approved','application.rejected'));
ALTER TABLE buildverse_supplier_onboarding_audit_events ADD COLUMN idempotency_key TEXT NULL,ADD COLUMN payload_sha256 CHAR(64) NULL;
UPDATE buildverse_supplier_onboarding_audit_events SET idempotency_key='legacy:'||event_id::text,payload_sha256=repeat('0',64) WHERE idempotency_key IS NULL OR payload_sha256 IS NULL;
ALTER TABLE buildverse_supplier_onboarding_audit_events ALTER COLUMN idempotency_key SET NOT NULL,ALTER COLUMN payload_sha256 SET NOT NULL,
 ADD CONSTRAINT buildverse_supplier_onboarding_audit_idempotency_key_check CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 128),
 ADD CONSTRAINT buildverse_supplier_onboarding_audit_payload_hash_check CHECK(payload_sha256 ~ '^[a-f0-9]{64}$');
CREATE UNIQUE INDEX buildverse_supplier_onboarding_audit_actor_idempotency_idx ON buildverse_supplier_onboarding_audit_events(actor_user_id,idempotency_key);
COMMENT ON COLUMN buildverse_market_suppliers.registration_number IS 'Registration identifier from an approved application; verification_status remains pending until independently verified.';
