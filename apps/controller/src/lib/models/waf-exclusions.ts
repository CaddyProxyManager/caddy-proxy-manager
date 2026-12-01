/**
 * Scoped WAF exclusion sets. A change is compiled by Coraza on an agent before it is stored, and
 * undone again when Caddy refuses the config it produces.
 */

import { asc, eq } from "drizzle-orm";
import db, { nowIso, toIso } from "../db";
import { proxyHosts, users, wafExclusions } from "../db/schema";
import { logAuditEvent } from "../audit";
import { diffAuditRecords } from "../audit/changes";
import { applyCaddyConfig } from "../caddy";
import { CaddyApplyError } from "../caddy/apply-error";
import { domainError } from "../errors/domain-error";
import {
  DASHBOARD_EXCLUSION_HOST_ID,
  DASHBOARD_MANDATORY_EXCLUSIONS,
  ExclusionInputError,
  type WafExclusionPath,
  type WafExclusionRule,
  normalizeExclusionClientIps,
  normalizeExclusionPaths,
  normalizeExclusionReason,
  normalizeExclusionTarget,
  validateExclusionRuleIds,
} from "../waf/exclusions";
import { assertWafLoads, wafCandidatesForExclusions } from "../waf/dry-run";

export type WafExclusion = WafExclusionRule & {
  /** For the edit URL; the serial id stays the key. */
  uuid: string;
  /** Null for a global exclusion. */
  hostName: string | null;
  /** Built in: shown, never stored or removable. */
  mandatory?: boolean;
  reason: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Lists take an array or pasted text. `ruleId`, `path` and `clientIp` are the single values an
 * exclusion held before sets, still read so an older API client keeps working.
 */
export type WafExclusionInput = {
  ruleIds?: ReadonlyArray<number | string> | string | null;
  proxyHostId?: number | null;
  paths?: ReadonlyArray<string | WafExclusionPath> | null;
  target?: string | null;
  clientIps?: readonly string[] | string | null;
  reason?: string | null;
  ruleId?: number | string | null;
  path?: string | null;
  clientIp?: string | null;
};

type Row = typeof wafExclusions.$inferSelect;

function jsonList(text: string | null | undefined): unknown[] {
  if (!text) return [];
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** As stored: not re-validated here, since the config build checks every row again. */
function toRule(row: Row): WafExclusionRule {
  return {
    id: row.id,
    ruleIds: jsonList(row.ruleIds) as number[],
    proxyHostId: row.dashboard ? DASHBOARD_EXCLUSION_HOST_ID : (row.proxyHostId ?? null),
    paths: jsonList(row.paths) as WafExclusionPath[],
    target: row.target ?? null,
    clientIps: jsonList(row.clientIps) as string[],
  };
}

/** A rule's scope as the table stores it: the dashboard has a flag, not a host row. */
function scopeColumns(proxyHostId: number | null): {
  proxyHostId: number | null;
  dashboard: boolean;
} {
  return proxyHostId === DASHBOARD_EXCLUSION_HOST_ID
    ? { proxyHostId: null, dashboard: true }
    : { proxyHostId, dashboard: false };
}

function storedColumns(next: Normalized) {
  return {
    ruleIds: JSON.stringify(next.ruleIds),
    paths: JSON.stringify(next.paths),
    target: next.target,
    clientIps: JSON.stringify(next.clientIps),
    reason: next.reason,
    ...scopeColumns(next.proxyHostId),
  };
}

export async function listWafExclusionRules(): Promise<WafExclusionRule[]> {
  const rows = await db.select().from(wafExclusions).orderBy(asc(wafExclusions.id));
  return rows.map(toRule);
}

export async function listWafExclusions(): Promise<WafExclusion[]> {
  const rows = await db
    .select({
      exclusion: wafExclusions,
      hostName: proxyHosts.name,
      author: users.name,
      email: users.email,
    })
    .from(wafExclusions)
    .leftJoin(proxyHosts, eq(proxyHosts.id, wafExclusions.proxyHostId))
    .leftJoin(users, eq(users.id, wafExclusions.createdBy))
    .orderBy(asc(wafExclusions.id));
  return rows.map(({ exclusion, hostName, author, email }) => ({
    ...toRule(exclusion),
    uuid: exclusion.uuid ?? String(exclusion.id),
    hostName: hostName ?? null,
    reason: exclusion.reason,
    createdBy: author || email || null,
    createdAt: toIso(exclusion.createdAt)!,
    updatedAt: toIso(exclusion.updatedAt)!,
  }));
}

/** For the WAF page: the stored exclusions after the built-in ones, which it shows but never edits. */
export async function listWafExclusionsWithBuiltIn(): Promise<WafExclusion[]> {
  return [
    ...DASHBOARD_MANDATORY_EXCLUSIONS.map((rule) => ({
      ...rule,
      uuid: `built-in-${rule.id}`,
      hostName: null,
      mandatory: true,
      reason: "",
      createdBy: null,
      createdAt: "",
      updatedAt: "",
    })),
    ...(await listWafExclusions()),
  ];
}

type Normalized = Omit<WafExclusionRule, "id"> & { reason: string };

async function normalizeInput(input: WafExclusionInput): Promise<Normalized> {
  let normalized: Normalized;
  try {
    normalized = {
      ruleIds: validateExclusionRuleIds(input.ruleIds ?? input.ruleId),
      proxyHostId: input.proxyHostId ?? null,
      paths: normalizeExclusionPaths(input.paths ?? input.path),
      target: normalizeExclusionTarget(input.target),
      clientIps: normalizeExclusionClientIps(input.clientIps ?? input.clientIp),
      reason: normalizeExclusionReason(input.reason),
    };
  } catch (error) {
    if (error instanceof ExclusionInputError) {
      throw domainError(error.code, {}, { status: 400 });
    }
    throw error;
  }
  if (normalized.proxyHostId !== null && normalized.proxyHostId !== DASHBOARD_EXCLUSION_HOST_ID) {
    const host = await db.query.proxyHosts.findFirst({
      where: (table, { eq: same }) => same(table.id, normalized.proxyHostId as number),
    });
    if (!host) throw domainError("wafExclusionHostNotFound", {}, { status: 400 });
  }
  return normalized;
}

/** Order inside a list says nothing, so two sets naming the same things are the same set. */
function scopeKey(rule: Omit<WafExclusionRule, "id">): string {
  return JSON.stringify([
    [...rule.ruleIds].sort((a, b) => a - b),
    rule.proxyHostId,
    rule.paths.map((path) => `${path.type}:${path.value}`).sort(),
    rule.target,
    [...rule.clientIps].sort(),
  ]);
}

function sameScope(a: Omit<WafExclusionRule, "id">, b: Omit<WafExclusionRule, "id">): boolean {
  return scopeKey(a) === scopeKey(b);
}

/** How the audit log names a set. */
function ruleList(ruleIds: readonly number[]): string {
  return ruleIds.join(", ");
}

/**
 * Applies after a write; when Caddy refuses the result, `undo` restores the rows and the config
 * is applied again, so a refused exclusion never stays stored. An unreachable Caddy keeps the
 * write, which the monitor applies once Caddy is back.
 */
async function applyOrRollBack(undo: () => Promise<void>): Promise<void> {
  try {
    await applyCaddyConfig();
  } catch (error) {
    if (!(error instanceof CaddyApplyError) || error.code !== "CADDY_REJECTED") return;
    await undo();
    try {
      await applyCaddyConfig();
    } catch (reapplyError) {
      console.error("[waf] re-applying after a refused exclusion failed:", reapplyError);
    }
    throw domainError("wafExclusionRejected", {}, { status: 400 });
  }
}

export async function createWafExclusion(
  input: WafExclusionInput,
  actorUserId: number,
): Promise<WafExclusion> {
  const next = await normalizeInput(input);
  const current = await listWafExclusionRules();
  if (current.some((rule) => sameScope(rule, next))) {
    throw domainError("wafExclusionDuplicate", {}, { status: 409 });
  }
  // The next id is unknown until the insert; the dry run only needs one that is not taken.
  const probeId = Math.max(0, ...current.map((rule) => rule.id)) + 1;
  await assertWafLoads(await wafCandidatesForExclusions([...current, { ...next, id: probeId }]));

  const now = nowIso();
  const [record] = await db
    .insert(wafExclusions)
    .values({
      ...storedColumns(next),
      createdBy: actorUserId,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await applyOrRollBack(async () => {
    await db.delete(wafExclusions).where(eq(wafExclusions.id, record.id));
  });
  await logAuditEvent({
    userId: actorUserId,
    action: "create",
    entityType: "waf_exclusion",
    entityId: record.id,
    summary: `Added an exclusion for WAF rules ${ruleList(next.ruleIds)}`,
    data: { ...next },
  });
  return (await listWafExclusions()).find((row) => row.id === record.id)!;
}

export async function updateWafExclusion(
  id: number,
  input: WafExclusionInput,
  actorUserId: number,
): Promise<WafExclusion> {
  const current = await listWafExclusionRules();
  const existingRow = await db.query.wafExclusions.findFirst({
    where: (table, { eq: same }) => same(table.id, id),
  });
  if (!existingRow) throw domainError("wafExclusionNotFound", {}, { status: 404 });
  const next = await normalizeInput(input);
  if (current.some((rule) => rule.id !== id && sameScope(rule, next))) {
    throw domainError("wafExclusionDuplicate", {}, { status: 409 });
  }
  await assertWafLoads(
    await wafCandidatesForExclusions(
      current.map((rule) => (rule.id === id ? { ...next, id } : rule)),
    ),
  );
  await db
    .update(wafExclusions)
    .set({ ...storedColumns(next), updatedAt: nowIso() })
    .where(eq(wafExclusions.id, id));
  await applyOrRollBack(async () => {
    const { id: _id, ...previous } = existingRow;
    await db.update(wafExclusions).set(previous).where(eq(wafExclusions.id, id));
  });
  const before = { ...toRule(existingRow), reason: existingRow.reason };
  const { id: _beforeId, ...beforeRecord } = before;
  await logAuditEvent({
    userId: actorUserId,
    action: "update",
    entityType: "waf_exclusion",
    entityId: id,
    summary: `Changed the exclusion for WAF rules ${ruleList(next.ruleIds)}`,
    data: { before: beforeRecord, after: next },
    changes: diffAuditRecords(beforeRecord, next),
  });
  return (await listWafExclusions()).find((row) => row.id === id)!;
}

export async function deleteWafExclusion(id: number, actorUserId: number): Promise<void> {
  const existingRow = await db.query.wafExclusions.findFirst({
    where: (table, { eq: same }) => same(table.id, id),
  });
  if (!existingRow) throw domainError("wafExclusionNotFound", {}, { status: 404 });
  await db.delete(wafExclusions).where(eq(wafExclusions.id, id));
  await applyOrRollBack(async () => {
    await db.insert(wafExclusions).values(existingRow);
  });
  const rule = toRule(existingRow);
  await logAuditEvent({
    userId: actorUserId,
    action: "delete",
    entityType: "waf_exclusion",
    entityId: id,
    summary: `Removed the exclusion for WAF rules ${ruleList(rule.ruleIds)}`,
    data: rule,
  });
}

// ── Migration of the rule-id lists ────────────────────────────────────

function idsOf(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0),
    ),
  ];
}

/**
 * Moves the global and per-host `excluded_rule_ids` into exclusions, emptying the lists, so the
 * config does not change. Each list becomes one set. Idempotent: an id already excluded on its
 * own the same way is left out. Returns how many exclusions it created.
 */
export async function migrateLegacyWafSuppressions(): Promise<number> {
  const { getWafSettings, saveWafSettingsUnchecked } = await import("../settings");
  const existing = await listWafExclusionRules();
  const covered = (ruleId: number, proxyHostId: number | null) =>
    existing.some(
      (rule) =>
        rule.proxyHostId === proxyHostId &&
        rule.ruleIds.includes(ruleId) &&
        rule.paths.length === 0 &&
        rule.target === null &&
        rule.clientIps.length === 0,
    );
  const now = nowIso();
  let created = 0;
  const insert = async (ids: number[], proxyHostId: number | null) => {
    const ruleIds = ids.filter((id) => !covered(id, proxyHostId));
    if (ruleIds.length === 0) return;
    await db.insert(wafExclusions).values({
      ruleIds: JSON.stringify(ruleIds),
      proxyHostId,
      paths: "[]",
      target: null,
      clientIps: "[]",
      reason: "",
      createdBy: null,
      createdAt: now,
      updatedAt: now,
    });
    existing.push({ id: -1, ruleIds, proxyHostId, paths: [], target: null, clientIps: [] });
    created++;
  };

  const global = await getWafSettings();
  const globalIds = idsOf(global?.excluded_rule_ids);
  if (global && globalIds.length > 0) {
    await insert(globalIds, null);
    const { excluded_rule_ids: _legacy, ...rest } = global;
    await saveWafSettingsUnchecked(rest);
  }

  const hosts = await db.select({ id: proxyHosts.id, meta: proxyHosts.meta }).from(proxyHosts);
  for (const host of hosts) {
    if (!host.meta) continue;
    let meta: { waf?: { excluded_rule_ids?: unknown } };
    try {
      meta = JSON.parse(host.meta);
    } catch {
      continue;
    }
    const ids = idsOf(meta?.waf?.excluded_rule_ids);
    if (!meta?.waf || ids.length === 0) continue;
    await insert(ids, host.id);
    delete meta.waf.excluded_rule_ids;
    await db
      .update(proxyHosts)
      .set({ meta: JSON.stringify(meta) })
      .where(eq(proxyHosts.id, host.id));
  }

  if (created > 0) {
    await logAuditEvent({
      userId: null,
      action: "update",
      entityType: "waf_exclusion",
      entityId: null,
      summary: `Moved suppressed WAF rules into exclusions (${created})`,
    });
  }
  return created;
}
