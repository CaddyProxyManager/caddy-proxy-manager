/**
 * postgres-upgrade moves one major to the next, so every place naming either must agree: a
 * Dependabot bump of one file alone would ship an upgrade that never runs, or one that refuses.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '../../../../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

function major(text: string, pattern: RegExp, what: string): number {
  const match = pattern.exec(text);
  if (!match) throw new Error(`no ${what}`);
  return Number(match[1]);
}

const compose = read('docker-compose.yml');
const dockerfile = read('docker/postgres-upgrade/Dockerfile');
const script = read('docker/postgres-upgrade/upgrade.sh');
const NEW = major(compose, /^ {4}image: postgres:(\d+)-alpine@sha256:/m, 'postgres image');

describe('postgres-upgrade', () => {
  it('builds on the major docker-compose.yml runs', () => {
    expect(major(dockerfile, /^FROM postgres:(\d+)-alpine@sha256:/m, 'FROM')).toBe(NEW);
    expect(major(script, /^NEW_MAJOR=(\d+)$/m, 'NEW_MAJOR')).toBe(NEW);
  });

  it('carries the binaries of the major before it', () => {
    expect(major(dockerfile, /apk add --no-cache postgresql(\d+)\b/, 'apk package')).toBe(NEW - 1);
    expect(major(script, /^OLD_MAJOR=(\d+)$/m, 'OLD_MAJOR')).toBe(NEW - 1);
  });

  it('runs before postgres starts', () => {
    const postgres = compose.slice(compose.indexOf('\n  postgres:\n'));
    const service = postgres.slice(0, postgres.indexOf('\n\n'));
    expect(service).toMatch(
      /depends_on:\n {6}postgres-upgrade:\n {8}condition: service_completed_successfully/,
    );
  });

  it('is tested from the major before', () => {
    const test = read('scripts/test-postgres-upgrade.sh');
    expect(major(test, /^OLD_IMAGE=postgres:(\d+)-alpine$/m, 'OLD_IMAGE')).toBe(NEW - 1);
  });
});
