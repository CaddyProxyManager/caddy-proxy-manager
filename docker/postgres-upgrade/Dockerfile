# One-shot: moves the bundled database from PostgreSQL 18 to 19 in place, before `postgres` starts.
# docker-compose.yml runs it ahead of every start; on a volume with nothing to upgrade it exits at once.
FROM postgres:19-alpine@sha256:cac45fb483caee3668946088a1c0532db89d5285c28dbfeac889b4068296e06f

# pg_upgrade needs the old major's server binaries next to the new one's.
RUN apk add --no-cache postgresql18

COPY --chmod=0755 docker/postgres-upgrade/upgrade.sh /usr/local/bin/upgrade.sh

# Static facts only: version, revision and timestamp come from docker-build-trusted.yml's labels.
LABEL org.opencontainers.image.title="Caddy Proxy Manager PostgreSQL Upgrade" \
      org.opencontainers.image.description="Upgrades the bundled PostgreSQL 18 database to 19 in place, before PostgreSQL starts." \
      org.opencontainers.image.vendor="CaddyProxyManager" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.url="https://github.com/CaddyProxyManager/caddy-proxy-manager" \
      org.opencontainers.image.source="https://github.com/CaddyProxyManager/caddy-proxy-manager" \
      org.opencontainers.image.documentation="https://caddyproxy.com/" \
      org.opencontainers.image.base.name="docker.io/library/postgres:19-alpine"

ENTRYPOINT ["/usr/local/bin/upgrade.sh"]
