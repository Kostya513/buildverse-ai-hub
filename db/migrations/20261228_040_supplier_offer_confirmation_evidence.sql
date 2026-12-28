-- Bind supplier confirmation to a current authorized representative and an immutable offer snapshot.
ALTER TABLE buildverse_supplier_offer_audit_events
  DROP CONSTRAINT buildverse_supplier_offer_audit_events_action_check;
ALTER TABLE buildverse_supplier_offer_audit_events
  ADD CONSTRAINT buildverse_supplier_offer_audit_events_action_check
  CHECK (action IN ('supplier.offer.draft_created','supplier.offer.supplier_confirmed'));

CREATE TABLE buildverse_supplier_offer_confirmations (
  confirmation_id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  offer_id TEXT NOT NULL UNIQUE REFERENCES buildverse_market_offers(id),
  representative_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  identity_verification_id TEXT NOT NULL REFERENCES buildverse_supplier_representative_identity_verifications(verification_id),
  authority_id TEXT NOT NULL REFERENCES buildverse_supplier_representative_authorities(authority_id),
  supplier_legal_verification_id TEXT NOT NULL REFERENCES buildverse_supplier_legal_verifications(verification_id),
  confirmation_method TEXT NOT NULL CHECK (confirmation_method='authorized_supplier_representative_attestation'),
  offer_snapshot JSONB NOT NULL CHECK (jsonb_typeof(offer_snapshot)='object'),
  snapshot_sha256 CHAR(64) NOT NULL CHECK (snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  confirmed_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  CHECK (valid_until > confirmed_at)
);
CREATE INDEX buildverse_supplier_offer_confirmations_supplier_time_idx
  ON buildverse_supplier_offer_confirmations(supplier_id,confirmed_at DESC);
COMMENT ON TABLE buildverse_supplier_offer_confirmations IS
  'Point-in-time attestation by a currently authorized supplier representative. It proves who attested to which commercial snapshot, not independent truth of source data.';

CREATE FUNCTION buildverse_reject_supplier_offer_confirmation_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Supplier offer confirmation evidence is immutable';
END;
$$;
CREATE TRIGGER buildverse_supplier_offer_confirmation_immutable
  BEFORE UPDATE OR DELETE ON buildverse_supplier_offer_confirmations
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_supplier_offer_confirmation_mutation();

CREATE FUNCTION buildverse_guard_confirmed_market_offer_snapshot()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.verification_status IN ('supplier_confirmed','transaction_verified') AND (
    OLD.product_id IS DISTINCT FROM NEW.product_id OR
    OLD.source_type IS DISTINCT FROM NEW.source_type OR
    OLD.source_reference IS DISTINCT FROM NEW.source_reference OR
    OLD.observed_at IS DISTINCT FROM NEW.observed_at OR
    OLD.valid_until IS DISTINCT FROM NEW.valid_until OR
    OLD.price_minor IS DISTINCT FROM NEW.price_minor OR
    OLD.currency IS DISTINCT FROM NEW.currency OR
    OLD.unit IS DISTINCT FROM NEW.unit OR
    OLD.tax_rate_percent IS DISTINCT FROM NEW.tax_rate_percent OR
    OLD.tax_included IS DISTINCT FROM NEW.tax_included OR
    OLD.availability IS DISTINCT FROM NEW.availability OR
    OLD.lead_time_days IS DISTINCT FROM NEW.lead_time_days OR
    OLD.delivery_region IS DISTINCT FROM NEW.delivery_region OR
    OLD.delivery_terms IS DISTINCT FROM NEW.delivery_terms OR
    OLD.evidence_document_id IS DISTINCT FROM NEW.evidence_document_id OR
    OLD.evidence_sha256 IS DISTINCT FROM NEW.evidence_sha256 OR
    OLD.verification_status IS DISTINCT FROM NEW.verification_status
  ) THEN
    RAISE EXCEPTION 'Confirmed market offer commercial snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_market_offer_confirmed_snapshot_immutable
  BEFORE UPDATE ON buildverse_market_offers
  FOR EACH ROW EXECUTE FUNCTION buildverse_guard_confirmed_market_offer_snapshot();


-- A supplier-confirmed status is valid only when it points to current immutable evidence
-- for this exact offer and every field in that evidence matches the stored commercial row.
CREATE FUNCTION buildverse_require_supplier_offer_confirmation_evidence()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  confirmation_snapshot JSONB;
BEGIN
  IF NEW.verification_status <> 'supplier_confirmed' THEN
    RETURN NEW;
  END IF;

  SELECT c.offer_snapshot INTO confirmation_snapshot
    FROM buildverse_supplier_offer_confirmations c
   WHERE c.confirmation_id = NEW.evidence_document_id
     AND c.offer_id = NEW.id
     AND c.supplier_id = NEW.supplier_id
     AND c.snapshot_sha256 = NEW.evidence_sha256
     AND c.confirmation_method = 'authorized_supplier_representative_attestation'
     AND c.valid_until > statement_timestamp();

  IF confirmation_snapshot IS NULL THEN
    RAISE EXCEPTION 'Supplier-confirmed offer requires matching current immutable confirmation evidence';
  END IF;

  IF confirmation_snapshot->>'offerId' IS DISTINCT FROM NEW.id OR
     confirmation_snapshot->>'supplierId' IS DISTINCT FROM NEW.supplier_id OR
     confirmation_snapshot->>'productId' IS DISTINCT FROM NEW.product_id OR
     confirmation_snapshot->>'sourceType' IS DISTINCT FROM NEW.source_type OR
     confirmation_snapshot->>'sourceReference' IS DISTINCT FROM NEW.source_reference OR
     (confirmation_snapshot->>'observedAt')::timestamptz IS DISTINCT FROM NEW.observed_at OR
     (confirmation_snapshot->>'validUntil')::timestamptz IS DISTINCT FROM NEW.valid_until OR
     confirmation_snapshot->>'priceMinor' IS DISTINCT FROM NEW.price_minor::text OR
     confirmation_snapshot->>'currency' IS DISTINCT FROM trim(NEW.currency) OR
     confirmation_snapshot->>'unit' IS DISTINCT FROM trim(NEW.unit) OR
     (confirmation_snapshot->>'taxRatePercent')::numeric IS DISTINCT FROM NEW.tax_rate_percent OR
     (confirmation_snapshot->>'taxIncluded')::boolean IS DISTINCT FROM NEW.tax_included OR
     confirmation_snapshot->>'availability' IS DISTINCT FROM NEW.availability OR
     (confirmation_snapshot->>'leadTimeDays')::integer IS DISTINCT FROM NEW.lead_time_days OR
     confirmation_snapshot->>'deliveryRegion' IS DISTINCT FROM NEW.delivery_region OR
     confirmation_snapshot->>'deliveryTerms' IS DISTINCT FROM NEW.delivery_terms THEN
    RAISE EXCEPTION 'Supplier offer confirmation snapshot does not match commercial offer';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER buildverse_market_offer_confirmation_evidence_required
  BEFORE INSERT OR UPDATE OF verification_status, evidence_document_id, evidence_sha256,
    supplier_id, product_id, source_type, source_reference, observed_at, valid_until,
    price_minor, currency, unit, tax_rate_percent, tax_included, availability,
    lead_time_days, delivery_region, delivery_terms
  ON buildverse_market_offers
  FOR EACH ROW EXECUTE FUNCTION buildverse_require_supplier_offer_confirmation_evidence();
