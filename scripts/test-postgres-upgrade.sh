#!/usr/bin/env bash
# Seeds a PostgreSQL 18 volume the way a v3 install left it, then starts `postgres` from the real
# docker-compose.yml on it and checks the data, the password and the settings came across.
#
#   scripts/test-postgres-upgrade.sh            a cleanly stopped 18
#   scripts/test-postgres-upgrade.sh --unclean  one that was killed
set -euo pipefail
# Git Bash would turn container paths into Windows ones.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

UNCLEAN=0
[ "${1:-}" = --unclean ] && UNCLEAN=1

PROJECT=cpm-postgres-upgrade-test
OLD_IMAGE=postgres:18-alpine
export POSTGRES_USER=cpm-upgrade POSTGRES_DB=cpm POSTGRES_PASSWORD=upgrade-test-secret
# Only so the file interpolates; web never starts here.
export SESSION_SECRET=postgres-upgrade-test-placeholder
# Not the checkout's .env, whose values would win over nothing here but could add a profile.
EMPTY_ENV=".postgres-upgrade-test.env"
: >"$EMPTY_ENV"
COMPOSE=(docker compose -p "$PROJECT" -f docker-compose.yml --env-file "$EMPTY_ENV")
VOLUME="${PROJECT}_postgres-data"
NETWORK="${PROJECT}_database"
NEW_IMAGE="$(grep -E '^\s+image: postgres:' docker-compose.yml | head -n 1 | awk '{print $2}')"

cleanup() {
    "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    docker rm -f "${PROJECT}-old" >/dev/null 2>&1 || true
    docker volume rm "$VOLUME" >/dev/null 2>&1 || true
}
fail() { echo "FAIL: $*" >&2; exit 1; }

# container_name fixes the names, so a stack already up here would be the one changed.
for name in caddy-proxy-manager-postgres caddy-proxy-manager-postgres-upgrade; do
    owner="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$name" 2>/dev/null || true)"
    if [ -n "$owner" ] && [ "$owner" != "$PROJECT" ]; then
        rm -f "$EMPTY_ENV"
        fail "$name belongs to the compose project '$owner'; take that stack down first"
    fi
done

trap 'cleanup; rm -f "$EMPTY_ENV"' EXIT
cleanup

wait_ready() {
    for _ in $(seq 60); do
        docker exec "$1" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1 && return 0
        sleep 1
    done
    fail "$1 never became ready"
}

echo "==> seeding a PostgreSQL 18 volume"
docker volume create --label com.docker.compose.project="$PROJECT" --label com.docker.compose.volume=postgres-data "$VOLUME" >/dev/null
docker run -d --name "${PROJECT}-old" -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD \
    -v "$VOLUME:/var/lib/postgresql" "$OLD_IMAGE" >/dev/null
wait_ready "${PROJECT}-old"
# The entrypoint restarts the server once initdb's scripts ran; wait out that restart too.
sleep 3
wait_ready "${PROJECT}-old"
docker exec "${PROJECT}-old" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qc \
    "CREATE TABLE hosts (id serial PRIMARY KEY, name text); INSERT INTO hosts (name) VALUES ('a.example'), ('b.example')"
docker exec "${PROJECT}-old" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qc "ALTER SYSTEM SET work_mem = '8MB'"
if [ "$UNCLEAN" = 1 ]; then docker kill "${PROJECT}-old" >/dev/null; else docker stop "${PROJECT}-old" >/dev/null; fi
docker rm "${PROJECT}-old" >/dev/null

echo "==> starting postgres from docker-compose.yml ($NEW_IMAGE)"
"${COMPOSE[@]}" build postgres-upgrade >/dev/null
"${COMPOSE[@]}" up -d --wait postgres || { "${COMPOSE[@]}" logs postgres-upgrade postgres; fail "postgres did not come up"; }
"${COMPOSE[@]}" logs postgres-upgrade | grep -q "upgraded to PostgreSQL" ||
    { "${COMPOSE[@]}" logs postgres-upgrade; fail "postgres-upgrade did not upgrade"; }

# Over the network, so the client rules the old cluster had are what decide.
remote() {
    docker run --rm --network "$NETWORK" -e PGPASSWORD="$1" "$NEW_IMAGE" \
        psql -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAtc "$2" 2>&1
}
got="$(remote "$POSTGRES_PASSWORD" "SELECT current_setting('server_version_num')::int / 10000, (SELECT string_agg(name, ',' ORDER BY id) FROM hosts), current_setting('work_mem'), current_setting('data_checksums')")"
expected_major="$(echo "$NEW_IMAGE" | sed -E 's/^postgres:([0-9]+).*/\1/')"
[ "$got" = "${expected_major}|a.example,b.example|8MB|on" ] || fail "after the upgrade: $got"
refused="$(remote wrong-password 'SELECT 1' || true)"
[[ "$refused" == *"password authentication failed"* ]] || fail "a wrong password was not refused: $refused"
echo "ok   data, settings, checksums and password survived"

echo "==> restarting: the second run must leave the cluster alone"
"${COMPOSE[@]}" down >/dev/null
"${COMPOSE[@]}" up -d --wait postgres >/dev/null
"${COMPOSE[@]}" logs postgres-upgrade | grep -q "already on PostgreSQL" || fail "the second run did not recognise the upgrade"
[ "$(remote "$POSTGRES_PASSWORD" 'SELECT count(*) FROM hosts')" = 2 ] || fail "rows changed on restart"
echo "ok   a restart leaves it as it was"

echo "PASS"
