import { describe, expect, it } from 'bun:test';
import { keyLabel } from '../../../src/lib/config-transfer/spec';

describe('keyLabel', () => {
  it('drops only the separator from a blocked source, even when a bad value holds pipes', () => {
    expect(keyLabel('blocked_sources', 'cidr|10.0.0.0/8')).toBe('cidr 10.0.0.0/8');
    expect(keyLabel('blocked_sources', 'cidr|a|b')).toBe('cidr a|b');
  });

  it('leaves other keys alone', () => {
    expect(keyLabel('proxy_hosts', 'a|b')).toBe('a|b');
  });
});
