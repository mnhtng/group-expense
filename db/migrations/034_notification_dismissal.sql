-- Hide read notifications without deleting event identities, push jobs or history.
-- Additive only: existing entries remain visible, no backfill.
ALTER TABLE notifications ADD COLUMN dismissed_at timestamptz,
  ADD CONSTRAINT notifications_dismissed_requires_read
    CHECK (dismissed_at IS NULL OR read_at IS NOT NULL);

-- Preserve the existing least-privilege runtime role configuration.
-- Only explicit non-PUBLIC roles with UPDATE on read_at get this new column grant.
DO $grant$
DECLARE role_name text;
BEGIN
  FOR role_name IN
    SELECT DISTINCT r.rolname FROM pg_attribute a
      CROSS JOIN LATERAL aclexplode(a.attacl) acl
      JOIN pg_roles r ON r.oid=acl.grantee
    WHERE a.attrelid='notifications'::regclass AND a.attname='read_at'
      AND acl.privilege_type='UPDATE'
  LOOP
    EXECUTE format('GRANT UPDATE (dismissed_at) ON TABLE %s TO %I',
      'notifications'::regclass,role_name);
  END LOOP;
END;
$grant$;
