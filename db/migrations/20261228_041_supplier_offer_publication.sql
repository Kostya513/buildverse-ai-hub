-- Publication is a separate, audited transition after current supplier attestation.
ALTER TABLE buildverse_supplier_offer_audit_events
  DROP CONSTRAINT buildverse_supplier_offer_audit_events_action_check;
ALTER TABLE buildverse_supplier_offer_audit_events
  ADD CONSTRAINT buildverse_supplier_offer_audit_events_action_check
  CHECK (action IN ('supplier.offer.draft_created','supplier.offer.supplier_confirmed','supplier.offer.published'));

CREATE FUNCTION buildverse_require_current_supplier_offer_publication()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.publication_status='published' AND NEW.publication_status<>'withdrawn' THEN
    RAISE EXCEPTION 'Published supplier offers may only transition to withdrawn';
  END IF;
  IF NEW.publication_status<>'published' THEN RETURN NEW; END IF;
  IF NEW.verification_status<>'supplier_confirmed' OR NEW.revoked_at IS NOT NULL
     OR NEW.observed_at>statement_timestamp() OR NEW.valid_until<=statement_timestamp() THEN
    RAISE EXCEPTION 'Supplier offer publication requires a current confirmed commercial offer';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM buildverse_market_products p
    JOIN buildverse_supplier_catalogue_entries e ON e.product_id=p.id
      AND e.supplier_id=NEW.supplier_id AND e.catalogue_status='published'
    JOIN buildverse_market_suppliers s ON s.id=NEW.supplier_id AND s.verification_status='verified'
    JOIN buildverse_supplier_legal_verifications l ON l.verification_id=s.legal_verification_id
      AND l.supplier_id=s.id AND l.result='verified' AND l.revoked_at IS NULL
      AND l.source_system=s.legal_verification_source
      AND l.checked_at=s.legal_verification_checked_at
      AND l.valid_until=s.legal_verification_valid_until
      AND l.checked_at<=statement_timestamp() AND l.valid_until>statement_timestamp()
    WHERE p.id=NEW.product_id AND p.publication_status='published'
      AND s.legal_verification_result='verified'
  ) THEN
    RAISE EXCEPTION 'Supplier offer publication requires a current published product and verified supplier';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM buildverse_supplier_offer_confirmations c
    JOIN buildverse_supplier_representative_identity_verifications i
      ON i.verification_id=c.identity_verification_id AND i.user_id=c.representative_user_id
      AND i.result='verified' AND i.revoked_at IS NULL
      AND i.checked_at<=statement_timestamp() AND i.valid_until>statement_timestamp()
    JOIN buildverse_supplier_representative_authorities a
      ON a.authority_id=c.authority_id AND a.supplier_id=c.supplier_id
      AND a.representative_user_id=c.representative_user_id AND a.result='verified'
      AND a.revoked_at IS NULL AND a.authority_scope IN ('commercial_offers','organization_admin')
      AND a.effective_at<=statement_timestamp() AND a.checked_at<=statement_timestamp()
      AND a.valid_until>statement_timestamp()
    JOIN buildverse_supplier_legal_verifications l
      ON l.verification_id=c.supplier_legal_verification_id AND l.supplier_id=c.supplier_id
      AND l.result='verified' AND l.revoked_at IS NULL
      AND l.checked_at<=statement_timestamp() AND l.valid_until>statement_timestamp()
    JOIN buildverse_market_suppliers s ON s.id=c.supplier_id
      AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified'
      AND s.legal_verification_source=l.source_system
      AND s.legal_verification_checked_at=l.checked_at
      AND s.legal_verification_valid_until=l.valid_until
    WHERE c.offer_id=NEW.id AND c.supplier_id=NEW.supplier_id
      AND c.confirmation_id=NEW.evidence_document_id AND c.snapshot_sha256=NEW.evidence_sha256
      AND c.confirmation_method='authorized_supplier_representative_attestation'
      AND c.valid_until>statement_timestamp()
  ) THEN
    RAISE EXCEPTION 'Supplier offer publication requires current immutable representative confirmation evidence';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_market_offer_publication_guard
  BEFORE INSERT OR UPDATE OF publication_status ON buildverse_market_offers
  FOR EACH ROW EXECUTE FUNCTION buildverse_require_current_supplier_offer_publication();
COMMENT ON FUNCTION buildverse_require_current_supplier_offer_publication() IS
  'Prevents publication without current supplier attestation, legal proof, published canonical product and published supplier catalogue entry.';
