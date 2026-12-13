# Headscale on Alpine: its own image has no shell, and the rig needs one to mint a pre-auth key at
# startup for Caddy's node and the client's.
FROM headscale/headscale:v0.29.8@sha256:f549a444481d7ab0ad8b506a7ee43cadb00001a20fbaec34b56f8ccb136735e0 AS headscale

FROM alpine:3.25
RUN apk add --no-cache curl jq
COPY --from=headscale /ko-app/headscale /usr/local/bin/headscale
COPY headscale-start.sh /usr/local/bin/headscale-start.sh
RUN mkdir -p /var/lib/headscale /var/run/headscale && chmod +x /usr/local/bin/headscale-start.sh
ENTRYPOINT ["/usr/local/bin/headscale-start.sh"]
