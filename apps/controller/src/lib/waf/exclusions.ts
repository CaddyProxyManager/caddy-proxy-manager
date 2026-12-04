/**
 * Scoped WAF exclusion sets: rules switched off everywhere, on one host, under some paths, for one
 * variable, or for some client ranges. Client safe: the form normalises a value the way the save does.
 */

/** The anomaly-score decisions: excluding one turns the CRS's blocking off altogether. */
export const PROTECTED_RULE_IDS: readonly number[] = [949110, 949111, 959100, 959101];

/** Far above every range a rule set registers, so a generated id never meets a real rule. */
export const WAF_EXCLUSION_RULE_ID_BASE = 1_900_000_000;

/** The dashboard host's id in a rule's proxyHostId; the same value as DASHBOARD_HOST_ID. */
export const DASHBOARD_EXCLUSION_HOST_ID = -1;

const MAX_RULE_ID = 2_147_483_647;
const MAX_EXCLUSION_PATH = 512;
export const MAX_EXCLUSION_REASON = 2000;
export const MAX_EXCLUSION_RULE_IDS = 100;
export const MAX_EXCLUSION_PATHS = 20;
export const MAX_EXCLUSION_CLIENT_IPS = 50;

export const EXCLUSION_PATH_TYPES = ["exact", "prefix", "regex"] as const;
export type WafExclusionPathType = (typeof EXCLUSION_PATH_TYPES)[number];

/** Exact and prefix values are decoded paths; a regex is RE2, matched against the decoded path. */
export type WafExclusionPath = { type: WafExclusionPathType; value: string };

/** What the config build needs of an exclusion set. Every list but ruleIds may be empty. */
export type WafExclusionRule = {
  id: number;
  ruleIds: number[];
  proxyHostId: number | null;
  /** Any one matching is enough; empty is every path. */
  paths: WafExclusionPath[];
  target: string | null;
  /**
   * Addresses or CIDR ranges REMOTE_ADDR must match one of; empty is every client. coraza-caddy
   * >= 2.6 fills REMOTE_ADDR from Caddy's client_ip, so the server's trusted proxies apply.
   */
  clientIps: string[];
};

/**
 * What the dashboard cannot work without, so no one can remove it and it is not stored. 920420
 * refuses the content types the app's own POSTs (server actions, uploads) are sent with. The ids
 * sit apart from the stored serial, which the generated rule ids are built from.
 */
export const DASHBOARD_MANDATORY_EXCLUSIONS: readonly WafExclusionRule[] = [
  {
    id: 200_000_001,
    ruleIds: [920420],
    proxyHostId: DASHBOARD_EXCLUSION_HOST_ID,
    paths: [],
    target: null,
    clientIps: [],
  },
];

/** The exclusions a dashboard handler applies: its own and the global ones, plus the mandatory. */
export function dashboardExclusions(
  exclusions: readonly WafExclusionRule[],
  overridesGlobal = false,
): WafExclusionRule[] {
  return [
    ...exclusionsFor(exclusions, DASHBOARD_EXCLUSION_HOST_ID, overridesGlobal),
    ...DASHBOARD_MANDATORY_EXCLUSIONS,
  ];
}

type ExclusionErrorCode =
  | "wafExclusionRuleIdInvalid"
  | "wafExclusionRuleProtected"
  | "wafExclusionRuleIdsRequired"
  | "wafExclusionTooMany"
  | "wafExclusionPathInvalid"
  | "wafExclusionPathRegexInvalid"
  | "wafExclusionTargetInvalid"
  | "wafExclusionClientIpInvalid"
  | "wafExclusionReasonTooLong";

export class ExclusionInputError extends Error {
  constructor(readonly code: ExclusionErrorCode) {
    super(code);
    this.name = "ExclusionInputError";
  }
}

export function validateExclusionRuleId(value: unknown): number {
  const id = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || id > MAX_RULE_ID) {
    throw new ExclusionInputError("wafExclusionRuleIdInvalid");
  }
  if (PROTECTED_RULE_IDS.includes(id)) throw new ExclusionInputError("wafExclusionRuleProtected");
  return id;
}

/** Pasted text split on commas, semicolons and whitespace; a list passes through. */
export function splitExclusionList(raw: unknown): unknown[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string") return [raw];
  return raw.split(/[\s,;]+/).filter(Boolean);
}

/** Refused before each entry is checked, so a huge list costs nothing; repeats get some room. */
function bounded<T>(list: T[], max: number): T[] {
  if (list.length > max * 4) throw new ExclusionInputError("wafExclusionTooMany");
  return list;
}

/** Deduplicated in the order given; at least one. */
export function validateExclusionRuleIds(raw: unknown): number[] {
  const entries = bounded(splitExclusionList(raw), MAX_EXCLUSION_RULE_IDS);
  const ids = [...new Set(entries.map(validateExclusionRuleId))];
  if (ids.length === 0) throw new ExclusionInputError("wafExclusionRuleIdsRequired");
  if (ids.length > MAX_EXCLUSION_RULE_IDS) throw new ExclusionInputError("wafExclusionTooMany");
  return ids;
}

/**
 * Decoded once, as Go hands Coraza the path, then dot-segments and repeated slashes resolved as
 * `t:normalisePath` resolves them at match time. A trailing `*` makes it a prefix.
 */
export function normalizeExclusionPath(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw new ExclusionInputError("wafExclusionPathInvalid");
  let value = raw.trim();
  if (!value) return null;
  // A path pasted from an event carries its query, which REQUEST_FILENAME never has.
  value = value.replace(/[?#].*$/s, "");
  const prefix = value.endsWith("*");
  if (prefix) value = value.slice(0, -1);
  try {
    value = decodeURIComponent(value);
  } catch {
    throw new ExclusionInputError("wafExclusionPathInvalid");
  }
  if (!value.startsWith("/")) throw new ExclusionInputError("wafExclusionPathInvalid");
  // Inside a quoted operator: a quote or backslash ends it, whitespace splits it, %{ is a macro.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
  if (/[\s"\\\u0000-\u001f\u007f*]|%\{/.test(value)) {
    throw new ExclusionInputError("wafExclusionPathInvalid");
  }
  const trailingSlash = value.length > 1 && value.endsWith("/");
  const segments: string[] = [];
  for (const segment of value.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  let normalized = `/${segments.join("/")}`;
  if (trailingSlash && normalized !== "/") normalized += "/";
  if (prefix) normalized += "*";
  if (normalized.length > MAX_EXCLUSION_PATH) {
    throw new ExclusionInputError("wafExclusionPathInvalid");
  }
  return normalized;
}

/**
 * A stored path as the save left it. Not re-normalised, since it is already decoded and a `%` in
 * it would not decode twice; only what could leave the quoted operator is refused.
 */
export function checkStoredExclusionPath(path: string | null): string | null {
  if (path === null || path === "") return null;
  const body = path.endsWith("*") ? path.slice(0, -1) : path;
  if (
    typeof path !== "string" ||
    !body.startsWith("/") ||
    path.length > MAX_EXCLUSION_PATH ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
    /[\s"\\\u0000-\u001f\u007f*]|%\{/.test(body)
  ) {
    throw new ExclusionInputError("wafExclusionPathInvalid");
  }
  return path;
}

// What JavaScript compiles and RE2 refuses: lookaround, backreferences, atomic groups, \u and \c.
// An import is never dry-run by Coraza, so this check is all that stands before Caddy.
const RE2_UNSUPPORTED = /\(\?<?[=!]|\(\?>|\\[1-9]|\\k<|\\[uc]/;
// RE2's inline flags, which JavaScript refuses; dropped for the compile check alone.
const RE2_FLAGS = /\(\?[imsU]+\)/g;
const RE2_FLAG_GROUP = /\(\?[imsU]*(?:-[imsU]+)?:/g;

/**
 * Inside a quoted operator a quote ends it, whitespace and control characters split it, `%{` is a
 * macro and a trailing backslash escapes the closing quote.
 */
export function normalizeExclusionRegex(raw: unknown): string {
  if (typeof raw !== "string") throw new ExclusionInputError("wafExclusionPathRegexInvalid");
  const value = raw.trim();
  if (
    !value ||
    value.length > MAX_EXCLUSION_PATH ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
    /[\s"\u0000-\u001f\u007f]|%\{/.test(value) ||
    /\\$/.test(value.replace(/\\\\/g, "")) ||
    RE2_UNSUPPORTED.test(value)
  ) {
    throw new ExclusionInputError("wafExclusionPathRegexInvalid");
  }
  try {
    new RegExp(value.replace(RE2_FLAGS, "").replace(RE2_FLAG_GROUP, "(?:"));
  } catch {
    throw new ExclusionInputError("wafExclusionPathRegexInvalid");
  }
  return value;
}

function typedPath(path: string): WafExclusionPath {
  return path.endsWith("*")
    ? { type: "prefix", value: path.slice(0, -1) }
    : { type: "exact", value: path };
}

/**
 * One path of a set: `{ type, value }`, or text where a trailing `*` is a prefix. An exact or
 * prefix value is normalised as a lone path always was; blank is none.
 */
export function normalizeExclusionPathEntry(raw: unknown): WafExclusionPath | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    const path = normalizeExclusionPath(raw);
    return path === null ? null : typedPath(path);
  }
  if (typeof raw !== "object") throw new ExclusionInputError("wafExclusionPathInvalid");
  const { type, value } = raw as { type?: unknown; value?: unknown };
  if (typeof value !== "string") throw new ExclusionInputError("wafExclusionPathInvalid");
  if (!value.trim()) return null;
  if (type === "regex") return { type, value: normalizeExclusionRegex(value) };
  if (type !== "exact" && type !== "prefix") {
    throw new ExclusionInputError("wafExclusionPathInvalid");
  }
  // A `*` typed in prefix mode is the prefix itself, not a second marker.
  const path = normalizeExclusionPath(
    type === "prefix" ? `${value.trim().replace(/\*$/, "")}*` : value,
  );
  return path === null ? null : typedPath(path);
}

/** Deduplicated in the order given; empty is every path. */
export function normalizeExclusionPaths(raw: unknown): WafExclusionPath[] {
  const list = bounded(
    raw === null || raw === undefined ? [] : Array.isArray(raw) ? raw : [raw],
    MAX_EXCLUSION_PATHS,
  );
  const seen = new Set<string>();
  const paths: WafExclusionPath[] = [];
  for (const entry of list) {
    const path = normalizeExclusionPathEntry(entry);
    if (!path || seen.has(`${path.type}:${path.value}`)) continue;
    seen.add(`${path.type}:${path.value}`);
    paths.push(path);
  }
  if (paths.length > MAX_EXCLUSION_PATHS) throw new ExclusionInputError("wafExclusionTooMany");
  return paths;
}

/** Stored paths as the save left them: only what could leave the quoted operator is refused. */
export function checkStoredExclusionPaths(raw: unknown): WafExclusionPath[] {
  if (!Array.isArray(raw)) throw new ExclusionInputError("wafExclusionPathInvalid");
  if (raw.length > MAX_EXCLUSION_PATHS) throw new ExclusionInputError("wafExclusionTooMany");
  return raw.map((entry): WafExclusionPath => {
    const { type, value } = (entry ?? {}) as { type?: unknown; value?: unknown };
    if (type === "regex") return { type, value: normalizeExclusionRegex(value) };
    if (
      (type !== "exact" && type !== "prefix") ||
      typeof value !== "string" ||
      !value ||
      value.endsWith("*")
    ) {
      throw new ExclusionInputError("wafExclusionPathInvalid");
    }
    checkStoredExclusionPath(value);
    return { type, value };
  });
}

/**
 * A stored row from before sets, which held one rule id, path and client, in the columns that
 * replaced them; a row already in sets is returned as it is. For a backup or an export file.
 */
export function upgradeLegacyExclusionRow(row: Record<string, unknown>): Record<string, unknown> {
  if (row.ruleIds !== undefined || row.ruleId === undefined) return row;
  const { ruleId, path, clientIp, ...rest } = row;
  const stored = typeof path === "string" && path ? path : null;
  return {
    ...rest,
    ruleIds: JSON.stringify([ruleId]),
    paths: JSON.stringify(stored ? [typedPath(stored)] : []),
    clientIps: JSON.stringify(typeof clientIp === "string" && clientIp ? [clientIp] : []),
  };
}

/** Collections a request rule can be told to skip; a key never holds what ends an action list. */
export const TARGET_COLLECTIONS = [
  "ARGS",
  "ARGS_GET",
  "ARGS_POST",
  "ARGS_NAMES",
  "ARGS_GET_NAMES",
  "ARGS_POST_NAMES",
  "REQUEST_COOKIES",
  "REQUEST_COOKIES_NAMES",
  "REQUEST_HEADERS",
  "REQUEST_HEADERS_NAMES",
  "REQUEST_BODY",
  "REQUEST_URI",
  "REQUEST_URI_RAW",
  "REQUEST_FILENAME",
  "REQUEST_BASENAME",
  "REQUEST_LINE",
  "QUERY_STRING",
  "FILES",
  "FILES_NAMES",
  "XML",
] as const;
export type TargetCollection = (typeof TARGET_COLLECTIONS)[number];

/** The collections whose members are named; the rest are one value, so a key means nothing. */
export const KEYED_TARGET_COLLECTIONS: readonly TargetCollection[] = [
  "ARGS",
  "ARGS_GET",
  "ARGS_POST",
  "ARGS_NAMES",
  "ARGS_GET_NAMES",
  "ARGS_POST_NAMES",
  "REQUEST_COOKIES",
  "REQUEST_COOKIES_NAMES",
  "REQUEST_HEADERS",
  "REQUEST_HEADERS_NAMES",
  "FILES",
  "FILES_NAMES",
  "XML",
];

const TARGET = /^([A-Za-z_]+)(?::([A-Za-z0-9_.\-[\]]{1,128}))?$/;

export function normalizeExclusionTarget(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw new ExclusionInputError("wafExclusionTargetInvalid");
  const value = raw.trim();
  if (!value) return null;
  const match = TARGET.exec(value);
  const collection = match?.[1]?.toUpperCase();
  if (!match || !(TARGET_COLLECTIONS as readonly string[]).includes(collection ?? "")) {
    throw new ExclusionInputError("wafExclusionTargetInvalid");
  }
  return match[2] ? `${collection}:${match[2]}` : (collection as string);
}

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/;

/** Without node:net, which the form's bundle has no polyfill for; zone ids are refused. */
function isIpv6(text: string): boolean {
  if (!text.includes(":") || !/^[0-9a-f:.]+$/.test(text)) return false;
  let body = text;
  const tail = text.slice(text.lastIndexOf(":") + 1);
  if (tail.includes(".")) {
    if (!IPV4.test(tail)) return false;
    body = `${text.slice(0, text.length - tail.length)}0:0`;
  }
  const halves = body.split("::");
  if (halves.length > 2) return false;
  const groups = halves.map((half) => (half === "" ? [] : half.split(":")));
  if (!groups.flat().every((group) => IPV6_GROUP.test(group))) return false;
  const count = groups.flat().length;
  return halves.length === 1 ? count === 8 : count <= 7;
}

/**
 * One IPv4 or IPv6 address, or a CIDR range of either; a full-length prefix is the bare address.
 * Only hex digits, dots, colons and a slash survive, so it never leaves the quoted operator.
 */
export function normalizeExclusionClientIp(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw new ExclusionInputError("wafExclusionClientIpInvalid");
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  const [address, prefix, ...rest] = value.split("/");
  const bits = IPV4.test(address) ? 32 : isIpv6(address) ? 128 : 0;
  if (bits === 0 || rest.length > 0) throw new ExclusionInputError("wafExclusionClientIpInvalid");
  if (prefix === undefined) return address;
  if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > bits) {
    throw new ExclusionInputError("wafExclusionClientIpInvalid");
  }
  return Number(prefix) === bits ? address : `${address}/${Number(prefix)}`;
}

/** Deduplicated in the order given; empty is every client. */
export function normalizeExclusionClientIps(raw: unknown): string[] {
  const ips = [
    ...new Set(
      bounded(splitExclusionList(raw), MAX_EXCLUSION_CLIENT_IPS)
        .map(normalizeExclusionClientIp)
        .filter((ip): ip is string => ip !== null),
    ),
  ];
  if (ips.length > MAX_EXCLUSION_CLIENT_IPS) throw new ExclusionInputError("wafExclusionTooMany");
  return ips;
}

export function normalizeExclusionReason(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length > MAX_EXCLUSION_REASON) {
    throw new ExclusionInputError("wafExclusionReasonTooLong");
  }
  return value;
}

/**
 * The exclusions a handler applies: every global one, and the host's own. A host overriding the
 * global WAF takes nothing global from it, its exclusions included, as rule-id lists never did.
 */
export function exclusionsFor(
  exclusions: readonly WafExclusionRule[],
  proxyHostId: number | null,
  overridesGlobal = false,
): WafExclusionRule[] {
  return exclusions.filter((exclusion) =>
    exclusion.proxyHostId === null
      ? !overridesGlobal
      : proxyHostId !== null && exclusion.proxyHostId === proxyHostId,
  );
}

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/** A lone exact or prefix path keeps its plain operator; anything more is one alternation. */
function pathOperator(paths: readonly WafExclusionPath[]): string | null {
  if (paths.length === 0) return null;
  if (paths.length === 1) {
    const [only] = paths;
    if (only.type === "exact") return `@streq ${only.value}`;
    if (only.type === "prefix") return `@beginsWith ${only.value}`;
    return `@rx ${only.value}`;
  }
  const alternatives = paths.map((path) => {
    if (path.type === "regex") return `(?:${path.value})`;
    const escaped = path.value.replace(REGEX_SPECIAL, "\\$&");
    return path.type === "exact" ? `^${escaped}$` : `^${escaped}`;
  });
  return `@rx ${alternatives.join("|")}`;
}

/**
 * `removeIds` load-time removals, placed after the CRS as excluded_rule_ids always were; `rules`
 * runtime `ctl`s, placed before the rules they narrow, since a ctl only reaches rules still to run.
 * A set is one generated rule, with a ctl for each of its rule ids.
 */
export function exclusionDirectives(exclusions: readonly WafExclusionRule[]): {
  removeIds: number[];
  rules: string[];
} {
  const removeIds: number[] = [];
  const rules: string[] = [];
  const sorted = [...exclusions].sort((a, b) => a.id - b.id);
  for (const stored of sorted) {
    // Checked again here: an import or a restore writes rows without the save path's checks.
    let exclusion: WafExclusionRule;
    try {
      exclusion = {
        ...stored,
        ruleIds: validateExclusionRuleIds(stored.ruleIds),
        paths: checkStoredExclusionPaths(stored.paths),
        target: normalizeExclusionTarget(stored.target),
        clientIps: normalizeExclusionClientIps(stored.clientIps),
      };
    } catch {
      console.warn(`[waf] skipped exclusion ${stored.id}: it is not a valid exclusion`);
      continue;
    }
    const ctl = exclusion.ruleIds
      .map((ruleId) =>
        exclusion.target
          ? `ctl:ruleRemoveTargetById=${ruleId};${exclusion.target}`
          : `ctl:ruleRemoveById=${ruleId}`,
      )
      .join(",");
    const meta = `id:${WAF_EXCLUSION_RULE_ID_BASE + exclusion.id},phase:1,pass,t:none,nolog`;
    const operator = pathOperator(exclusion.paths);
    const pathRule = (actions: string) =>
      `SecRule REQUEST_FILENAME "${operator}" "${actions.replace("t:none", "t:none,t:normalisePath")}"`;
    if (exclusion.clientIps.length > 0) {
      // The ctl sits in the last link, so it runs only once the whole chain has matched.
      const ipRule = `SecRule REMOTE_ADDR "@ipMatch ${exclusion.clientIps.join(",")}"`;
      rules.push(
        operator
          ? [`${ipRule} "${meta},chain"`, `  ${pathRule(`t:none,${ctl}`)}`].join("\n")
          : `${ipRule} "${meta},${ctl}"`,
      );
    } else if (operator) {
      rules.push(pathRule(`${meta},${ctl}`));
    } else if (exclusion.target) {
      rules.push(`SecAction "${meta},${ctl}"`);
    } else {
      removeIds.push(...exclusion.ruleIds);
    }
  }
  return { removeIds: [...new Set(removeIds)], rules };
}
