#!/bin/sh
# Creates the Bellnova application and test databases on FIRST container start
# (only runs when the data volume is empty).
#
# Databases are created from template1 so they contain no extensions; the
# backend's initial TypeORM migration installs postgis, pgcrypto and citext.
#
# NOTE: the postgres entrypoint *sources* non-executable init scripts, so this
# file must not change shell options (no `set -u`). Failures still abort
# container initialisation because psql runs with ON_ERROR_STOP and the
# entrypoint itself runs with `set -e`.

for db in "$BELLNOVA_DB_NAME" "$BELLNOVA_TEST_DB_NAME"; do
  echo "Creating database: $db"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -c "CREATE DATABASE \"$db\" OWNER \"$POSTGRES_USER\" TEMPLATE template1;"
done
