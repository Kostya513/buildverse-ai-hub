-- Immutable lineage metadata for supplier commercial-offer revisions.
-- Root offers self-identify; successor offers reference the exact prior offer.
ALTER TABLE buildverse_market_offers
  ADD COLUMN revision_root_offer_id TEXT,
  ADD COLUMN revision_of_offer_id TEXT,
  ADD COLUMN revision_number INTEGER,
  ADD COLUMN revision_reason TEXT;

UPDATE buildverse_market_offers
   SET revision_root_offer_id=id,
       revision_number=1
 WHERE revision_root_offer_id IS NULL;

ALTER TABLE buildverse_market_offers
  ALTER COLUMN revision_root_offer_id SET NOT NULL,
  ALTER COLUMN revision_number SET NOT NULL,
  ALTER COLUMN revision_number SET DEFAULT 1,
  ADD CONSTRAINT buildverse_market_offers_supplier_id_id_key UNIQUE (supplier_id,id),
  ADD CONSTRAINT buildverse_market_offers_revision_root_fk
    FOREIGN KEY (supplier_id,revision_root_offer_id)
    REFERENCES buildverse_market_offers(supplier_id,id),
  ADD CONSTRAINT buildverse_market_offers_revision_parent_fk
    FOREIGN KEY (supplier_id,revision_of_offer_id)
    REFERENCES buildverse_market_offers(supplier_id,id),
  ADD CONSTRAINT buildverse_market_offers_revision_shape_check CHECK (
    (revision_of_offer_id IS NULL AND revision_root_offer_id=id
      AND revision_number=1 AND revision_reason IS NULL)
    OR
    (revision_of_offer_id IS NOT NULL AND revision_root_offer_id<>id
      AND revision_number>1 AND length(trim(revision_reason)) BETWEEN 1 AND 1000)
  );

CREATE INDEX buildverse_market_offers_revision_history_idx
  ON buildverse_market_offers(supplier_id,revision_root_offer_id,revision_number DESC);

CREATE UNIQUE INDEX buildverse_market_offers_one_draft_successor_idx
  ON buildverse_market_offers(supplier_id,revision_of_offer_id)
  WHERE revision_of_offer_id IS NOT NULL AND publication_status='draft';

CREATE FUNCTION buildverse_guard_market_offer_revision_lineage()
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

CREATE TRIGGER buildverse_market_offer_revision_lineage_guard
  BEFORE INSERT OR UPDATE OF revision_root_offer_id,revision_of_offer_id,revision_number,revision_reason
  ON buildverse_market_offers
  FOR EACH ROW EXECUTE FUNCTION buildverse_guard_market_offer_revision_lineage();

COMMENT ON COLUMN buildverse_market_offers.revision_root_offer_id IS
  'Root offer identifier for immutable supplier commercial-offer revision lineage.';
COMMENT ON COLUMN buildverse_market_offers.revision_of_offer_id IS
  'Immediate predecessor offer; a successor is a separate immutable commercial snapshot.';
COMMENT ON COLUMN buildverse_market_offers.revision_number IS
  'Monotonic revision number within the supplier/product offer lineage.';
COMMENT ON COLUMN buildverse_market_offers.revision_reason IS
  'Supplier-provided reason for creating this immutable successor revision.';
