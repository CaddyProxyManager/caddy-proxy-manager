#!/usr/bin/env bash
# Seeds the volumes a 3.x install left, then starts `postgres` from the real docker-compose.yml on
# them and checks what cpm4-upgrade made of them.
#
#   scripts/test-cpm4-upgrade.sh postgres          a cleanly stopped PostgreSQL 18
#   scripts/test-cpm4-upgrade.sh postgres-unclean  one that was killed
#   scripts/test-cpm4-upgrade.sh sqlite            3.9 on SQLite, beside the 18 nothing used
#   scripts/test-cpm4-upgrade.sh sqlite-fresh      3.9 on SQLite, with no PostgreSQL volume
#
# CPM4_UPGRADE_IMAGE names an image already built, instead of building one.
set -euo pipefail
# Git Bash would turn container paths into Windows ones.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

SCENARIO="${1:-postgres}"
case "$SCENARIO" in
    postgres | postgres-unclean | sqlite | sqlite-fresh) ;;
    *) echo "unknown scenario: $SCENARIO" >&2; exit 2 ;;
esac

# Named for the scenario, so several can run at once.
PROJECT="cpm4-upgrade-test-$SCENARIO"
OLD_IMAGE=postgres:18-alpine
# The last 3.x, which still ran on SQLite in production.
OLD_WEB_IMAGE=ghcr.io/caddyproxymanager/web:3.9.0
export POSTGRES_USER=cpm-upgrade POSTGRES_DB=cpm POSTGRES_PASSWORD=upgrade-test-secret
export SESSION_SECRET=cpm4-upgrade-test-placeholder-secret
# Not the caller's: they would point the upgrade somewhere else.
export POSTGRES_HOST='' DATABASE_URL=''
[[ "$SCENARIO" == sqlite* ]] && DATABASE_URL=file:/app/data/cpm.db

# Not the checkout's .env, whose values would win over nothing here but could add a profile.
EMPTY_ENV=".$PROJECT.env"
OVERRIDE=".$PROJECT.compose.yml"
: >"$EMPTY_ENV"
# Without the fixed names, so a stack already up here is left alone.
cat >"$OVERRIDE" <<YAML
services:
  postgres:
    container_name: !reset null
  cpm4-upgrade:
    container_name: !reset null
    image: ${CPM4_UPGRADE_IMAGE:-$PROJECT:latest}
YAML
COMPOSE=(docker compose -p "$PROJECT" -f docker-compose.yml -f "$OVERRIDE" --env-file "$EMPTY_ENV")
PG_VOLUME="${PROJECT}_postgres-data"
WEB_VOLUME="${PROJECT}_caddy-manager-data"
NETWORK="${PROJECT}_database"
NEW_IMAGE="$(grep -E '^\s+image: postgres:' docker-compose.yml | head -n 1 | awk '{print $2}')"

cleanup() {
    "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    docker rm -f "${PROJECT}-old" >/dev/null 2>&1 || true
    docker volume rm "$PG_VOLUME" "$WEB_VOLUME" >/dev/null 2>&1 || true
}
trap 'cleanup; rm -f "$EMPTY_ENV" "$OVERRIDE"' EXIT
cleanup

fail() { echo "FAIL: $*" >&2; exit 1; }
upgrade_log() { "${COMPOSE[@]}" logs --no-log-prefix cpm4-upgrade 2>&1; }
expect_log() { grep -qF -- "$1" <<<"$(upgrade_log)" || { upgrade_log; fail "cpm4-upgrade did not say: $1"; }; }
volume() {
    docker volume create --label com.docker.compose.project="$PROJECT" --label com.docker.compose.volume="$2" "$1" >/dev/null
}
wait_for() {
    local what="$1"
    shift
    for _ in $(seq 60); do
        "$@" >/dev/null 2>&1 && return 0
        sleep 1
    done
    docker logs --tail 30 "${PROJECT}-old" >&2 || true
    fail "$what never became ready"
}

seed_postgres() {
    echo "==> seeding a PostgreSQL 18 volume"
    volume "$PG_VOLUME" postgres-data
    docker run -d --name "${PROJECT}-old" -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD \
        -v "$PG_VOLUME:/var/lib/postgresql" "$OLD_IMAGE" >/dev/null
    # Over TCP: the server initdb's scripts run against listens on the socket alone.
    wait_for "PostgreSQL 18" docker exec "${PROJECT}-old" pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"
    if [[ "$SCENARIO" == postgres* ]]; then
        docker exec "${PROJECT}-old" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qc \
            "CREATE TABLE hosts (id serial PRIMARY KEY, name text); INSERT INTO hosts (name) VALUES ('a.example'), ('b.example')"
        docker exec "${PROJECT}-old" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qc "ALTER SYSTEM SET work_mem = '8MB'"
    fi
    if [ "$SCENARIO" = postgres-unclean ]; then docker kill "${PROJECT}-old" >/dev/null; else docker stop "${PROJECT}-old" >/dev/null; fi
    docker rm "${PROJECT}-old" >/dev/null
}

seed_sqlite() {
    echo "==> running 3.9 on SQLite"
    volume "$WEB_VOLUME" caddy-manager-data
    docker run -d --name "${PROJECT}-old" -e DATABASE_URL -e SESSION_SECRET -e OFFLINE_MODE=true \
        -e ADMIN_USERNAME=upgraded -e ADMIN_PASSWORD='Upgrade-test-2026!' \
        -v "$WEB_VOLUME:/app/data" "$OLD_WEB_IMAGE" >/dev/null
    wait_for "3.9" docker exec "${PROJECT}-old" /app/cpm-server --healthcheck
    docker stop "${PROJECT}-old" >/dev/null
    docker rm "${PROJECT}-old" >/dev/null
}

# Over the network, so the client rules the cluster has are what decide.
remote() {
    docker run --rm --network "$NETWORK" -e PGPASSWORD="$1" "$NEW_IMAGE" \
        psql -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAtc "$2" 2>&1
}
start() {
    "${COMPOSE[@]}" up -d --wait postgres >/dev/null 2>&1 ||
        { "${COMPOSE[@]}" logs cpm4-upgrade postgres; fail "postgres did not come up"; }
}
# What the server would decide from the same environment: nothing left to move, so PostgreSQL.
left_to_move() { "${COMPOSE[@]}" run --rm --no-deps --entrypoint cpm4-sqlite cpm4-upgrade source 2>/dev/null; }

[ -n "${CPM4_UPGRADE_IMAGE:-}" ] || "${COMPOSE[@]}" build cpm4-upgrade
[ "$SCENARIO" = sqlite-fresh ] || seed_postgres
[[ "$SCENARIO" == sqlite* ]] && seed_sqlite

echo "==> starting postgres from docker-compose.yml ($NEW_IMAGE)"
start
[ "$SCENARIO" = sqlite-fresh ] || expect_log "upgraded to PostgreSQL"
expected_major="$(sed -E 's/^postgres:([0-9]+).*/\1/' <<<"$NEW_IMAGE")"
[ "$(remote "$POSTGRES_PASSWORD" "SELECT current_setting('server_version_num')::int / 10000")" = "$expected_major" ] ||
    fail "postgres is not on $expected_major"
refused="$(remote wrong-password 'SELECT 1' || true)"
[[ "$refused" == *"password authentication failed"* ]] || fail "a wrong password was not refused: $refused"

if [[ "$SCENARIO" == sqlite* ]]; then
    QUERY="SELECT count(*) || '|' || min(role) FROM users WHERE username = 'upgraded'"
    WANT="1|admin"
    expect_log "every table's count matches"
    [ -z "$(left_to_move)" ] || fail "the server would still refuse to start on SQLite"
else
    QUERY="SELECT string_agg(name, ',' ORDER BY id) || '|' || current_setting('work_mem') || '|' || current_setting('data_checksums') FROM hosts"
    WANT="a.example,b.example|8MB|on"
fi
got="$(remote "$POSTGRES_PASSWORD" "$QUERY")"
[ "$got" = "$WANT" ] || fail "after the upgrade: $got"
echo "ok   data, settings and password survived"

echo "==> restarting: the second run must leave everything alone"
"${COMPOSE[@]}" down >/dev/null 2>&1
start
expect_log "already on PostgreSQL"
grep -qE "moving|upgrading the database" <<<"$(upgrade_log)" && { upgrade_log; fail "the second run did work again"; }
[ "$(remote "$POSTGRES_PASSWORD" "$QUERY")" = "$WANT" ] || fail "rows changed on restart"
echo "ok   a restart leaves it as it was"

echo "==> an override with 3.x's socket proxy switches"
override_step() {
    "${COMPOSE[@]}" run --rm --no-deps -T --volume /compose --entrypoint sh cpm4-upgrade -c \
        "printf '%s\n' 'services:' '  docker-socket-proxy:' '    environment:' '$1' > /compose/docker-compose.override.yml; /usr/local/lib/cpm4-upgrade/compose-override.sh" 2>&1
}
[[ "$(override_step '      GRPC: 0')" == *"SP_ALLOW_POST_BUILDKIT"* ]] || fail "GRPC: 0 was not reported"
[[ "$(override_step '      - SESSION=0')" == *"SP_ALLOW_POST_BUILDKIT"* ]] || fail "SESSION=0 was not reported"
[[ "$(override_step '      SP_ALLOW_POST_BUILDKIT: ""')" != *WARNING* ]] || fail "4.0's own switch was reported"
echo "ok   reported, and 4.0's own name is not"

echo "PASS"
