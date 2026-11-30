#!/bin/sh
# Run by the postgres image on the demo database's first start: loads
# AdventureWorks with install.sql (whose \copy lines read the files from the
# current folder), checks every table arrived, then creates Zeteo's read-only
# login.
set -eu

cd /adventureworks
# install.sql's last views use SQL Server's XML functions and fail on Postgres
# (expected), so its errors don't stop the load; the table count below does.
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --quiet -f install.sql >/tmp/install.log 2>&1 || true

tables=$(psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -tAc "
  SELECT count(*) FROM information_schema.tables
  WHERE table_type = 'BASE TABLE'
    AND table_schema IN ('person', 'humanresources', 'production', 'purchasing', 'sales')")
if [ "$tables" -ne 68 ]; then
  echo "AdventureWorks: expected 68 tables, found $tables; install.sql's log follows" >&2
  cat /tmp/install.log >&2
  exit 1
fi
empty=$(psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -tAc "
  SELECT count(*) FROM pg_stat_user_tables
  WHERE schemaname IN ('person', 'humanresources', 'production', 'purchasing', 'sales')
    AND n_live_tup = 0")
echo "AdventureWorks: 68 tables loaded ($empty without rows)"

psql -v ON_ERROR_STOP=1 -v reader_password="$DEMO_READER_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f /adventureworks-reader.sql
