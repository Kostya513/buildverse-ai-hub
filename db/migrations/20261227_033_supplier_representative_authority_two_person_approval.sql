-- Durable two-person approval for high-impact supplier representative mandates.
CREATE TABLE buildverse_supplier_representative_authority_approvals (
  request_id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  authority_id TEXT NOT NULL UNIQUE,
  proposer_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  approver_user_id TEXT NULL REFERENCES buildverse_account_credentials(user_id),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','consumed','expired')),
  evidence_json JSONB NOT NULL,
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  proposal_idempotency_key TEXT NOT NULL CHECK (length(trim(proposal_idempotency_key)) BETWEEN 1 AND 128),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ NULL,
  decision_reason TEXT NULL,
  consumed_at TIMESTAMPTZ NULL,
  CHECK (expires_at > created_at),
  CHECK ((status IN ('approved','rejected','consumed')) = (approver_user_id IS NOT NULL)),
  CHECK (approver_user_id IS NULL OR approver_user_id <> proposer_user_id),
  UNIQUE(proposer_user_id,proposal_idempotency_key)
);
CREATE INDEX buildverse_supplier_authority_approval_pending_idx
  ON buildverse_supplier_representative_authority_approvals(supplier_id,created_at)
  WHERE status='pending';

CREATE TABLE buildverse_supplier_representative_authority_approval_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES buildverse_supplier_representative_authority_approvals(request_id),
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action IN ('approval.proposed','approval.approved','approval.rejected')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(actor_user_id,idempotency_key),
  UNIQUE(request_id,action)
);
