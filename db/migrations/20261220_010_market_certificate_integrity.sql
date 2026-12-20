-- Enforce a predictable, inspectable certificate metadata shape for published catalogue products.
-- Binary certificate files remain in the controlled evidence store; only attributable metadata is stored here.
UPDATE buildverse_market_products
SET publication_status='withdrawn', updated_at=now()
WHERE publication_status='published'
  AND (
    jsonb_typeof(certificates) <> 'array'
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(certificates)='array' THEN certificates ELSE '[]'::jsonb END
      ) AS certificate
      WHERE jsonb_typeof(certificate) <> 'object'
         OR jsonb_typeof(certificate->'name') <> 'string'
         OR length(trim(coalesce(certificate->>'name',''))) = 0
    )
  );

ALTER TABLE buildverse_market_products
  ADD CONSTRAINT buildverse_market_product_certificates_shape_check
  CHECK (
    jsonb_typeof(certificates)='array'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(certificates) AS certificate
      WHERE jsonb_typeof(certificate) <> 'object'
         OR jsonb_typeof(certificate->'name') <> 'string'
         OR length(trim(coalesce(certificate->>'name',''))) = 0
    )
  );

COMMENT ON COLUMN buildverse_market_products.certificates IS
  'Array of certificate metadata with a required name and optional issuer, documentId, validity interval and SHA-256 evidence digest; binary evidence is stored separately.';
