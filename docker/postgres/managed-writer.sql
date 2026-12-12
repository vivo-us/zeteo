-- The managed tables writer role of the local and end-to-end stacks. Run as
-- Zeteo's own login on Zeteo's database; safe to run again. The password is a
-- public default for stacks published on 127.0.0.1 only; never reuse it.
-- (The test stack's is zeteo-managed-writer-test-only; globalSetup sets it.)
--
-- What an operator runs for a deployment, as a role that may create roles,
-- on Zeteo's database (here `zeteo`), then sets MANAGED_WRITER_URL to
-- this role on that database:
--
--   CREATE ROLE zeteo_managed_writer LOGIN PASSWORD '<secret>'
--     NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
--   -- PUBLIC may create temporary tables by default; the writer must not.
--   REVOKE TEMP ON DATABASE zeteo FROM PUBLIC;
--   GRANT TEMP ON DATABASE zeteo TO <zeteo's own role>;
--
-- Grant the writer nothing else and make it a member of no role: Zeteo grants
-- it USAGE on each managed table's zu_* schema and INSERT, UPDATE, DELETE and
-- SELECT on the managed tables only. It must be a role of its own, not the
-- uploads reader. It never touches any of Zeteo's own schemas (sources,
-- grants, principal_limits, runs, saved_queries, dashboards, uploads,
-- connections, calendar, core) or the zeteo_upload_staging schema. Zeteo
-- refuses to start when the role is on another database, is not the role in
-- the URL, is the reader, is a superuser, bypasses row security, may create
-- roles or databases or replicate, is a member of a role, can use those
-- schemas, has TEMP or CREATE on the database or CREATE on any schema, or owns
-- any object.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zeteo_managed_writer') THEN
    CREATE ROLE zeteo_managed_writer;
  END IF;
  EXECUTE format('REVOKE TEMP ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT TEMP ON DATABASE %I TO CURRENT_USER', current_database());
END
$$;
ALTER ROLE zeteo_managed_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOINHERIT NOBYPASSRLS PASSWORD 'zeteo-managed-writer-local-only';
