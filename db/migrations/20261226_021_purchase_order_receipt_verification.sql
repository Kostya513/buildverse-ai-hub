-- A message ID alone is not proof of a supplier-issued receipt.
ALTER TABLE buildverse_purchase_order_dispatch_outbox
  ADD COLUMN IF NOT EXISTS provider_identity TEXT NULL,
  ADD COLUMN IF NOT EXISTS verification_method TEXT NULL,
  ADD COLUMN IF NOT EXISTS evidence_reference TEXT NULL,
  ADD COLUMN IF NOT EXISTS receipt_verified_at TIMESTAMPTZ NULL;

WITH legacy AS (
  UPDATE buildverse_purchase_order_dispatch_outbox
     SET state='delivery_unknown',provider_message_id=NULL,delivered_at=NULL,
         last_error_code='LEGACY_RECEIPT_NOT_VERIFIED',updated_at=now()
   WHERE state='delivered'
     AND (provider_identity IS NULL OR verification_method IS NULL OR evidence_reference IS NULL OR receipt_verified_at IS NULL)
   RETURNING dispatch_id,project_id,requested_by
)
INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
SELECT requested_by,project_id,'market.purchase_order.delivery_unknown','purchase_order_dispatch',dispatch_id,
       jsonb_build_object('errorCode','LEGACY_RECEIPT_NOT_VERIFIED','automaticRetryBlocked',true)
  FROM legacy;

ALTER TABLE buildverse_purchase_order_dispatch_outbox
  ADD CONSTRAINT buildverse_purchase_order_dispatch_verified_receipt_check
  CHECK (state <> 'delivered' OR (
    provider_message_id IS NOT NULL AND delivered_at IS NOT NULL AND
    provider_identity IS NOT NULL AND length(trim(provider_identity))>0 AND
    verification_method IS NOT NULL AND length(trim(verification_method))>0 AND
    evidence_reference IS NOT NULL AND length(trim(evidence_reference))>0 AND
    receipt_verified_at IS NOT NULL AND receipt_verified_at>=delivered_at
  ));
