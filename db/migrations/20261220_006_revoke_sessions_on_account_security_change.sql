-- Revoke all outstanding sessions when account access is disabled or credentials change.
-- Revocation is irreversible: reactivating an account must never resurrect old sessions.

CREATE OR REPLACE FUNCTION buildverse_revoke_sessions_after_account_security_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (OLD.status IS DISTINCT FROM NEW.status AND OLD.status = 'active' AND NEW.status <> 'active')
     OR OLD.password_hash IS DISTINCT FROM NEW.password_hash THEN
    UPDATE buildverse_auth_sessions
       SET revoked_at = COALESCE(revoked_at, now())
     WHERE user_id = NEW.user_id
       AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS buildverse_account_security_session_revocation ON buildverse_account_credentials;
CREATE TRIGGER buildverse_account_security_session_revocation
AFTER UPDATE OF status, password_hash ON buildverse_account_credentials
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.password_hash IS DISTINCT FROM NEW.password_hash)
EXECUTE FUNCTION buildverse_revoke_sessions_after_account_security_change();
