# syntax=docker/dockerfile:1.7
#
# The demo source of `local-instance/start.sh --demo`: Microsoft's
# AdventureWorks sample (the OLTP install script's data) in Postgres.
# The data comes from Microsoft's release, converted by convert-csvs.ts (a port
# of update_csvs.rb) and loaded by install.sql, both from
# https://github.com/lorint/AdventureWorks-for-Postgres at commit b474991f0df1.
# Both downloads are pinned by checksum: a changed file fails the build.

FROM node:24-alpine AS convert
RUN apk add --no-cache unzip
ADD --checksum=sha256:58962e94ea386ef7cd3d8a08211bfd42a79d9b81bdd68fd4b6b0051de6c5bd42 \
  https://github.com/Microsoft/sql-server-samples/releases/download/adventureworks/AdventureWorks-oltp-install-script.zip \
  /tmp/adventureworks.zip
ADD --checksum=sha256:27f71c99365aa5f44dba5d3b7ca092a654fcf50e6931c4dbe96ba2a13f8b7e0e \
  https://raw.githubusercontent.com/lorint/AdventureWorks-for-Postgres/b474991f0df1/install.sql \
  /data/install.sql
COPY convert-csvs.ts /convert/convert-csvs.ts
RUN unzip -q /tmp/adventureworks.zip '*.csv' -d /data && \
  rm /tmp/adventureworks.zip && \
  node /convert/convert-csvs.ts /data && \
  chmod -R a+rX /data

FROM postgres:18-alpine
COPY --from=convert /data /adventureworks
COPY init.sh /docker-entrypoint-initdb.d/10-adventureworks.sh
COPY reader.sql /adventureworks-reader.sql
