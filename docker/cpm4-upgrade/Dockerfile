# syntax=docker/dockerfile:1.6@sha256:ac85f380a63b13dfcefa89046420e1781752bab202122f8f50032edf31be0021

# One-shot: applies what 4.0 needs changed on a 3.x install, before `postgres` starts. Each step is
# in steps/; docker-compose.yml runs it ahead of every start, and with nothing to do it exits at once.
FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS builder
WORKDIR /app

# Every workspace manifest: `bun install` fails on a member it cannot read.
COPY package.json bun.lock bunfig.toml ./
COPY patches ./patches
COPY apps/controller/package.json ./apps/controller/
COPY apps/agent/package.json ./apps/agent/
COPY apps/site/package.json ./apps/site/
COPY packages/shared/package.json ./packages/shared/
RUN bun install --frozen-lockfile --ignore-scripts --filter @cpm/controller

COPY apps/controller/tsconfig.json ./apps/controller/
COPY apps/controller/scripts/cpm4-sqlite.ts ./apps/controller/scripts/
COPY apps/controller/src/lib/db ./apps/controller/src/lib/db
COPY apps/controller/src/lib/migration ./apps/controller/src/lib/migration
ARG TARGETARCH
RUN case "$TARGETARCH" in \
      amd64) target=bun-linux-x64-musl ;; \
      arm64) target=bun-linux-arm64-musl ;; \
      *) echo "docker/cpm4-upgrade/Dockerfile: unsupported TARGETARCH '$TARGETARCH'" >&2; exit 1 ;; \
    esac && \
    cd apps/controller && \
    bun build --compile --target="$target" --outfile /cpm4-sqlite scripts/cpm4-sqlite.ts

FROM postgres:19-alpine@sha256:6b82e2d3451fb17269ec8993e3aaad8e02f8d729c8c207a0a3cb83a3e938b6b8

# pg_upgrade needs the old major's server binaries next to the new one's; Bun's binary needs the rest.
RUN apk add --no-cache postgresql18 libgcc libstdc++

# As the web image, so the server and this read DATABASE_URL alike, relative paths included.
ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /cpm4-sqlite /usr/local/bin/cpm4-sqlite
COPY apps/controller/drizzle ./drizzle
COPY --chmod=0755 docker/cpm4-upgrade/steps /usr/local/lib/cpm4-upgrade
COPY --chmod=0755 docker/cpm4-upgrade/upgrade.sh /usr/local/bin/upgrade.sh

# Static facts only: version, revision and timestamp come from docker-build-trusted.yml's labels.
LABEL org.opencontainers.image.title="Caddy Proxy Manager 4 Upgrade" \
      org.opencontainers.image.description="Upgrades a 3.x install to 4.0 in place, before it starts: PostgreSQL 18 to 19, and SQLite to PostgreSQL." \
      org.opencontainers.image.vendor="CaddyProxyManager" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.url="https://github.com/CaddyProxyManager/caddy-proxy-manager" \
      org.opencontainers.image.source="https://github.com/CaddyProxyManager/caddy-proxy-manager" \
      org.opencontainers.image.documentation="https://caddyproxy.com/" \
      org.opencontainers.image.base.name="docker.io/library/postgres:19-alpine"

ENTRYPOINT ["/usr/local/bin/upgrade.sh"]
