/** Integration: host sets group L4 hosts and switch them together through the bulk path. */
import { describe, it, expect, beforeEach, mock } from 'bun:test';
import { vi } from '@/tests/helpers/vi';
import { dbModuleMock } from '@/tests/helpers/db-module';
import { createTestDb, type TestDb } from '../../helpers/db';

let db: TestDb;

mock.module('../../../src/lib/db', () => dbModuleMock(() => db));
const applyCaddyConfig = vi.fn(async () => {});
mock.module('../../../src/lib/caddy', () => ({
  applyCaddyConfig,
  applyCaddyConfigToAgent: vi.fn(),
}));

import { eq } from 'drizzle-orm';
import * as schema from '../../../src/lib/db/schema';
import { DomainError } from '../../../src/lib/errors/domain-error';

const { createHostSet, updateHostSet, deleteHostSet, setHostSetMembers, listHostSets } =
  await import('../../../src/lib/models/host-sets');
const { setHostSetEnabled } = await import('../../../src/lib/models/host-set-state');

let userId: number;
const now = () => new Date().toISOString();

beforeEach(async () => {
  db = await createTestDb();
  vi.clearAllMocks();
  const [user] = await db
    .insert(schema.users)
    .values({
      email: 'admin@test',
      name: 'Admin',
      role: 'admin',
      provider: 'credentials',
      subject: 'admin@test',
      status: 'active',
      createdAt: now(),
      updatedAt: now(),
    })
    .returning();
  userId = user.id;
});

let port = 5000;
async function insertL4Host(name: string) {
  const [row] = await db
    .insert(schema.l4ProxyHosts)
    .values({
      name,
      protocol: 'tcp',
      listenAddress: `:${port++}`,
      upstreams: JSON.stringify(['db:5432']),
      matcherType: 'none',
      matcherValue: null,
      tlsTermination: false,
      proxyProtocolVersion: null,
      proxyProtocolReceive: false,
      enabled: true,
      createdAt: now(),
      updatedAt: now(),
    })
    .returning();
  return row;
}

async function codeOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
  return null;
}

const enabledOf = async (id: number) =>
  (await db.select().from(schema.l4ProxyHosts).where(eq(schema.l4ProxyHosts.id, id)))[0].enabled;

describe('host sets', () => {
  it('turns every member off and on with one apply each, leaving other hosts alone', async () => {
    const a = await insertL4Host('a');
    const b = await insertL4Host('b');
    const outside = await insertL4Host('outside');
    const set = await createHostSet({ name: 'Customer 1' }, userId);
    await setHostSetMembers(set.id, [a.id, b.id], userId);

    expect(await setHostSetEnabled(set.id, false, { userId })).toBe(2);
    expect(await enabledOf(a.id)).toBe(false);
    expect(await enabledOf(b.id)).toBe(false);
    expect(await enabledOf(outside.id)).toBe(true);

    expect(await setHostSetEnabled(set.id, true, { userId })).toBe(2);
    expect(await enabledOf(a.id)).toBe(true);
    expect(applyCaddyConfig).toHaveBeenCalledTimes(2);
  });

  it('refuses to switch an empty or unknown set', async () => {
    const set = await createHostSet({ name: 'Empty' }, userId);
    expect(await codeOf(setHostSetEnabled(set.id, false, { userId }))).toBe('hostSetEmpty');
    expect(await codeOf(setHostSetEnabled(9999, false, { userId }))).toBe('hostSetNotFound');
  });

  it('moves a host between sets rather than listing it in two', async () => {
    const host = await insertL4Host('a');
    const first = await createHostSet({ name: 'First' }, userId);
    const second = await createHostSet({ name: 'Second' }, userId);
    await setHostSetMembers(first.id, [host.id], userId);
    await setHostSetMembers(second.id, [host.id], userId);
    const sets = await listHostSets();
    expect(sets.find((s) => s.id === first.id)?.members).toHaveLength(0);
    expect(sets.find((s) => s.id === second.id)?.members.map((m) => m.id)).toEqual([host.id]);
  });

  it('replaces the members, and refuses an unknown host without changing any', async () => {
    const a = await insertL4Host('a');
    const b = await insertL4Host('b');
    const set = await createHostSet({ name: 'Set' }, userId);
    await setHostSetMembers(set.id, [a.id], userId);
    await setHostSetMembers(set.id, [b.id], userId);
    expect((await listHostSets())[0].members.map((m) => m.id)).toEqual([b.id]);
    expect(await codeOf(setHostSetMembers(set.id, [a.id, 9999], userId))).toBe(
      'l4ProxyHostNotFound',
    );
    expect((await listHostSets())[0].members.map((m) => m.id)).toEqual([b.id]);
  });

  it('keeps names unique and non-blank', async () => {
    await createHostSet({ name: 'Same' }, userId);
    expect(await codeOf(createHostSet({ name: ' Same ' }, userId))).toBe('hostSetNameTaken');
    expect(await codeOf(createHostSet({ name: '   ' }, userId))).toBe('hostSetNameInvalid');
    const other = await createHostSet({ name: 'Other' }, userId);
    expect(await codeOf(updateHostSet(other.id, { name: 'Same' }, userId))).toBe(
      'hostSetNameTaken',
    );
  });

  it('deleting a set keeps its hosts, as they were', async () => {
    const a = await insertL4Host('a');
    const set = await createHostSet({ name: 'Set' }, userId);
    await setHostSetMembers(set.id, [a.id], userId);
    await setHostSetEnabled(set.id, false, { userId });
    await deleteHostSet(set.id, userId);
    expect(await listHostSets()).toHaveLength(0);
    expect(await enabledOf(a.id)).toBe(false);
  });
});
