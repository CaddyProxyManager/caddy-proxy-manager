/**
 * A host set is a named group of layer-4 hosts switched on and off together. A host is in at most
 * one set, so membership is a column on the host, and flipping a set goes through the same bulk
 * path as selecting its hosts by hand: one validation, one transaction, one apply.
 */
import { asc, eq, inArray } from "drizzle-orm";
import db, { nowIso, toIso } from "../db";
import { logAuditEvent } from "../audit";
import { diffAuditRecords } from "../audit/changes";
import { hostSets, l4ProxyHosts } from "../db/schema";
import { domainError } from "../errors/domain-error";

export type HostSetMember = {
  id: number;
  name: string;
  protocol: string;
  listenAddress: string;
  enabled: boolean;
};

export type HostSet = {
  id: number;
  name: string;
  description: string | null;
  members: HostSetMember[];
  createdAt: string;
  updatedAt: string;
};

export type HostSetInput = { name: string; description?: string | null };

const NAME_MAX = 100;

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > NAME_MAX) throw domainError("hostSetNameInvalid", { max: NAME_MAX });
  return name;
}

async function assertNameFree(name: string, exceptId?: number) {
  const [taken] = await db
    .select({ id: hostSets.id })
    .from(hostSets)
    .where(eq(hostSets.name, name));
  if (taken && taken.id !== exceptId) throw domainError("hostSetNameTaken", { name });
}

export async function listHostSets(): Promise<HostSet[]> {
  const sets = await db.select().from(hostSets).orderBy(asc(hostSets.name));
  if (sets.length === 0) return [];
  const members = await db
    .select({
      id: l4ProxyHosts.id,
      name: l4ProxyHosts.name,
      protocol: l4ProxyHosts.protocol,
      listenAddress: l4ProxyHosts.listenAddress,
      enabled: l4ProxyHosts.enabled,
      hostSetId: l4ProxyHosts.hostSetId,
    })
    .from(l4ProxyHosts)
    .where(
      inArray(
        l4ProxyHosts.hostSetId,
        sets.map((s) => s.id),
      ),
    )
    .orderBy(asc(l4ProxyHosts.name));
  return sets.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    members: members
      .filter((m) => m.hostSetId === row.id)
      .map(({ hostSetId: _unused, ...member }) => member),
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
  }));
}

export async function getHostSet(id: number): Promise<HostSet | null> {
  return (await listHostSets()).find((s) => s.id === id) ?? null;
}

/** Ids of the hosts in a set; what a toggle hands the bulk path. */
export async function hostSetMemberIds(id: number): Promise<number[]> {
  const [row] = await db.select({ id: hostSets.id }).from(hostSets).where(eq(hostSets.id, id));
  if (!row) throw domainError("hostSetNotFound", {}, { status: 404 });
  const rows = await db
    .select({ id: l4ProxyHosts.id })
    .from(l4ProxyHosts)
    .where(eq(l4ProxyHosts.hostSetId, id));
  return rows.map((r) => r.id);
}

export async function createHostSet(input: HostSetInput, actorUserId: number): Promise<HostSet> {
  const name = cleanName(input.name);
  await assertNameFree(name);
  const now = nowIso();
  const [row] = await db
    .insert(hostSets)
    .values({
      name,
      description: input.description?.trim() || null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!row) throw domainError("hostSetCreationFailed");
  await logAuditEvent({
    userId: actorUserId,
    action: "create",
    entityType: "host_set",
    entityId: row.id,
    summary: `Created host set ${name}`,
  });
  return (await getHostSet(row.id))!;
}

export async function updateHostSet(
  id: number,
  input: Partial<HostSetInput>,
  actorUserId: number,
): Promise<HostSet> {
  const [existing] = await db.select().from(hostSets).where(eq(hostSets.id, id));
  if (!existing) throw domainError("hostSetNotFound", {}, { status: 404 });
  const name = input.name === undefined ? existing.name : cleanName(input.name);
  if (name !== existing.name) await assertNameFree(name, id);
  const description =
    input.description === undefined ? existing.description : input.description?.trim() || null;
  await db
    .update(hostSets)
    .set({ name, description, updatedAt: nowIso() })
    .where(eq(hostSets.id, id));
  await logAuditEvent({
    userId: actorUserId,
    action: "update",
    entityType: "host_set",
    entityId: id,
    summary: `Updated host set ${name}`,
    changes: diffAuditRecords(
      { name: existing.name, description: existing.description },
      { name, description },
    ),
  });
  return (await getHostSet(id))!;
}

/** Its hosts stay, unassigned (the foreign key), and keep the state they have. */
export async function deleteHostSet(id: number, actorUserId: number): Promise<void> {
  const [existing] = await db.select().from(hostSets).where(eq(hostSets.id, id));
  if (!existing) throw domainError("hostSetNotFound", {}, { status: 404 });
  await db.update(l4ProxyHosts).set({ hostSetId: null }).where(eq(l4ProxyHosts.hostSetId, id));
  await db.delete(hostSets).where(eq(hostSets.id, id));
  await logAuditEvent({
    userId: actorUserId,
    action: "delete",
    entityType: "host_set",
    entityId: id,
    summary: `Deleted host set ${existing.name}`,
  });
}

/**
 * Replaces the set's members with exactly these hosts; one listed in another set moves here.
 * Membership is not part of what Caddy is told, so nothing is applied.
 */
export async function setHostSetMembers(
  id: number,
  hostIds: number[],
  actorUserId: number,
): Promise<HostSet> {
  const [existing] = await db.select().from(hostSets).where(eq(hostSets.id, id));
  if (!existing) throw domainError("hostSetNotFound", {}, { status: 404 });
  const ids = [...new Set(hostIds)];
  if (ids.length > 0) {
    const found = await db
      .select({ id: l4ProxyHosts.id })
      .from(l4ProxyHosts)
      .where(inArray(l4ProxyHosts.id, ids));
    if (found.length !== ids.length) throw domainError("l4ProxyHostNotFound", {}, { status: 404 });
  }
  const before = await hostSetMemberIds(id);
  await db.update(l4ProxyHosts).set({ hostSetId: null }).where(eq(l4ProxyHosts.hostSetId, id));
  if (ids.length > 0) {
    await db.update(l4ProxyHosts).set({ hostSetId: id }).where(inArray(l4ProxyHosts.id, ids));
  }
  await logAuditEvent({
    userId: actorUserId,
    action: "update",
    entityType: "host_set",
    entityId: id,
    summary: `Updated host set ${existing.name}`,
    data: { memberIds: ids, previousMemberIds: before },
  });
  return (await getHostSet(id))!;
}
