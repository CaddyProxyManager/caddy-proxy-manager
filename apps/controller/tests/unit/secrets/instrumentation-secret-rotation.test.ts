/**
 * The startup secret passes in instrumentation.ts: where they run relative to what reads the
 * secrets, and what they log.
 */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { vi } from '@/tests/helpers/vi';

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  reencryptStoredSecrets: vi.fn(),
  purgeForced: [] as boolean[],
}));

function step<T>(name: string, value?: T) {
  return async () => {
    mocks.order.push(name);
    return value;
  };
}

const actualConfig = await import('../../../src/lib/config');

mock.module('../../../src/lib/runtime/runtime-guard', () => ({ assertBunRuntime: () => {} }));
mock.module('../../../src/lib/config', () => ({
  ...actualConfig,
  validateProductionConfig: () => {},
}));
mock.module('../../../src/lib/demo/mode', () => ({ isDemoMode: () => false }));
mock.module('../../../src/lib/db/init', () => ({ ensureAdminUser: step('ensureAdminUser') }));
mock.module('../../../src/lib/setup', () => ({ backfillSetupCompletion: step('backfillSetup') }));
mock.module('../../../src/lib/models/certificates', () => ({
  migrateLegacyCertificateStorage: step('certificates', 0),
}));
mock.module('../../../src/lib/models/ca-certificates', () => ({
  migrateLegacyCaCertificateStorage: step('caCertificates', 0),
}));
mock.module('../../../src/lib/settings/plaintext-credentials', () => ({
  encryptPlaintextDnsCredentials: step('plaintextDns', 0),
}));
mock.module('../../../src/lib/secrets/rotation', () => ({
  reencryptStoredSecrets: async () => {
    mocks.order.push('rotation');
    return mocks.reencryptStoredSecrets();
  },
}));
// Spread: the preload already loaded it, so an omitted name would stay real anyway, but silently.
const actualConnection = await import('../../../src/lib/db/connection');
mock.module('../../../src/lib/db/connection', () => ({
  ...actualConnection,
  purgeDeletedDatabaseContent: (force: boolean) => {
    mocks.order.push('purge');
    mocks.purgeForced.push(force);
    return false;
  },
}));
mock.module('../../../src/lib/caddy', () => ({ applyCaddyConfig: step('applyCaddyConfig') }));
mock.module('../../../src/lib/caddy/image-build', () => ({
  ensureCrowdSecModule: step('ensureCrowdSecModule', true),
  ensureDynamicDnsModule: step('ensureDynamicDnsModule', true),
}));
mock.module('../../../src/lib/agent/desired-state', () => ({
  pushDesiredState: step('pushDesiredState'),
}));
mock.module('../../../src/lib/caddy/monitor', () => ({
  noteStartupApply: () => {},
  startCaddyMonitoring: () => {},
}));
mock.module('../../../src/lib/clickhouse/client', () => ({
  initClickHouse: async () => {},
  closeClickHouse: () => {},
}));
mock.module('../../../src/lib/agent/bootstrap', () => ({ ensureBootstrapToken: async () => {} }));
mock.module('../../../src/lib/agent/fleet-config', () => ({ pushFleetConfig: async () => {} }));
mock.module('../../../src/lib/agent/managed-services', () => ({
  applyManagedServices: async () => {},
}));
mock.module('../../../src/lib/geoip/updater', () => ({ startGeoipUpdater: () => {} }));
mock.module('../../../src/lib/waf/crs-plugins/sync', () => ({ startCrsRegistryUpdater: () => {} }));
mock.module('../../../src/lib/security/housekeeping', () => ({
  startSecurityHousekeeping: () => {},
}));
mock.module('../../../src/lib/models/waf-exclusions', () => ({
  migrateLegacyWafSuppressions: async () => 0,
}));
mock.module('../../../src/lib/models/crs-plugins', () => ({
  installedCrsPluginRepositories: [],
  assertCrsPluginIdsExist: async () => {},
}));

import { register } from '../../../src/instrumentation';

const sigtermBefore = process.listeners('SIGTERM');

function logged(spy: { mock: { calls: unknown[][] } }): string {
  return spy.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
}

async function run(result: { reencrypted: number; failed: number; clearedOAuthTokens: number }) {
  mocks.reencryptStoredSecrets.mockResolvedValue(result);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await register();
  return { log: logged(log), warn: logged(warn) };
}

beforeEach(() => {
  mocks.order.length = 0;
  mocks.purgeForced.length = 0;
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const listener of process.listeners('SIGTERM')) {
    if (!sigtermBefore.includes(listener)) process.off('SIGTERM', listener);
  }
});

describe('startup secret passes', () => {
  it('run after the certificate migrations and before the Caddy config is built', async () => {
    await run({ reencrypted: 0, failed: 0, clearedOAuthTokens: 0 });
    const at = (name: string) => mocks.order.indexOf(name);
    expect(at('rotation')).toBeGreaterThan(at('caCertificates'));
    expect(at('rotation')).toBeGreaterThan(at('plaintextDns'));
    expect(at('rotation')).toBeLessThan(at('applyCaddyConfig'));
    expect(at('purge')).toBeGreaterThan(at('rotation'));
    expect(at('purge')).toBeLessThan(at('applyCaddyConfig'));
    expect(at('ensureCrowdSecModule')).toBeLessThan(at('pushDesiredState'));
    expect(at('ensureDynamicDnsModule')).toBeLessThan(at('pushDesiredState'));
    expect(at('pushDesiredState')).toBeLessThan(at('applyCaddyConfig'));
    // Nothing was rewritten, so only the once-per-database vacuum may run.
    expect(mocks.purgeForced).toEqual([false]);
  });

  it('forces the vacuum when a pass rewrote secrets', async () => {
    await run({ reencrypted: 0, failed: 0, clearedOAuthTokens: 2 });
    expect(mocks.purgeForced).toEqual([true]);
  });

  it('summarizes cleared OAuth tokens in one informational line, not as failures', async () => {
    const { log, warn } = await run({ reencrypted: 0, failed: 0, clearedOAuthTokens: 600 });
    expect(log).toContain('Cleared 600 stored OAuth token(s)');
    expect(warn).not.toMatch(/stored secret|re-enter/);
  });

  it('points to the recovery steps for values no key decrypts', async () => {
    const { log, warn } = await run({ reencrypted: 1, failed: 2, clearedOAuthTokens: 0 });
    expect(log).toContain('Re-encrypted 1 stored secret(s)');
    expect(log).not.toContain('OAuth');
    expect(warn).toContain('2 stored secret(s) listed above could not be decrypted');
    expect(warn).toContain('SESSION_SECRET_PREVIOUS');
  });

  it('starts the app when the pass throws', async () => {
    mocks.reencryptStoredSecrets.mockRejectedValue(new Error('database is locked'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await register();
    expect(logged(error)).toContain('Failed to re-encrypt stored secrets');
    expect(mocks.order).toContain('applyCaddyConfig');
  });
});
