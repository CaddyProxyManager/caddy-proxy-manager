#!/bin/sh
# Upgrades the bundled database from PostgreSQL 18 to 19 with `pg_upgrade --link`, then exits so
# `postgres` can start on it. Both majors keep their cluster in /var/lib/postgresql/<major>/docker
# on the one volume, which is what lets the upgrade run in place without copying the data.
set -eu

ROOT=/var/lib/postgresql
OLD_MAJOR=18
NEW_MAJOR=19
OLD="$ROOT/$OLD_MAJOR/docker"
NEW="$ROOT/$NEW_MAJOR/docker"
OLD_BIN=/usr/libexec/postgresql$OLD_MAJOR
NEW_BIN=/usr/local/bin
WORK=/tmp/pg-upgrade

log() { printf 'postgres-upgrade: %s\n' "$*"; }
fail() { printf 'postgres-upgrade: %s\n' "$*" >&2; exit 1; }

if [ -f "$NEW/PG_VERSION" ]; then
    log "the database is already on PostgreSQL $NEW_MAJOR"
    exit 0
fi
if [ -f "$ROOT/PG_VERSION" ]; then
    # The v3.0 betas' layout: a 17 cluster at the volume's root.
    fail "found a PostgreSQL $(cat "$ROOT/PG_VERSION") cluster at the volume root; see 'Upgrading from PostgreSQL 17' in the README"
fi
if [ ! -f "$OLD/PG_VERSION" ]; then
    log "no PostgreSQL $OLD_MAJOR database to upgrade"
    exit 0
fi
[ "$(cat "$OLD/PG_VERSION")" = "$OLD_MAJOR" ] || fail "$OLD holds PostgreSQL $(cat "$OLD/PG_VERSION"), not $OLD_MAJOR"
# pg_upgrade --link renames it before linking anything, so the old cluster can no longer start.
[ -f "$OLD/global/pg_control.old" ] &&
    fail "an earlier upgrade stopped part-way and left $OLD unusable; restore the volume from a backup"

if [ "$(id -u)" = 0 ]; then
    mkdir -p "$ROOT/$NEW_MAJOR" "$WORK"
    chown postgres:postgres "$ROOT/$NEW_MAJOR" "$WORK"
    chmod 0700 "$WORK"
    exec gosu postgres "$0" "$@"
fi

log "upgrading the database from PostgreSQL $OLD_MAJOR to $NEW_MAJOR"
# Our own hba and socket for the servers started here, so neither the cluster's password rules nor
# a listening port are involved; pg_upgrade connects over this socket alone.
printf 'local all all trust\n' > "$WORK/pg_hba.conf"
SERVER_OPTS="-c listen_addresses='' -c unix_socket_directories=$WORK -c hba_file=$WORK/pg_hba.conf"

# pg_upgrade refuses a cluster that was not shut down cleanly; starting and stopping it recovers it.
# The settings initdb must repeat are read while it runs.
"$OLD_BIN/pg_ctl" -D "$OLD" -o "$SERVER_OPTS" -l "$WORK/old-server.log" -w start >/dev/null ||
    { cat "$WORK/old-server.log" >&2; fail "PostgreSQL $OLD_MAJOR would not start on $OLD"; }
# Left running, its lock file would refuse the next attempt.
stop_old() { "$OLD_BIN/pg_ctl" -D "$OLD" -m fast -w stop >/dev/null 2>&1 || true; }
trap stop_old EXIT
# The role the official image created, as the postgres service is told; any role reads the rest.
query() { "$OLD_BIN/psql" -h "$WORK" -U "${POSTGRES_USER:-postgres}" -d template1 -XAtq -c "$1"; }
SUPERUSER="$(query 'SELECT rolname FROM pg_roles WHERE oid = 10')" ||
    fail "could not connect as POSTGRES_USER (${POSTGRES_USER:-postgres}); give this service the same value as postgres"
ENCODING="$(query 'SELECT pg_encoding_to_char(encoding) FROM pg_database WHERE datname = current_database()')"
COLLATE="$(query 'SELECT datcollate FROM pg_database WHERE datname = current_database()')"
CTYPE="$(query 'SELECT datctype FROM pg_database WHERE datname = current_database()')"
PROVIDER="$(query 'SELECT datlocprovider FROM pg_database WHERE datname = current_database()')"
LOCALE="$(query 'SELECT coalesce(datlocale, '"''"') FROM pg_database WHERE datname = current_database()')"
CHECKSUMS="$(query 'SHOW data_checksums')"
"$OLD_BIN/pg_ctl" -D "$OLD" -m fast -w stop >/dev/null
trap - EXIT

set -- --username="$SUPERUSER" --encoding="$ENCODING" --lc-collate="$COLLATE" --lc-ctype="$CTYPE"
case "$PROVIDER" in
    i) set -- "$@" --locale-provider=icu --icu-locale="$LOCALE" ;;
    b) set -- "$@" --locale-provider=builtin --builtin-locale="$LOCALE" ;;
    *) set -- "$@" --locale-provider=libc ;;
esac
[ "$CHECKSUMS" = on ] && set -- "$@" --data-checksums || set -- "$@" --no-data-checksums

# A partial new cluster would make the next start look already upgraded, so it goes on any failure.
cleanup_new() { rm -rf "$NEW"; }
trap cleanup_new EXIT

"$NEW_BIN/initdb" -D "$NEW" "$@" >"$WORK/initdb.log" 2>&1 ||
    { cat "$WORK/initdb.log" >&2; fail "initdb failed for PostgreSQL $NEW_MAJOR"; }

cd "$WORK"
upgrade() {
    "$NEW_BIN/pg_upgrade" --old-bindir="$OLD_BIN" --new-bindir="$NEW_BIN" \
        --old-datadir="$OLD" --new-datadir="$NEW" --username="$SUPERUSER" --socketdir="$WORK" \
        --old-options="-c hba_file=$WORK/pg_hba.conf" --new-options="-c hba_file=$WORK/pg_hba.conf" \
        "$@"
}
upgrade --check || fail "pg_upgrade --check refused the upgrade; nothing was changed"
# From here the old cluster is linked into the new one and must not be started again.
upgrade --link || fail "pg_upgrade failed part-way; restore the volume from a backup"

# pg_upgrade moves the data, not the configuration: the client rules and any ALTER SYSTEM settings.
cp "$OLD/pg_hba.conf" "$NEW/pg_hba.conf"
[ -f "$OLD/postgresql.auto.conf" ] && cp "$OLD/postgresql.auto.conf" "$NEW/postgresql.auto.conf"
trap - EXIT

log "upgraded to PostgreSQL $NEW_MAJOR"
log "the old cluster stays in $OLD; once everything works, remove it with:"
log "  docker compose run --rm --entrypoint rm postgres-upgrade -rf $ROOT/$OLD_MAJOR"
