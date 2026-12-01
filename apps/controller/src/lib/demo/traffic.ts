/**
 * Invented demo traffic: a seeded month, then live minutes, so every range has data. Shaped, not
 * uniform, because a flat chart teaches nobody what the dashboard is for.
 */
import type { L4ConnectionRow } from "@cpm/shared";
import type { TrafficEventRow, WafEventRow } from "../clickhouse/client";

type TrafficShare = { domain: string; share: number };

/** A host added in the demo gets the default. */
const DEMO_HOST_SHARES: Record<string, number> = {
  "jellyfin.example.com": 30,
  "photos.example.com": 18,
  "cloud.example.com": 15,
  "grafana.example.com": 10,
  "home.example.com": 9,
  "git.example.com": 7,
  "vault.example.com": 5,
  "status.example.com": 4,
  "paperless.example.com": 2,
};
const DEFAULT_SHARE = 4;

/** Requests an hour at the peak; everything scales off it. */
const PEAK_PER_HOUR = 900;

const COUNTRIES = [
  ["GB", 26],
  ["US", 22],
  ["DE", 13],
  ["NL", 8],
  ["FR", 7],
  ["SE", 5],
  ["PL", 4],
  ["ES", 4],
  ["CA", 3],
  ["BR", 3],
  ["IN", 3],
  ["AU", 2],
  ["JP", 2],
  ["IE", 2],
  ["IT", 2],
  ["NO", 1],
  ["ZA", 1],
] as const;

const AGENTS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36",
  "Jellyfin-Android/2.6.2",
  "curl/8.11.1",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
];

const PATHS = [
  "/",
  "/login",
  "/api/status",
  "/api/v1/items",
  "/assets/app.js",
  "/assets/app.css",
  "/media/library",
  "/media/stream",
  "/favicon.ico",
  "/health",
];

/** One CRS rule an attack trips: id, message, severity, file, the variable and what it matched. */
type DemoRuleMatch = readonly [number, string, string, string, string, string];

/**
 * Probes as the CRS sees them: most trip several rules at once, which is what the event detail,
 * the score and a suggested exclusion set are for. The last is a real user's rich-text save.
 */
const ATTACKS: readonly {
  method: string;
  uri: string;
  agent: string;
  rules: readonly DemoRuleMatch[];
}[] = [
  {
    method: "GET",
    uri: "/search?q=1' UNION SELECT username,password FROM users--",
    agent: "sqlmap/1.7.2#stable (https://sqlmap.org)",
    rules: [
      [
        942100,
        "SQL Injection Attack Detected via libinjection",
        "CRITICAL",
        "942-APPLICATION-ATTACK-SQLI",
        "ARGS:q",
        "1'U",
      ],
      [
        942190,
        "Detects MSSQL code execution and information gathering attempts",
        "CRITICAL",
        "942-APPLICATION-ATTACK-SQLI",
        "ARGS:q",
        "UNION SELECT",
      ],
      [
        942260,
        "Detects basic SQL authentication bypass attempts 2/3",
        "CRITICAL",
        "942-APPLICATION-ATTACK-SQLI",
        "ARGS:q",
        "' UNION SELECT username,",
      ],
      [
        913100,
        "Found User-Agent associated with security scanner",
        "CRITICAL",
        "913-SCANNER-DETECTION",
        "REQUEST_HEADERS:User-Agent",
        "sqlmap",
      ],
    ],
  },
  {
    method: "GET",
    uri: "/?id=<script>alert(1)</script>",
    agent: "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
    rules: [
      [
        941100,
        "XSS Attack Detected via libinjection",
        "CRITICAL",
        "941-APPLICATION-ATTACK-XSS",
        "ARGS:id",
        "XSS data found",
      ],
      [
        941110,
        "XSS Filter - Category 1: Script Tag Vector",
        "CRITICAL",
        "941-APPLICATION-ATTACK-XSS",
        "ARGS:id",
        "<script>",
      ],
      [
        941160,
        "NoScript XSS InjectionChecker: HTML Injection",
        "CRITICAL",
        "941-APPLICATION-ATTACK-XSS",
        "ARGS:id",
        "<script",
      ],
    ],
  },
  {
    method: "GET",
    uri: "/../../etc/passwd",
    agent: "curl/8.5.0",
    rules: [
      [
        930100,
        "Path Traversal Attack (/../) or (/.../)",
        "CRITICAL",
        "930-APPLICATION-ATTACK-LFI",
        "REQUEST_URI_RAW",
        "/../",
      ],
      [
        930110,
        "Path Traversal Attack (/../) or (/.../)",
        "CRITICAL",
        "930-APPLICATION-ATTACK-LFI",
        "REQUEST_URI",
        "/../",
      ],
      [
        930120,
        "OS File Access Attempt",
        "CRITICAL",
        "930-APPLICATION-ATTACK-LFI",
        "REQUEST_FILENAME",
        "etc/passwd",
      ],
      [
        932160,
        "Remote Command Execution: Unix Shell Code Found",
        "CRITICAL",
        "932-APPLICATION-ATTACK-RCE",
        "REQUEST_FILENAME",
        "etc/passwd",
      ],
    ],
  },
  {
    method: "GET",
    uri: "/index.php?cmd=;cat%20/etc/passwd",
    agent: "python-requests/2.32.3",
    rules: [
      [
        932100,
        "Remote Command Execution: Unix Command Injection",
        "CRITICAL",
        "932-APPLICATION-ATTACK-RCE",
        "ARGS:cmd",
        ";cat /etc/passwd",
      ],
      [
        930120,
        "OS File Access Attempt",
        "CRITICAL",
        "930-APPLICATION-ATTACK-LFI",
        "ARGS:cmd",
        "etc/passwd",
      ],
      [
        932160,
        "Remote Command Execution: Unix Shell Code Found",
        "CRITICAL",
        "932-APPLICATION-ATTACK-RCE",
        "ARGS:cmd",
        "etc/passwd",
      ],
    ],
  },
  {
    method: "GET",
    uri: "/.env",
    agent: "Mozilla/5.0 zgrab/0.x",
    rules: [
      [
        930130,
        "Restricted File Access Attempt",
        "CRITICAL",
        "930-APPLICATION-ATTACK-LFI",
        "REQUEST_FILENAME",
        "/.env",
      ],
      [
        913100,
        "Found User-Agent associated with security scanner",
        "CRITICAL",
        "913-SCANNER-DETECTION",
        "REQUEST_HEADERS:User-Agent",
        "zgrab",
      ],
    ],
  },
  {
    method: "GET",
    uri: "/wp-login.php",
    agent: "Mozilla/5.0 zgrab/0.x",
    rules: [
      [
        920350,
        "Host header is a numeric IP address",
        "WARNING",
        "920-PROTOCOL-ENFORCEMENT",
        "REQUEST_HEADERS:Host",
        "203.0.113.10",
      ],
    ],
  },
  {
    method: "POST",
    uri: "/api/posts",
    agent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15",
    rules: [
      [
        941100,
        "XSS Attack Detected via libinjection",
        "CRITICAL",
        "941-APPLICATION-ATTACK-XSS",
        "ARGS_POST:content",
        "<iframe src=https://video.example.com/embed/1>",
      ],
      [
        941160,
        "NoScript XSS InjectionChecker: HTML Injection",
        "CRITICAL",
        "941-APPLICATION-ATTACK-XSS",
        "ARGS_POST:content",
        "<iframe",
      ],
    ],
  },
];

/** The CRS's anomaly points per severity, and the default inbound threshold. */
const DEMO_POINTS: Record<string, number> = { CRITICAL: 5, ERROR: 4, WARNING: 3, NOTICE: 2 };
const DEMO_THRESHOLD = 5;

function attackScore(attack: (typeof ATTACKS)[number]): number {
  return attack.rules.reduce((sum, rule) => sum + (DEMO_POINTS[rule[2]] ?? 0), 0);
}

/** A Coraza audit record as the agent stores it: one message per rule, the evaluation last. */
function demoAuditRecord(
  attack: (typeof ATTACKS)[number],
  host: string,
  ip: string,
  ts: number,
  blocked: boolean,
  score: number,
): string {
  const id = `demo${ts.toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`;
  const messages = attack.rules.map(
    ([ruleId, msg, severity, file, variable, matched]) =>
      `[client "${ip}"] Coraza: Warning. ${msg} [file "@owasp_crs/REQUEST-${file}.conf"] ` +
      `[line "1"] [id "${ruleId}"] [msg "${msg}"] ` +
      `[data "Matched Data: ${matched} found within ${variable}: ${matched}"] ` +
      `[severity "${severity}"] [tag "paranoia-level/1"] [unique_id "${id}"]`,
  );
  if (score >= DEMO_THRESHOLD) {
    messages.push(
      `[client "${ip}"] Coraza: ${blocked ? "Access denied (phase 2)" : "Warning"}. Inbound Anomaly ` +
        `Score Exceeded (Total Score: ${score}) [file "@owasp_crs/REQUEST-949-BLOCKING-EVALUATION.conf"] ` +
        `[line "1"] [id "949110"] [msg "Inbound Anomaly Score Exceeded (Total Score: ${score})"] ` +
        `[severity "CRITICAL"] [unique_id "${id}"]`,
    );
  }
  return JSON.stringify({
    transaction: {
      id,
      timestamp: new Date(ts * 1000).toISOString(),
      unix_timestamp: ts * 1e9,
      client_ip: ip,
      client_port: 40_000 + Math.floor(Math.random() * 20_000),
      host_port: 443,
      server_id: host,
      is_interrupted: blocked,
      request: {
        method: attack.method,
        uri: attack.uri,
        protocol: "HTTP/1.1",
        headers: { host: [host], "user-agent": [attack.agent] },
      },
    },
    messages: messages.map((error_message) => ({ error_message })),
  });
}

const ATTACKER_COUNTRIES = ["CN", "RU", "US", "NL", "VN", "BR"] as const;

/** Documentation-range AS numbers, with invented names. */
const NETWORKS = [
  [64500, "Example Broadband"],
  [64501, "Example Mobile"],
  [64502, "Example Fibre"],
  [64503, "Example University"],
] as const;
const HOSTING_NETWORKS = [
  [64510, "Example Cloud"],
  [64511, "Example Hosting"],
] as const;

/** Most requests are quick; a few wait on a slow upstream. */
function duration(): number {
  const r = Math.random();
  if (r > 0.97) return Math.floor(800 + Math.random() * 4000);
  if (r > 0.8) return Math.floor(120 + Math.random() * 600);
  return Math.floor(4 + Math.random() * 90);
}

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)] as T;
}

function weighted<T>(entries: readonly (readonly [T, number])[]): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let cursor = Math.random() * total;
  for (const [value, weight] of entries) {
    cursor -= weight;
    if (cursor <= 0) return value;
  }
  return entries[0]![0];
}

function busyness(date: Date): number {
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  const daily = 0.15 + 0.85 * Math.max(0, Math.sin(((hour - 5) / 24) * Math.PI * 2) * 0.5 + 0.5);
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6 ? 0.65 : 1;
  return daily * weekend;
}

const IPV6_PREFIXES = ["2a02:8070", "2a01:4f8", "2600:1700", "2001:41d0", "2406:da14", "2c0f:f248"];

function randomIpv6(): string {
  const group = () => Math.floor(Math.random() * 0x10000).toString(16);
  const prefix = pick(IPV6_PREFIXES);
  // Privacy addresses fill all eight groups, the widest an address gets; servers sit at ::n.
  return Math.random() < 0.7
    ? `${prefix}:${group()}:${group()}:${group()}:${group()}:${group()}:${group()}`
    : `${prefix}:${group()}::${group()}`;
}

/** About a third IPv6, so the tables are seen with the widest addresses they hold. */
function randomIp(): string {
  if (Math.random() < 0.35) return randomIpv6();
  const octet = () => Math.floor(Math.random() * 254) + 1;
  return `${Math.floor(Math.random() * 180) + 20}.${octet()}.${octet()}.${octet()}`;
}

/** A fixed pool: one address per request would make unique visitors equal requests. */
const VISITOR_IPS = Array.from({ length: 3000 }, randomIp);
const REGULARS = 20;
/** A scanner comes back rather than arriving once. */
const ATTACKER_IPS = Array.from({ length: 60 }, randomIp);

function visitorIp(): string {
  const pool = Math.random() < 0.2 ? REGULARS : VISITOR_IPS.length;
  return VISITOR_IPS[Math.floor(Math.random() * pool)] as string;
}

function status(): number {
  const r = Math.random();
  if (r > 0.985) return pick([500, 502, 503, 504]);
  if (r > 0.94) return pick([404, 404, 404, 401, 403]);
  if (r > 0.9) return pick([301, 302, 304]);
  return 200;
}

/** An L4 host's listen port, which is all its connections are known by. */
type DemoL4Port = { protocol: "tcp" | "udp"; port: number };

/** Connections an hour at the peak, per port: far fewer than requests, and far longer. */
const L4_PEAK_PER_HOUR = 40;

function generateL4Connections(
  from: number,
  to: number,
  ports: readonly DemoL4Port[],
): L4ConnectionRow[] {
  const rows: L4ConnectionRow[] = [];
  for (let start = from; start < to; start += 3600) {
    const span = Math.min(3600, to - start);
    for (const { protocol, port } of ports) {
      const expected = L4_PEAK_PER_HOUR * busyness(new Date(start * 1000)) * (span / 3600);
      const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        // A few regulars hold most of the sessions, as a game server or a replica's clients do.
        const ip = Math.random() < 0.7 ? pick(VISITOR_IPS.slice(0, 8)) : visitorIp();
        rows.push({
          ts: start + Math.floor(Math.random() * span),
          network: protocol,
          port,
          client_ip: ip,
          country_code: weighted(COUNTRIES),
          bytes_in: Math.floor(2_000 + Math.random() * 400_000),
          bytes_out: Math.floor(20_000 + Math.random() * 8_000_000),
          duration_ms: Math.floor(1_000 + Math.random() * 1_800_000),
        });
      }
    }
  }
  return rows;
}

export function trafficShares(domains: string[]): TrafficShare[] {
  return domains.map((domain) => ({ domain, share: DEMO_HOST_SHARES[domain] ?? DEFAULT_SHARE }));
}

/** A fractional count rounds by chance: 0.4 requests is one request 40% of the time. */
export function generateTraffic(
  from: number,
  to: number,
  hosts: TrafficShare[],
): { traffic: TrafficEventRow[]; waf: WafEventRow[] } {
  const traffic: TrafficEventRow[] = [];
  const waf: WafEventRow[] = [];
  if (hosts.length === 0 || to <= from) return { traffic, waf };
  const hostEntries = hosts.map((host) => [host.domain, host.share] as const);

  for (let start = from; start < to; start += 3600) {
    const span = Math.min(3600, to - start);
    const expected = PEAK_PER_HOUR * busyness(new Date(start * 1000)) * (span / 3600);
    const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);

    for (let i = 0; i < count; i++) {
      const ts = start + Math.floor(Math.random() * span);
      const host = weighted(hostEntries);
      const code = status();
      const media = Math.random() < 0.15;
      const [asn, asnOrg] = pick(NETWORKS);
      // A sliver of ordinary traffic still meets a gate: a forgotten password, a burst of retries.
      const gate = Math.random();
      const outcome = gate > 0.996 ? "rate_limit" : gate > 0.99 ? "auth" : "served";
      traffic.push({
        ts,
        client_ip: visitorIp(),
        country_code: weighted(COUNTRIES),
        host,
        method: Math.random() > 0.86 ? "POST" : "GET",
        uri: pick(PATHS),
        status: outcome === "rate_limit" ? 429 : outcome === "auth" ? 401 : code,
        proto: Math.random() > 0.25 ? "HTTP/2.0" : Math.random() > 0.3 ? "HTTP/1.1" : "HTTP/3.0",
        bytes_sent: media
          ? Math.floor(Math.random() * 40_000_000) + 1_000_000
          : Math.floor(Math.random() * 180_000) + 400,
        user_agent: pick(AGENTS),
        is_blocked: false,
        duration_ms: duration(),
        outcome,
        asn,
        asn_org: asnOrg,
      });
    }

    // Scanners do not sleep.
    const expectedProbes = (span / 3600) * (6 + Math.random() * 10);
    const probes = Math.floor(expectedProbes) + (Math.random() < expectedProbes % 1 ? 1 : 0);
    for (let i = 0; i < probes; i++) {
      const ts = start + Math.floor(Math.random() * span);
      const host = weighted(hostEntries);
      const ip = pick(ATTACKER_IPS);
      const country = pick(ATTACKER_COUNTRIES);
      const attack = pick(ATTACKS);
      const { uri, method } = attack;
      const [ruleId, message, severity] = attack.rules[0];
      const score = attackScore(attack);
      // Over the threshold blocks, but for the odd host left in detection mode.
      const blocked = score >= DEMO_THRESHOLD && Math.random() < 0.9;
      const [asn, asnOrg] = method === "POST" ? pick(NETWORKS) : pick(HOSTING_NETWORKS);
      waf.push({
        ts,
        host,
        client_ip: ip,
        country_code: country,
        rule_id: ruleId,
        rule_message: message,
        severity,
        raw_data: demoAuditRecord(attack, host, ip, ts, blocked, score),
        blocked,
        method,
        uri,
      });
      traffic.push({
        ts,
        client_ip: ip,
        country_code: country,
        host,
        method,
        uri,
        status: blocked ? 403 : method === "POST" ? 201 : 404,
        proto: "HTTP/1.1",
        bytes_sent: 0,
        user_agent: attack.agent,
        is_blocked: blocked,
        duration_ms: Math.floor(1 + Math.random() * 6),
        outcome: blocked ? "waf" : "served",
        asn,
        asn_org: asnOrg,
      });
    }
  }

  return { traffic, waf };
}

/** An hour at a time, so a month never sits in memory. */
export async function writeDemoTraffic(
  from: number,
  to: number,
  hosts: TrafficShare[],
  l4Ports: readonly DemoL4Port[] = [],
): Promise<{ traffic: number; waf: number; l4: number }> {
  const { insertL4Events, insertTrafficEvents, insertWafEvents } = await import(
    "../clickhouse/client"
  );
  const written = { traffic: 0, waf: 0, l4: 0 };
  for (let start = from; start < to; start += 3600) {
    const end = Math.min(start + 3600, to);
    const { traffic, waf } = generateTraffic(start, end, hosts);
    const l4 = generateL4Connections(start, end, l4Ports);
    await insertTrafficEvents(traffic, "demo");
    await insertWafEvents(waf, "demo");
    await insertL4Events(l4, "demo");
    written.traffic += traffic.length;
    written.waf += waf.length;
    written.l4 += l4.length;
  }
  return written;
}

async function servedDomains(): Promise<string[]> {
  const { listProxyHosts } = await import("../models/proxy-hosts");
  const hosts = await listProxyHosts();
  return hosts.filter((host) => host.enabled).flatMap((host) => host.domains);
}

/** Each enabled L4 host's first port: a range's others would only repeat it. */
export async function servedL4Ports(): Promise<DemoL4Port[]> {
  const [{ listL4ProxyHosts }, { splitHostPortRange }] = await Promise.all([
    import("../models/l4-proxy-hosts"),
    import("../caddy/utils"),
  ]);
  return (await listL4ProxyHosts()).flatMap((host) => {
    const range = host.enabled ? splitHostPortRange(host.listenAddress) : null;
    return range ? [{ protocol: host.protocol, port: range.start }] : [];
  });
}

const TICK_MS = 60_000;
/** A demo left off for longer than this restarts from a window this wide, not from the beginning. */
const MAX_BACKFILL_S = 30 * 86400;

type Global = typeof globalThis & { __CPM_DEMO_TRAFFIC__?: ReturnType<typeof setInterval> };

/** Backfills downtime, then adds each minute. SQLite store only: a real ClickHouse is not ours. */
export async function startLiveDemoTraffic(): Promise<void> {
  const global = globalThis as Global;
  if (global.__CPM_DEMO_TRAFFIC__) return;
  const { usesSqliteAnalytics, isAnalyticsEnabled } = await import("../clickhouse/client");
  if (!(await usesSqliteAnalytics()) || !(await isAnalyticsEnabled())) return;
  const { latestEventTs } = await import("../clickhouse/sqlite-store");

  let last = Math.floor(Date.now() / 1000);
  const latest = latestEventTs();
  // Empty: seeded before analytics existed, or with --no-seed.
  if (latest === null || latest < last) {
    const from =
      latest === null ? last - MAX_BACKFILL_S : Math.max(latest + 1, last - MAX_BACKFILL_S);
    const written = await writeDemoTraffic(
      from,
      last,
      trafficShares(await servedDomains()),
      await servedL4Ports(),
    );
    if (written.traffic > 0)
      console.log(`Demo traffic: filled ${written.traffic} events since the last run`);
  }

  global.__CPM_DEMO_TRAFFIC__ = setInterval(() => {
    const now = Math.floor(Date.now() / 1000);
    const from = last;
    last = now;
    void Promise.all([servedDomains(), servedL4Ports()])
      .then(([domains, ports]) => writeDemoTraffic(from, now, trafficShares(domains), ports))
      .catch((error) => console.warn("Demo traffic tick failed:", error));
  }, TICK_MS);
  global.__CPM_DEMO_TRAFFIC__.unref?.();
}
