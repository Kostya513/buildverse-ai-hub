-- Explicit human decision for BIM procurement requirements.
ALTER TABLE buildverse_market_requirements DROP CONSTRAINT IF EXISTS buildverse_market_requirements_status_check;
ALTER TABLE buildverse_market_requirements ADD CONSTRAINT buildverse_market_requirements_status_check CHECK (status IN ('draft','review','approved','rejected','procurement','fulfilled','cancelled'));
