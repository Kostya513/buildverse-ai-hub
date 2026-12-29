-- Contract-signing is distinct from accepting a purchase order or administering supplier banking.
-- It remains high-impact and therefore requires the existing independent two-person approval.
ALTER TABLE buildverse_supplier_representative_authorities
  DROP CONSTRAINT buildverse_supplier_representative_authorities_authority_scope_check;
ALTER TABLE buildverse_supplier_representative_authorities
  ADD CONSTRAINT buildverse_supplier_representative_authorities_authority_scope_check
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
