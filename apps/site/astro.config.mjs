// @ts-check
import { copyFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import starlight from "@astrojs/starlight";
import catppuccin from "@catppuccin/starlight";
import { defineConfig } from "astro/config";

/** @param {string} path */
const controller = (path) => fileURLToPath(new URL(`../controller/${path}`, import.meta.url));

/** Inlined the way the controller's vite.config.ts does, so the sign-in demo shows its version. */
const { version: controllerVersion } = createRequire(import.meta.url)("../controller/package.json");

/**
 * Starlight's sitemap is `sitemap-index.xml`; `/sitemap.xml` is where crawlers and people look
 * first. Copied rather than redirected: Pages can't redirect, and a crawler may not follow one.
 */
function sitemapAlias() {
  return {
    name: "sitemap-alias",
    hooks: {
      /** @param {{ dir: URL }} options */
      "astro:build:done": async ({ dir }) => {
        await copyFile(new URL("sitemap-index.xml", dir), new URL("sitemap.xml", dir));
      },
    },
  };
}

/**
 * The stable site at caddyproxy.com, or dev.caddyproxy.com from main (site.yml). `||`: CI passes an
 * unset input as the empty string. Only the stable site is indexed, so search never lands on
 * unreleased docs; the dev robots.txt allows crawling, or the `noindex` would go unread.
 */
const site = process.env.SITE_URL || "https://caddyproxy.com";
const indexed = site === "https://caddyproxy.com";

function robots() {
  return {
    name: "robots",
    hooks: {
      /** @param {{ dir: URL }} options */
      "astro:build:done": async ({ dir }) => {
        const lines = ["User-agent: *", "Allow: /", ""];
        if (indexed) lines.push(`Sitemap: ${site}/sitemap.xml`, "");
        await writeFile(new URL("robots.txt", dir), lines.join("\n"));
      },
    },
  };
}

/**
 * Shims `./actions` under the folders listed here only. A plugin, since an alias on a relative
 * specifier would catch every `./actions`, and the rest stay undemoable on purpose (see AGENTS.md).
 */
function relativeActionsShim() {
  /** @type {[string, string][]} */
  const folders = [
    ["src/app/setup/", "./src/demos/shims/setup-actions.ts"],
    ["src/app/(dashboard)/access-lists/", "./src/demos/shims/access-list-actions.ts"],
  ].map(([folder, shim]) => [
    controller(folder).replaceAll("\\", "/"),
    // Slashed as Vite's own ids are, or a demo importing the shim directly gets a second copy.
    fileURLToPath(new URL(shim, import.meta.url)).replaceAll("\\", "/"),
  ]);
  return {
    name: "cpm-relative-actions-shim",
    enforce: /** @type {const} */ ("pre"),
    /**
     * @param {string} source
     * @param {string | undefined} importer
     */
    resolveId(source, importer) {
      if (source !== "./actions" || !importer) return null;
      const from = importer.replaceAll("\\", "/");
      return folders.find(([folder]) => from.startsWith(folder))?.[1] ?? null;
    },
  };
}

/**
 * `satteri` is a direct dependency on purpose: Starlight's native binding is `require`d from a
 * prerender chunk in `dist/`, which cannot see bun's `.bun/node_modules`. Remove it and the build
 * fails with "Cannot find native binding".
 */

/**
 * At the domain's root, which the docs' `/features/...` links assume. The stable domain is set in
 * the repository's Pages settings: a site deployed by Actions ignores a CNAME file.
 */
export default defineConfig({
  site,
  base: "/",
  integrations: [
    react(),
    starlight({
      title: "Caddy Proxy Manager",
      head: indexed ? [] : [{ tag: "meta", attrs: { name: "robots", content: "noindex" } }],
      description:
        "A web interface for Caddy Server: reverse proxy, WAF, automatic HTTPS, mTLS, forward auth, geo blocking, L4 TCP/UDP proxying, traffic analytics and a GraphQL API.",
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/CaddyProxyManager/caddy-proxy-manager",
        },
      ],
      editLink: {
        baseUrl: "https://github.com/CaddyProxyManager/caddy-proxy-manager/edit/main/apps/site/",
      },
      /*
       * Its CSS is appended after demo.css, which only reads --sl-color-*. It depends on Starlight
       * outright, not as a peer; the root package.json `overrides` pins one copy, or typecheck
       * walks a second one's uncompiled internals.
       */
      plugins: [
        catppuccin({
          dark: { flavor: "mocha", accent: "lavender" },
          light: { flavor: "latte", accent: "lavender" },
        }),
      ],
      customCss: ["./src/styles/theme.css", "./src/styles/demo.css"],
      /*
       * Wrapped: a block that scrolls gets an unnamed role="region" from Expressive Code, and a
       * page with two of them has landmarks nobody can tell apart.
       */
      expressiveCode: { defaultProps: { wrap: true } },
      // Hand-ordered: the order a newcomer should meet the pages, not the directory's.
      sidebar: [
        {
          label: "Start here",
          items: [
            { label: "What it is", slug: "start/what-it-is" },
            { label: "Install", slug: "start/install" },
            { label: "Without internet access", slug: "start/offline" },
            { label: "First run", slug: "start/first-run" },
            { label: "Database", slug: "start/database" },
          ],
        },
        {
          label: "Traffic",
          items: [
            { label: "Reverse proxy", slug: "features/reverse-proxy" },
            { label: "L4 TCP/UDP proxy", slug: "features/l4-proxy" },
            { label: "Host history", slug: "features/host-history" },
            { label: "Certificates & HTTPS", slug: "features/certificates" },
            { label: "Dashboard host", slug: "features/dashboard-host" },
          ],
        },
        {
          label: "Protection",
          items: [
            { label: "WAF", slug: "features/waf" },
            { label: "Security events", slug: "features/security" },
            { label: "Geo blocking", slug: "features/geo-blocking" },
            { label: "CrowdSec", slug: "features/crowdsec" },
            { label: "Bot challenge", slug: "features/bot-challenge" },
            { label: "Access lists & mTLS", slug: "features/access-control" },
            { label: "Forward auth", slug: "features/forward-auth" },
          ],
        },
        {
          label: "Operations",
          items: [
            { label: "Overview", slug: "features/overview" },
            { label: "Analytics", slug: "features/analytics" },
            { label: "Settings", slug: "features/settings" },
            { label: "Backups", slug: "features/backups" },
            { label: "Alerts", slug: "features/alerts" },
            { label: "Email", slug: "features/email" },
            { label: "Users, roles & groups", slug: "features/users-and-groups" },
            { label: "SCIM provisioning", slug: "features/scim-provisioning" },
            { label: "Access reviews", slug: "features/access-reviews" },
            { label: "Change approvals", slug: "features/change-approvals" },
            { label: "The agent", slug: "features/agent" },
            { label: "High availability", slug: "features/high-availability" },
            { label: "Caddy build", slug: "features/caddy-build" },
            { label: "Tailscale", slug: "features/tailscale" },
            { label: "API", slug: "features/api" },
            { label: "Audit log", slug: "features/audit-log" },
            { label: "Audit streaming", slug: "features/audit-streaming" },
          ],
        },
      ],
    }),
    sitemapAlias(),
    robots(),
  ],

  vite: {
    plugins: [relativeActionsShim()],
    resolve: {
      /**
       * Three controller tsconfig paths repeated (`@/*` is unused by demos), plus shims for
       * next-intl, next/link, next/navigation, the auth client, full page loads, the host and
       * overview actions, and the editors' URL section links. The shims must precede the `@/src/` alias,
       * which would otherwise match first.
       */
      alias: [
        {
          find: /^@\/src\/lib\/auth\/client$/,
          replacement: fileURLToPath(new URL("./src/demos/shims/auth-client.ts", import.meta.url)),
        },
        {
          find: /^@\/src\/lib\/browser\/navigation$/,
          replacement: fileURLToPath(
            new URL("./src/demos/shims/browser-navigation.ts", import.meta.url),
          ),
        },
        {
          find: /^@\/src\/app\/\(dashboard\)\/proxy-hosts\/actions$/,
          replacement: fileURLToPath(
            new URL("./src/demos/shims/proxy-host-actions.ts", import.meta.url),
          ),
        },
        {
          find: /^@\/src\/app\/\(dashboard\)\/overview-actions$/,
          replacement: fileURLToPath(
            new URL("./src/demos/shims/overview-actions.ts", import.meta.url),
          ),
        },
        {
          find: /^@\/src\/app\/\(dashboard\)\/l4-proxy-hosts\/actions$/,
          replacement: fileURLToPath(new URL("./src/demos/shims/l4-actions.ts", import.meta.url)),
        },
        { find: /^@\/components\//, replacement: `${controller("src/components")}/` },
        { find: /^@\/lib\//, replacement: `${controller("src/lib")}/` },
        { find: /^@\/src\//, replacement: `${controller("src")}/` },
        {
          find: /^next-intl$/,
          replacement: fileURLToPath(new URL("./src/demos/shims/next-intl.ts", import.meta.url)),
        },
        {
          find: /^next\/link$/,
          replacement: fileURLToPath(new URL("./src/demos/shims/next-link.tsx", import.meta.url)),
        },
        {
          find: /^next\/navigation$/,
          replacement: fileURLToPath(
            new URL("./src/demos/shims/next-navigation.ts", import.meta.url),
          ),
        },
      ],
      // The controller is a symlink; a second React copy would make every demo hook throw.
      dedupe: ["react", "react-dom"],
    },
    // Read by the controller's src/lib/runtime/app-version.ts.
    define: {
      "process.env.NEXT_PUBLIC_APP_VERSION": JSON.stringify(controllerVersion),
    },
  },
});
