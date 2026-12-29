-- Contract-signing is distinct from accepting a purchase order or administering supplier banking.
-- It remains high-impact and therefore requires the existing independent two-person approval.
DO $$
DECLARE
  existing_constraint RECORD;
BEGIN
  FOR existing_constraint IN
    SELECT con.conname
      FROM pg_constraint AS con
      JOIN pg_class AS rel ON rel.oid = con.conrelid
     WHERE rel.relname = 'buildverse_supplier_representative_authorities'
       AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) LIKE '%authority_scope%'
       AND pg_get_constraintdef(con.oid) LIKE '%purchase_order_acceptance%'
  LOOP
    EXECUTE format(
      'ALTER TABLE buildverse_supplier_representative_authorities DROP CONSTRAINT %I',
      existing_constraint.conname
    );
  END LOOP;
END
$$;

ALTER TABLE buildverse_supplier_representative_authorities
  ADD CONSTRAINT supplier_rep_authority_scope_allowed
  CHECK (authority_scope IN (
    'organization_admin',
    'catalogue_manage',
    'commercial_offers',
    'purchase_order_acceptance',
    'contract_signing',
    'banking_payment_admin'
  ));

COMMENT ON COLUMN buildverse_supplier_representative_authorities.authority_scope IS
  'Explicit supplier authority. contract_signing is separate from purchase_order_acceptance and requires independent two-person approval.';
