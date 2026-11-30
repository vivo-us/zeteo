-- Zeteo's read-only login on the demo database: SELECT on AdventureWorks'
-- five schemas, but not on the tables of sample secrets (password hashes and
-- salts, card numbers). install.sql's shorthand view schemas (pe, hr, pr, pu,
-- sa) repeat these tables and are left out.
CREATE ROLE zeteo_ro LOGIN PASSWORD :'reader_password';
GRANT CONNECT ON DATABASE adventureworks TO zeteo_ro;
GRANT USAGE ON SCHEMA person, humanresources, production, purchasing, sales TO zeteo_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA person, humanresources, production, purchasing, sales TO zeteo_ro;
REVOKE SELECT ON person.password, sales.creditcard, sales.personcreditcard FROM zeteo_ro;
