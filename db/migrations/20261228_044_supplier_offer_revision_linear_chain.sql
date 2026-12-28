-- Enforce one linear successor chain per supplier offer lineage.
-- Revision numbers are unique within a root lineage, and a predecessor may
-- never acquire a second successor after its first successor is created.
CREATE UNIQUE INDEX buildverse_market_offers_revision_number_unique
  ON buildverse_market_offers(supplier_id,revision_root_offer_id,revision_number);

CREATE OR REPLACE FUNCTION buildverse_guard_market_offer_revision_lineage()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_offer buildverse_market_offers%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' AND (
    OLD.revision_root_offer_id IS DISTINCT FROM NEW.revision_root_offer_id OR
    OLD.revision_of_offer_id IS DISTINCT FROM NEW.revision_of_offer_id OR
    OLD.revision_number IS DISTINCT FROM NEW.revision_number OR
    OLD.revision_reason IS DISTINCT FROM NEW.revision_reason
  ) THEN
    RAISE EXCEPTION 'Supplier offer revision lineage is immutable';
  END IF;

  IF NEW.revision_of_offer_id IS NULL THEN
    IF NEW.revision_root_offer_id IS NULL THEN
      NEW.revision_root_offer_id:=NEW.id;
    END IF;
    IF NEW.revision_number IS NULL THEN
      NEW.revision_number:=1;
    END IF;
    IF NEW.revision_root_offer_id<>NEW.id OR NEW.revision_number<>1 OR NEW.revision_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Root supplier offer must identify itself as revision one';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.revision_of_offer_id=NEW.id THEN
    RAISE EXCEPTION 'Supplier offer cannot be its own revision predecessor';
  END IF;

  SELECT * INTO parent_offer
    FROM buildverse_market_offers
   WHERE id=NEW.revision_of_offer_id
     AND supplier_id=NEW.supplier_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier offer revision predecessor not found for this supplier';
  END IF;
  IF parent_offer.product_id<>NEW.product_id THEN
    RAISE EXCEPTION 'Supplier offer revision must retain the canonical product';
  END IF;
  IF parent_offer.publication_status<>'withdrawn' THEN
    RAISE EXCEPTION 'Supplier offer predecessor must be withdrawn before successor creation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM buildverse_market_offers successor
     WHERE successor.supplier_id=NEW.supplier_id
       AND successor.revision_of_offer_id=parent_offer.id
  ) THEN
    RAISE EXCEPTION 'Supplier offer predecessor already has a successor; revisions must form a linear chain';
  END IF;
  IF NEW.revision_root_offer_id<>parent_offer.revision_root_offer_id
     OR NEW.revision_number<>parent_offer.revision_number+1 THEN
    RAISE EXCEPTION 'Supplier offer revision root or number does not follow predecessor';
  END IF;
  IF NEW.revision_reason IS NULL OR length(trim(NEW.revision_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Supplier offer revision reason is required';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON INDEX buildverse_market_offers_revision_number_unique IS
  'Prevents duplicate revision numbers and branching within a supplier offer lineage.';
