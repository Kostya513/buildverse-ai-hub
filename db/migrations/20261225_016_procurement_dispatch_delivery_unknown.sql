-- Quarantine ambiguous supplier delivery outcomes; never feed them back into automatic send retries.
ALTER TABLE buildverse_procurement_dispatch_outbox
  DROP CONSTRAINT IF EXISTS buildverse_procurement_dispatch_outbox_state_check;
ALTER TABLE buildverse_procurement_dispatch_outbox
  ADD CONSTRAINT buildverse_procurement_dispatch_outbox_state_check
  CHECK (state IN ('queued','processing','delivered','retryable_failed','permanent_failed','delivery_unknown'));

COMMENT ON COLUMN buildverse_procurement_dispatch_outbox.state IS
  'delivery_unknown means remote acceptance cannot be established; automated resend is prohibited pending reconciliation.';
