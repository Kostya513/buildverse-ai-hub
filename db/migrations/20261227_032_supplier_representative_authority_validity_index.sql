-- Expired mandates must not block a replacement mandate for the same scope.
-- The repository serializes grants on the supplier row and rejects overlapping
-- unrevoked verified mandates whose validity extends beyond the new effective time.
DROP INDEX IF EXISTS buildverse_supplier_representative_authority_active_scope_idx;

CREATE INDEX IF NOT EXISTS buildverse_supplier_representative_authority_scope_lookup_idx
  ON buildverse_supplier_representative_authorities
    (supplier_id,representative_user_id,authority_scope,valid_until)
  WHERE result='verified' AND revoked_at IS NULL;
