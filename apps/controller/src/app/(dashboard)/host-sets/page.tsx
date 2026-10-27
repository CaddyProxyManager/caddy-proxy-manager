import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireReach, canCreate, visibleIdFilter } from "@/src/lib/users/permissions";
import { listHostSets } from "@/src/lib/models/host-sets";
import { listL4ProxyHosts } from "@/src/lib/models/l4-proxy-hosts";
import HostSetsClient from "./HostSetsClient";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("hostSets") };
}

export default async function HostSetsPage() {
  const access = await requireReach("hosts:read");
  const visible = visibleIdFilter(access, "l4ProxyHost");
  const [allSets, allHosts] = await Promise.all([listHostSets(), listL4ProxyHosts()]);
  const hosts = visible === null ? allHosts : allHosts.filter((h) => visible.has(h.id));
  // An operator sees a set only through the hosts they may see in it.
  const sets =
    visible === null
      ? allSets
      : allSets
          .map((s) => ({ ...s, members: s.members.filter((m) => visible.has(m.id)) }))
          .filter((s) => s.members.length > 0);
  const setOf = new Map(sets.flatMap((s) => s.members.map((m) => [m.id, s.name] as const)));
  return (
    <HostSetsClient
      sets={sets}
      hosts={hosts.map((h) => ({
        id: h.id,
        name: h.name,
        listenAddress: h.listenAddress,
        protocol: h.protocol,
        setName: setOf.get(h.id) ?? null,
      }))}
      canWrite={canCreate(access, "l4ProxyHost")}
    />
  );
}
