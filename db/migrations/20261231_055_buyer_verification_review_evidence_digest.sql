-- Bind both independent human reviews to the exact provider evidence digest.
ALTER TABLE buildverse_buyer_legal_verification_reviews
  ADD COLUMN evidence_sha256 CHAR(64) NOT NULL DEFAULT repeat('0',64)
  CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE buildverse_buyer_legal_verification_review_confirmations
  ADD COLUMN evidence_sha256 CHAR(64) NOT NULL DEFAULT repeat('0',64)
  CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE buildverse_buyer_legal_verification_review_audit_events
  ADD COLUMN evidence_sha256 CHAR(64) NOT NULL DEFAULT repeat('0',64)
  CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$');
