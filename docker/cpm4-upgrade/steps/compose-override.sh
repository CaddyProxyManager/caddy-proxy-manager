#!/bin/sh
# 4.0's socket proxy does not know the names 3.x switched builds off by, so an override still using
# them allows builds again. The file is the operator's, and Compose has read it already: say so.
set -eu

for file in /compose/docker-compose.override.yml /compose/docker-compose.override.yaml; do
    [ -r "$file" ] || continue
    grep -q 'SP_ALLOW_POST_BUILDKIT' "$file" && continue
    if grep -qE "^[[:space:]]*(-[[:space:]]*)?[\"']?(GRPC|SESSION)[\"']?[[:space:]]*[:=][[:space:]]*[\"']?(0|false)" "$file"; then
        cat >&2 <<EOT
cpm4-upgrade: WARNING: $(basename "$file") sets GRPC or SESSION to 0, which no longer keeps image
cpm4-upgrade: WARNING: builds away from the agent. On docker-socket-proxy, replace both with
cpm4-upgrade: WARNING:   SP_ALLOW_POST_BUILDKIT: ""
cpm4-upgrade: WARNING: and run 'docker compose up -d' again.
EOT
    fi
done
