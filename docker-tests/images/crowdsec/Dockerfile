# The managed CrowdSec image with its hub content baked in: the rig's network has no egress, so the
# first start could not download the collections docker-compose.yml asks for. Same digest as there.
FROM crowdsecurity/crowdsec:v1.8.3@sha256:37c8e8120838a18e1e27e1cd175764018143121972f3934ae801129fcc3c3c42

# Installed into the staging trees the entrypoint copies from on a first start, so a fresh container
# finds them already there. The whitelists parser drops private addresses, which is all the rig has.
# A fixed hub branch spares every later cscli call the version lookup, which fails offline.
RUN set -eux; \
    cp -a /staging/etc/crowdsec /etc/crowdsec; \
    mkdir -p /var/lib/crowdsec/data; \
    cp -a /staging/var/lib/crowdsec/data/. /var/lib/crowdsec/data/; \
    cscli hub update --with-content; \
    cscli collections install crowdsecurity/caddy crowdsecurity/appsec-virtual-patching \
      crowdsecurity/appsec-generic-rules; \
    cscli parsers install crowdsecurity/docker-logs crowdsecurity/cri-logs; \
    cscli parsers remove crowdsecurity/whitelists --force; \
    yq e -i '.cscli.hub_branch = "master"' /etc/crowdsec/config.yaml; \
    rm -rf /staging/etc/crowdsec /staging/var/lib/crowdsec/data; \
    mv /etc/crowdsec /staging/etc/crowdsec; \
    mv /var/lib/crowdsec/data /staging/var/lib/crowdsec/data; \
    mkdir -p /var/lib/crowdsec/data

COPY docker/crowdsec/acquis.yaml /staging/etc/crowdsec/acquis.d/cpm.yaml
