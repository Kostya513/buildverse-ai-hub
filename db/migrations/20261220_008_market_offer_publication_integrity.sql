-- Published commercial offers must have a bounded validity period and supplier-level verification.
-- Existing records that cannot meet the stronger publication standard are withdrawn, never silently promoted.
UPDATE buildverse_market_offers
SET publication_status='withdrawn', updated_at=now()
WHERE publication_status='published'
  AND (valid_until IS NULL OR verification_status NOT IN ('supplier_confirmed','transaction_verified'));

ALTER TABLE buildverse_market_offers
  ADD CONSTRAINT buildverse_market_published_offer_validity_check
  CHECK (publication_status <> 'published' OR valid_until IS NOT NULL);

ALTER TABLE buildverse_market_offers
  ADD CONSTRAINT buildverse_market_published_offer_verification_check
  CHECK (publication_status <> 'published' OR verification_status IN ('supplier_confirmed','transaction_verified'));

COMMENT ON CONSTRAINT buildverse_market_published_offer_validity_check ON buildverse_market_offers
  IS 'Published offers must expire at an explicit timestamp; indefinite commercial prices are prohibited.';
COMMENT ON CONSTRAINT buildverse_market_published_offer_verification_check ON buildverse_market_offers
  IS 'Published offers require supplier confirmation or transaction verification.';

-- A published offer's validity interval must be strictly positive.
UPDATE buildverse_market_offers
SET publication_status='withdrawn', updated_at=now()
WHERE publication_status='published'
  AND valid_until <= observed_at;

ALTER TABLE buildverse_market_offers
  ADD CONSTRAINT buildverse_market_published_offer_interval_check
  CHECK (publication_status <> 'published' OR valid_until > observed_at);

COMMENT ON CONSTRAINT buildverse_market_published_offer_interval_check ON buildverse_market_offers
  IS 'Published offer validity must end strictly after the source observation timestamp.';
