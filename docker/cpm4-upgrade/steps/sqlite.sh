#!/bin/sh
# 4.0 refuses SQLite in production. Copies the database DATABASE_URL names into the bundled
# PostgreSQL and marks it moved, which the server honours, so .env needs no edit.
#
# A database that cannot be moved is left alone and does not fail the upgrade: the server refuses
# to start on it, and copying it by hand needs postgres up.
set -eu

WORK=/tmp/cpm4-sqlite
log() { printf 'cpm4-upgrade: %s\n' "$*"; }
skip() { printf 'cpm4-upgrade: %s\n' "$*" >&2; exit 0; }

SOURCE="$(cpm4-sqlite source)" || skip "DATABASE_URL is not a database this can move"
[ -n "$SOURCE" ] || exit 0
[ -f "$SOURCE" ] ||
    skip "DATABASE_URL names $SOURCE, which is not on the controller's volume; copy it with 'cpm-server --copy-to-postgres'"
[ "${POSTGRES_HOST:-postgres}" = postgres ] ||
    skip "POSTGRES_HOST names a server of your own; copy $SOURCE into it with 'cpm-server --copy-to-postgres'"

log "moving $SOURCE into PostgreSQL"
# The official image's own first start, or nothing on a cluster that exists.
docker-ensure-initdb.sh

mkdir -p "$WORK"
chown postgres:postgres "$WORK"
# Loopback is all there is: the service has no network.
printf 'local all all trust\nhost all all 127.0.0.1/32 trust\n' > "$WORK/pg_hba.conf"
gosu postgres pg_ctl -D "$PGDATA" -l "$WORK/server.log" -w start \
    -o "-c listen_addresses=127.0.0.1 -c port=5432 -c unix_socket_directories=$WORK -c hba_file=$WORK/pg_hba.conf" >/dev/null ||
    { cat "$WORK/server.log" >&2; exit 1; }
stop() { gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null; }
trap stop EXIT

# As the file's owner, so the marker and SQLite's own side files stay readable by the server.
if POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5432 POSTGRES_SSL='' \
    gosu "$(stat -c %u:%g "$SOURCE")" cpm4-sqlite copy --migrations /app/drizzle; then
    log "$SOURCE stays where it is; keep it until you have signed in"
else
    log "$SOURCE was not moved, so the controller will not start; the reason is above" >&2
fi
