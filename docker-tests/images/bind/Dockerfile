# BIND, authoritative for rfc.cpm.test and open to RFC 2136 updates signed with the rig's TSIG
# key: the server a DNS-01 challenge through the rfc2136 provider writes its TXT records to.
FROM internetsystemsconsortium/bind9:9.20@sha256:978201d91548ec63c3b1c1befd5e6a3c9fa127f79f9058fd82d8e3493fe90ce1

COPY named.conf /etc/bind/named.conf
# Where named may write the journal a dynamic update needs; a new container starts from this copy.
COPY --chown=bind:bind db.rfc.cpm.test /var/lib/bind/db.rfc.cpm.test

ENTRYPOINT ["/usr/sbin/named", "-u", "bind"]
CMD ["-g", "-c", "/etc/bind/named.conf"]
