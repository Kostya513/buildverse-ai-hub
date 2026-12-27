-- Extend immutable supplier catalogue audit to cover draft edits.
ALTER TABLE buildverse_supplier_catalogue_audit_events
  DROP CONSTRAINT IF EXISTS buildverse_supplier_catalogue_audit_events_action_check;
ALTER TABLE buildverse_supplier_catalogue_audit_events
  ADD CONSTRAINT buildverse_supplier_catalogue_audit_events_action_check
  CHECK (action IN ('supplier.catalogue_entry.created','supplier.catalogue_entry.updated'));
