ALTER TABLE buildverse_supplier_offer_audit_events DROP CONSTRAINT buildverse_supplier_offer_audit_events_action_check;
ALTER TABLE buildverse_supplier_offer_audit_events ADD CONSTRAINT buildverse_supplier_offer_audit_events_action_check
CHECK (action IN ('supplier.offer.draft_created','supplier.offer.supplier_confirmed','supplier.offer.published','supplier.offer.withdrawn','supplier.offer.revision_created'));
