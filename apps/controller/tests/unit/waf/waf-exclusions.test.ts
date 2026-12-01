import { describe, expect, it } from 'bun:test';
import {
  DASHBOARD_EXCLUSION_HOST_ID,
  DASHBOARD_MANDATORY_EXCLUSIONS,
  ExclusionInputError,
  dashboardExclusions,
  WAF_EXCLUSION_RULE_ID_BASE,
  type WafExclusionRule,
  exclusionDirectives,
  exclusionsFor,
  normalizeExclusionClientIp,
  normalizeExclusionClientIps,
  normalizeExclusionPath,
  normalizeExclusionPaths,
  normalizeExclusionRegex,
  normalizeExclusionTarget,
  validateExclusionRuleId,
  validateExclusionRuleIds,
} from '@/src/lib/waf/exclusions';
import { buildWafHandler } from '@/src/lib/waf/caddy';
import type { WafSettings } from '@/src/lib/settings';

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof ExclusionInputError ? error.code : String(error);
  }
}

/** A set of one; `ruleId`, `path` (a trailing `*` a prefix) and `clientIp` are shorthand for it. */
const rule = ({
  ruleId = 942100,
  path,
  clientIp,
  ...overrides
}: Partial<WafExclusionRule> & {
  ruleId?: number;
  path?: string;
  clientIp?: string;
}): WafExclusionRule => ({
  id: 1,
  ruleIds: [ruleId],
  proxyHostId: null,
  paths:
    path === undefined
      ? []
      : [
          path.endsWith('*')
            ? { type: 'prefix', value: path.slice(0, -1) }
            : { type: 'exact', value: path },
        ],
  target: null,
  clientIps: clientIp === undefined ? [] : [clientIp],
  ...overrides,
});

describe('exclusion rule ids', () => {
  it('accepts a positive id, as a number or text', () => {
    expect(validateExclusionRuleId(942100)).toBe(942100);
    expect(validateExclusionRuleId(' 920350 ')).toBe(920350);
  });

  it('refuses the anomaly decision rules', () => {
    for (const id of [949110, 949111, 959100, 959101]) {
      expect(code(() => validateExclusionRuleId(id))).toBe('wafExclusionRuleProtected');
    }
  });

  it('refuses ids that are not whole positive numbers', () => {
    for (const id of [0, -1, 1.5, 'abc', 2 ** 31, null]) {
      expect(code(() => validateExclusionRuleId(id))).toBe('wafExclusionRuleIdInvalid');
    }
  });
});

describe('exclusion paths', () => {
  it('decodes once and resolves dot segments and repeated slashes', () => {
    expect(normalizeExclusionPath('/api//v1/./upload')).toBe('/api/v1/upload');
    expect(normalizeExclusionPath('/api/v1/../v2/%75pload')).toBe('/api/v2/upload');
    expect(normalizeExclusionPath('/a/b/')).toBe('/a/b/');
  });

  it('keeps a trailing * as a prefix and drops a query', () => {
    expect(normalizeExclusionPath('/files/*')).toBe('/files/*');
    expect(normalizeExclusionPath('/search?q=1')).toBe('/search');
  });

  it('treats blank as no path', () => {
    expect(normalizeExclusionPath('  ')).toBeNull();
    expect(normalizeExclusionPath(null)).toBeNull();
  });

  it('refuses what would break out of the quoted operator', () => {
    for (const path of ['api', '/a b', '/a"b', '/a\\b', '/%{tx.x}', '/a*b', '/%ZZ']) {
      expect(code(() => normalizeExclusionPath(path))).toBe('wafExclusionPathInvalid');
    }
  });
});

describe('exclusion targets', () => {
  it('normalises the collection and keeps the name', () => {
    expect(normalizeExclusionTarget('args:content')).toBe('ARGS:content');
    expect(normalizeExclusionTarget('REQUEST_COOKIES:session_id')).toBe(
      'REQUEST_COOKIES:session_id',
    );
    expect(normalizeExclusionTarget('REQUEST_BODY')).toBe('REQUEST_BODY');
  });

  it('refuses an unknown collection or a name that ends the action list', () => {
    for (const target of ['TX:score', 'ARGS:a,b', 'ARGS:a;b', 'ARGS:"x"', 'ARGS:/re/']) {
      expect(code(() => normalizeExclusionTarget(target))).toBe('wafExclusionTargetInvalid');
    }
  });
});

describe('exclusion client addresses', () => {
  it('accepts one IPv4 or IPv6 address', () => {
    expect(normalizeExclusionClientIp(' 203.0.113.7 ')).toBe('203.0.113.7');
    expect(normalizeExclusionClientIp('2001:DB8::1')).toBe('2001:db8::1');
    expect(normalizeExclusionClientIp('::')).toBe('::');
    expect(normalizeExclusionClientIp('::ffff:192.0.2.1')).toBe('::ffff:192.0.2.1');
    expect(normalizeExclusionClientIp('2001:db8:0:0:0:0:0:1')).toBe('2001:db8:0:0:0:0:0:1');
  });

  it('accepts a subnet of either, collapsing a full-length prefix to the address', () => {
    expect(normalizeExclusionClientIp('203.0.113.0/24')).toBe('203.0.113.0/24');
    expect(normalizeExclusionClientIp('10.0.0.0/08')).toBe('10.0.0.0/8');
    expect(normalizeExclusionClientIp('0.0.0.0/0')).toBe('0.0.0.0/0');
    expect(normalizeExclusionClientIp('2001:db8::/32')).toBe('2001:db8::/32');
    expect(normalizeExclusionClientIp('203.0.113.7/32')).toBe('203.0.113.7');
    expect(normalizeExclusionClientIp('2001:db8::1/128')).toBe('2001:db8::1');
  });

  it('treats blank as every client', () => {
    expect(normalizeExclusionClientIp('  ')).toBeNull();
    expect(normalizeExclusionClientIp(null)).toBeNull();
    expect(normalizeExclusionClientIp(undefined)).toBeNull();
  });

  it('refuses anything that is not one address or range', () => {
    for (const value of [
      'example.com',
      '256.1.1.1',
      '1.2.3',
      '01.2.3.4',
      '1.2.3.4/33',
      '2001:db8::/129',
      '1.2.3.4/',
      '1.2.3.4/24/1',
      '1.2.3.4,5.6.7.8',
      '1.2.3.4 5.6.7.8',
      '1:2:3:4:5:6:7:8:9',
      '1::2::3',
      ':1::',
      '12345::',
      'fe80::1%eth0',
      '::ffff:1.2.3',
      '1.2.3.4"',
      42,
    ]) {
      expect(code(() => normalizeExclusionClientIp(value))).toBe('wafExclusionClientIpInvalid');
    }
  });
});

describe('exclusionsFor', () => {
  const all = [rule({ id: 1 }), rule({ id: 2, proxyHostId: 7 }), rule({ id: 3, proxyHostId: 8 })];

  it('gives a host the global ones and its own', () => {
    expect(exclusionsFor(all, 7).map((r) => r.id)).toEqual([1, 2]);
  });

  it('gives the global WAF and a new host only the global ones', () => {
    expect(exclusionsFor(all, null).map((r) => r.id)).toEqual([1]);
  });

  it('gives a host overriding the global WAF only its own', () => {
    expect(exclusionsFor(all, 7, true).map((r) => r.id)).toEqual([2]);
  });
});

describe('exclusionDirectives', () => {
  it('skips a stored row that would inject SecLang, keeping the valid ones', () => {
    const { rules, removeIds } = exclusionDirectives([
      rule({ id: 1, path: '/x" "id:1,phase:1,deny"' }),
      rule({ id: 2, target: 'ARGS:a;REQUEST_HEADERS' }),
      rule({ id: 3, target: 'ARGS:a",deny,"' }),
      rule({ id: 4, path: '/x%{tx.0}' }),
      rule({ id: 5, ruleId: 949110 }),
      rule({ id: 6, path: '/a%b' }),
    ]);
    expect(removeIds).toEqual([]);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toContain('"@streq /a%b"');
  });

  it('removes an unscoped rule at load time', () => {
    expect(exclusionDirectives([rule({})])).toEqual({ removeIds: [942100], rules: [] });
  });

  it('narrows to a variable with a runtime ctl', () => {
    const { rules, removeIds } = exclusionDirectives([rule({ target: 'ARGS:content' })]);
    expect(removeIds).toEqual([]);
    expect(rules).toEqual([
      `SecAction "id:${WAF_EXCLUSION_RULE_ID_BASE + 1},phase:1,pass,t:none,nolog,ctl:ruleRemoveTargetById=942100;ARGS:content"`,
    ]);
  });

  it('matches an exact path or a prefix on the normalised path', () => {
    const { rules } = exclusionDirectives([
      rule({ id: 4, path: '/upload' }),
      rule({ id: 5, path: '/api/*', target: 'ARGS:q' }),
    ]);
    expect(rules[0]).toBe(
      `SecRule REQUEST_FILENAME "@streq /upload" "id:${WAF_EXCLUSION_RULE_ID_BASE + 4},phase:1,pass,t:none,t:normalisePath,nolog,ctl:ruleRemoveById=942100"`,
    );
    expect(rules[1]).toContain('"@beginsWith /api/"');
    expect(rules[1]).toContain('ctl:ruleRemoveTargetById=942100;ARGS:q');
  });

  it('keeps a rule for one client at runtime, matched on REMOTE_ADDR', () => {
    const id = WAF_EXCLUSION_RULE_ID_BASE + 1;
    expect(exclusionDirectives([rule({ clientIp: '203.0.113.0/24' })])).toEqual({
      removeIds: [],
      rules: [
        `SecRule REMOTE_ADDR "@ipMatch 203.0.113.0/24" "id:${id},phase:1,pass,t:none,nolog,ctl:ruleRemoveById=942100"`,
      ],
    });
    expect(
      exclusionDirectives([rule({ clientIp: '2001:db8::1', target: 'ARGS:q' })]).rules,
    ).toEqual([
      `SecRule REMOTE_ADDR "@ipMatch 2001:db8::1" "id:${id},phase:1,pass,t:none,nolog,ctl:ruleRemoveTargetById=942100;ARGS:q"`,
    ]);
  });

  it('chains the client match with the path, the ctl in the last link', () => {
    const id = WAF_EXCLUSION_RULE_ID_BASE + 3;
    const { rules } = exclusionDirectives([
      rule({ id: 3, clientIp: '10.0.0.0/8', path: '/api/*', target: 'ARGS:body' }),
    ]);
    expect(rules).toEqual([
      [
        `SecRule REMOTE_ADDR "@ipMatch 10.0.0.0/8" "id:${id},phase:1,pass,t:none,nolog,chain"`,
        `  SecRule REQUEST_FILENAME "@beginsWith /api/" "t:none,t:normalisePath,ctl:ruleRemoveTargetById=942100;ARGS:body"`,
      ].join('\n'),
    ]);
  });

  it('skips a stored row whose client range would inject SecLang', () => {
    expect(exclusionDirectives([rule({ clientIp: '1.2.3.4" "id:1,phase:1,deny' })])).toEqual({
      removeIds: [],
      rules: [],
    });
  });

  it('never emits a protected rule, even from a stored row', () => {
    expect(exclusionDirectives([rule({ ruleId: 949110 })])).toEqual({ removeIds: [], rules: [] });
  });
});

describe('exclusion sets', () => {
  const id = WAF_EXCLUSION_RULE_ID_BASE + 1;

  it('removes every rule of an unscoped set at load time', () => {
    expect(exclusionDirectives([rule({ ruleIds: [942100, 942200] })])).toEqual({
      removeIds: [942100, 942200],
      rules: [],
    });
  });

  it('writes one rule per set with a ctl for each of its rule ids', () => {
    expect(
      exclusionDirectives([rule({ ruleIds: [942100, 942200], target: 'ARGS:q' })]).rules,
    ).toEqual([
      `SecAction "id:${id},phase:1,pass,t:none,nolog,ctl:ruleRemoveTargetById=942100;ARGS:q,ctl:ruleRemoveTargetById=942200;ARGS:q"`,
    ]);
  });

  it('matches any of several paths with one escaped alternation', () => {
    const { rules } = exclusionDirectives([
      rule({
        paths: [
          { type: 'exact', value: '/a.php' },
          { type: 'prefix', value: '/api/' },
          { type: 'regex', value: '^/v[0-9]+/upload$' },
        ],
      }),
    ]);
    expect(rules).toEqual([
      `SecRule REQUEST_FILENAME "@rx ^/a\\.php$|^/api/|(?:^/v[0-9]+/upload$)" "id:${id},phase:1,pass,t:none,t:normalisePath,nolog,ctl:ruleRemoveById=942100"`,
    ]);
  });

  it('uses a lone regex as it is', () => {
    expect(
      exclusionDirectives([rule({ paths: [{ type: 'regex', value: '\\.json$' }] })]).rules[0],
    ).toContain('"@rx \\.json$"');
  });

  it('matches any of several clients in one ipMatch', () => {
    expect(
      exclusionDirectives([rule({ clientIps: ['203.0.113.0/24', '2001:db8::1'] })]).rules,
    ).toEqual([
      `SecRule REMOTE_ADDR "@ipMatch 203.0.113.0/24,2001:db8::1" "id:${id},phase:1,pass,t:none,nolog,ctl:ruleRemoveById=942100"`,
    ]);
  });

  it('skips a stored set whose regex would leave the quoted operator', () => {
    for (const value of ['a"b', 'a b', 'x\\', '%{tx.0}', '(?=a)']) {
      expect(exclusionDirectives([rule({ paths: [{ type: 'regex', value }] })]).rules).toEqual([]);
    }
  });

  it('skips a stored set with no rule ids', () => {
    expect(exclusionDirectives([rule({ ruleIds: [] })])).toEqual({ removeIds: [], rules: [] });
  });
});

describe('exclusion set inputs', () => {
  it('reads rule ids from a list or pasted text, deduplicated', () => {
    expect(validateExclusionRuleIds('942100, 942200\n942100;932130')).toEqual([
      942100, 942200, 932130,
    ]);
    expect(validateExclusionRuleIds([942100, '920350'])).toEqual([942100, 920350]);
  });

  it('needs at least one rule id and refuses a protected one among them', () => {
    expect(code(() => validateExclusionRuleIds(' '))).toBe('wafExclusionRuleIdsRequired');
    expect(code(() => validateExclusionRuleIds([]))).toBe('wafExclusionRuleIdsRequired');
    expect(code(() => validateExclusionRuleIds('942100 949110'))).toBe('wafExclusionRuleProtected');
    expect(code(() => validateExclusionRuleIds('942100 abc'))).toBe('wafExclusionRuleIdInvalid');
  });

  it('types paths, reading a trailing * as a prefix and dropping blanks and repeats', () => {
    expect(
      normalizeExclusionPaths([
        '/api/*',
        { type: 'exact', value: '/a//b' },
        { type: 'prefix', value: '/files/*' },
        { type: 'regex', value: ' ^/x$ ' },
        { type: 'exact', value: '  ' },
        '/a/b',
      ]),
    ).toEqual([
      { type: 'prefix', value: '/api/' },
      { type: 'exact', value: '/a/b' },
      { type: 'prefix', value: '/files/' },
      { type: 'regex', value: '^/x$' },
    ]);
  });

  it('refuses a pattern RE2 or the operator cannot take', () => {
    for (const value of ['(', 'a b', 'a"b', 'a\\', '(?=x)', '(?<!x)', '(a)\\1', '%{x}']) {
      expect(code(() => normalizeExclusionRegex(value))).toBe('wafExclusionPathRegexInvalid');
    }
    expect(normalizeExclusionRegex('^/a\\\\$')).toBe('^/a\\\\$');
  });

  it('refuses escapes JavaScript compiles and RE2 does not', () => {
    for (const value of ['^/\\u0041', '\\cA', '(?<n>a)\\k<n>']) {
      expect(code(() => normalizeExclusionRegex(value))).toBe('wafExclusionPathRegexInvalid');
    }
  });

  it("accepts RE2's inline flags, which JavaScript has no syntax for", () => {
    expect(normalizeExclusionRegex('(?i)^/api/')).toBe('(?i)^/api/');
    expect(normalizeExclusionRegex('^/(?i:admin)/')).toBe('^/(?i:admin)/');
    expect(normalizeExclusionRegex('(?s-i:a.b)')).toBe('(?s-i:a.b)');
  });

  it('refuses a list far over its limit before checking any entry', () => {
    const ids = Array.from({ length: 401 }, () => 'not-a-rule');
    expect(code(() => validateExclusionRuleIds(ids))).toBe('wafExclusionTooMany');
    expect(code(() => normalizeExclusionClientIps(Array(201).fill('nope')))).toBe(
      'wafExclusionTooMany',
    );
    expect(code(() => normalizeExclusionPaths(Array(81).fill({ type: 'regex', value: '(' })))).toBe(
      'wafExclusionTooMany',
    );
    // Repeats within the margin still collapse to what fits.
    expect(validateExclusionRuleIds(Array(400).fill(942100))).toEqual([942100]);
  });

  it('refuses an unknown path type', () => {
    expect(code(() => normalizeExclusionPaths([{ type: 'glob', value: '/x' }]))).toBe(
      'wafExclusionPathInvalid',
    );
  });

  it('reads client addresses from a list or one per line, deduplicated', () => {
    expect(normalizeExclusionClientIps('203.0.113.7\n10.0.0.0/8, 203.0.113.7')).toEqual([
      '203.0.113.7',
      '10.0.0.0/8',
    ]);
    expect(normalizeExclusionClientIps(null)).toEqual([]);
    expect(code(() => normalizeExclusionClientIps(['1.2.3.4', 'nope']))).toBe(
      'wafExclusionClientIpInvalid',
    );
  });
});

describe('buildWafHandler with exclusions', () => {
  const base: WafSettings = {
    enabled: true,
    mode: 'On',
    load_owasp_crs: true,
    custom_directives: '',
  };

  it('places ctl exclusions before the CRS rules and removals after them', () => {
    const directives = String(
      buildWafHandler({
        ...base,
        excluded_rule_ids: [920350],
        exclusions: [rule({ id: 1 }), rule({ id: 2, ruleId: 941100, path: '/x' })],
      }).directives,
    );
    const ctl = directives.indexOf('ctl:ruleRemoveById=941100');
    const crs = directives.indexOf('Include @owasp_crs/*.conf');
    const removal = directives.indexOf('SecRuleRemoveById 920350 942100');
    expect(ctl).toBeGreaterThan(0);
    expect(ctl).toBeLessThan(crs);
    expect(removal).toBeGreaterThan(crs);
  });

  it('emits exactly what it did before when there are no exclusions', () => {
    expect(buildWafHandler({ ...base, exclusions: [] })).toEqual(buildWafHandler(base));
  });
});

describe('dashboard exclusions', () => {
  const stored = (id: number, proxyHostId: number | null): WafExclusionRule =>
    rule({ id, proxyHostId });

  it('always carry 920420, even when it overrides the global WAF', () => {
    for (const overrides of [false, true]) {
      const rules = dashboardExclusions([], overrides);
      expect(rules.flatMap((rule) => rule.ruleIds)).toEqual([920420]);
      expect(exclusionDirectives(rules).removeIds).toEqual([920420]);
    }
  });

  it('add the stored ones for the dashboard and, unless it overrides, the global ones', () => {
    const all = [stored(1, null), stored(2, DASHBOARD_EXCLUSION_HOST_ID), stored(3, 7)];
    expect(dashboardExclusions(all).map((rule) => rule.id)).toEqual([
      1,
      2,
      ...DASHBOARD_MANDATORY_EXCLUSIONS.map((rule) => rule.id),
    ]);
    expect(dashboardExclusions(all, true).map((rule) => rule.id)).toEqual([
      2,
      ...DASHBOARD_MANDATORY_EXCLUSIONS.map((rule) => rule.id),
    ]);
  });

  it('keep a generated rule id inside the range a rule set can take', () => {
    for (const rule of DASHBOARD_MANDATORY_EXCLUSIONS) {
      expect(WAF_EXCLUSION_RULE_ID_BASE + rule.id).toBeLessThanOrEqual(2_147_483_647);
    }
  });

  it('use the same host id as the dashboard row', async () => {
    const { DASHBOARD_HOST_ID } = await import('@/src/lib/dashboard-host');
    expect(DASHBOARD_EXCLUSION_HOST_ID).toBe(DASHBOARD_HOST_ID);
  });
});
