import { describe, expect, it } from 'bun:test';
import {
  explainWafEvent,
  splitMatchedData,
  suggestedExclusionRules,
  wafEventCurl,
} from '@/src/lib/waf/event-detail';
import { wafEventKey, wafEventKeyTs } from '@/src/lib/waf/event-key';

const SQLI =
  '[file "@owasp_crs/REQUEST-942-APPLICATION-ATTACK-SQLI.conf"] [line "1"] [id "942100"] ' +
  '[msg "SQL Injection Attack Detected via libinjection"] ' +
  '[data "Matched Data: s&sos found within ARGS:id: 1\' or \'1\'=\'1"] [severity "critical"] ' +
  '[tag "attack-sqli"] [tag "paranoia-level/1"]';
const XSS =
  '[id "941100"] [msg "XSS Attack Detected via libinjection"] ' +
  '[data "Matched Data: XSS data found within ARGS:q: <script>"] [severity "critical"] ' +
  '[tag "paranoia-level/2"]';
const EVALUATION =
  '[id "949110"] [msg "Inbound Anomaly Score Exceeded (Total Score: 10)"] [severity "emergency"]';

function record(messages: string[], request: Record<string, unknown> = {}): string {
  return JSON.stringify({
    transaction: { id: 'tx-1', request },
    messages: messages.map((error_message) => ({ error_message })),
  });
}

describe('explainWafEvent', () => {
  it('lists each matched rule with its points, variable and data', () => {
    const result = explainWafEvent(record([SQLI, XSS, EVALUATION]), {
      threshold: 5,
      blocked: true,
    });
    expect(result.rules.map((rule) => rule.ruleId)).toEqual([942100, 941100]);
    expect(result.rules[0]).toMatchObject({
      points: 5,
      variable: 'ARGS:id',
      data: 's&sos',
      paranoiaLevel: 1,
      severity: 'critical',
    });
    expect(result.rules[1]?.paranoiaLevel).toBe(2);
  });

  it('takes the score and deciding rule from the anomaly evaluation', () => {
    expect(
      explainWafEvent(record([SQLI, XSS, EVALUATION]), { threshold: 5, blocked: true }),
    ).toMatchObject({ totalScore: 10, scoreReported: true, decidingRuleId: 949110, threshold: 5 });
  });

  it('sums the points when no evaluation was logged', () => {
    const result = explainWafEvent(record([SQLI]), { threshold: 5, blocked: false });
    expect(result).toMatchObject({ totalScore: 5, scoreReported: false, decidingRuleId: null });
  });

  it('names a denying rule of its own as the decision', () => {
    const custom = '[id "9001"] [msg "Blocked path"] [severity "warning"]';
    expect(explainWafEvent(record([custom]), { threshold: 5, blocked: true }).decidingRuleId).toBe(
      9001,
    );
  });

  it("falls back to the event's own rule when the record lists none", () => {
    const result = explainWafEvent(record([]), {
      threshold: 5,
      blocked: true,
      rule: { ruleId: 930130, message: 'Restricted File Access', severity: 'CRITICAL' },
    });
    expect(result.rules).toMatchObject([{ ruleId: 930130, points: 5 }]);
    expect(result).toMatchObject({ totalScore: 5, decidingRuleId: 930130 });
  });

  it('copes with a record that is missing or not JSON', () => {
    expect(explainWafEvent(null, { threshold: 5, blocked: true }).rules).toEqual([]);
    expect(explainWafEvent('not json', { threshold: 5, blocked: false }).totalScore).toBe(0);
  });
});

describe('a request that trips several rules at once', () => {
  const SQLI_UNION =
    '[id "942190"] [msg "Detects MSSQL code execution and information gathering attempts"] ' +
    '[data "Matched Data: union select found within ARGS:id: 1 union select"] [severity "critical"]';
  const SQLI_ID =
    '[id "942100"] [msg "SQL Injection Attack Detected via libinjection"] ' +
    '[data "Matched Data: 1U found within ARGS:id: 1 union select"] [severity "critical"]';
  const NOTICE =
    '[id "920273"] [msg "Invalid character in request (outside of very strict set)"] ' +
    '[data "Matched Data: 1 union select found within ARGS:id: 1 union select"] [severity "notice"]';
  const SCANNER =
    '[id "913100"] [msg "Found User-Agent associated with security scanner"] ' +
    '[data "Matched Data: sqlmap found within REQUEST_HEADERS:User-Agent: sqlmap/1.7"] ' +
    '[severity "critical"]';
  const evaluation = (score: number) =>
    `[id "949110"] [msg "Inbound Anomaly Score Exceeded (Total Score: ${score})"] [severity "emergency"]`;

  it('lists every rule in the order Coraza logged them, the evaluation left out', () => {
    const result = explainWafEvent(record([SQLI_ID, SQLI_UNION, NOTICE, evaluation(12)]), {
      threshold: 5,
      blocked: true,
    });
    expect(result.rules.map((rule) => [rule.ruleId, rule.points])).toEqual([
      [942100, 5],
      [942190, 5],
      [920273, 2],
    ]);
    expect(result).toMatchObject({ totalScore: 12, scoreReported: true, decidingRuleId: 949110 });
  });

  it('sums every rule when the evaluation was not logged, and a lone rule under it passes', () => {
    expect(
      explainWafEvent(record([SQLI_ID, SQLI_UNION, NOTICE]), { threshold: 5, blocked: true })
        .totalScore,
    ).toBe(12);
    const detected = explainWafEvent(record([NOTICE]), { threshold: 5, blocked: false });
    expect(detected).toMatchObject({ totalScore: 2, decidingRuleId: null });
  });

  it('keeps each match of the same rule, as Coraza logs one per variable', () => {
    const second = SQLI_ID.replace('ARGS:id', 'ARGS:sort');
    const result = explainWafEvent(record([SQLI_ID, second, evaluation(10)]), {
      threshold: 5,
      blocked: true,
    });
    expect(result.rules.map((rule) => rule.variable)).toEqual(['ARGS:id', 'ARGS:sort']);
  });

  it('suggests one set of every scoring rule, keeping a variable they all matched in', () => {
    const explanation = explainWafEvent(record([SQLI_ID, SQLI_UNION, NOTICE, evaluation(12)]), {
      threshold: 5,
      blocked: true,
    });
    expect(suggestedExclusionRules(explanation, 942100)).toEqual({
      ruleIds: [942100, 942190, 920273],
      target: 'ARGS:id',
    });
  });

  it('drops the variable when the rules matched in different ones, and names a rule once', () => {
    const explanation = explainWafEvent(
      record([SQLI_ID, SCANNER, SQLI_ID.replace('ARGS:id', 'ARGS:sort'), evaluation(15)]),
      { threshold: 5, blocked: true },
    );
    expect(suggestedExclusionRules(explanation, 942100)).toEqual({
      ruleIds: [942100, 913100],
      target: null,
    });
  });

  it('leaves out rules that did not score while others did', () => {
    const unscored =
      '[id "9002"] [msg "Logged only"] [data "Matched Data: x found within ARGS:x: x"]';
    const explanation = explainWafEvent(record([unscored, SQLI_ID, evaluation(5)]), {
      threshold: 5,
      blocked: true,
    });
    expect(suggestedExclusionRules(explanation, 9002)).toEqual({
      ruleIds: [942100],
      target: 'ARGS:id',
    });
  });

  it('never suggests a protected rule, falling back to the event rule or nothing', () => {
    const onlyEvaluation = explainWafEvent(record([evaluation(5)]), {
      threshold: 5,
      blocked: true,
    });
    expect(suggestedExclusionRules(onlyEvaluation, 930130)).toEqual({
      ruleIds: [930130],
      target: null,
    });
    expect(suggestedExclusionRules(onlyEvaluation, 949110)).toBeNull();
    expect(suggestedExclusionRules(onlyEvaluation, null)).toBeNull();
  });
});

describe('splitMatchedData', () => {
  it('reads a header match', () => {
    expect(splitMatchedData('Matched Data: Header User-Agent: sqlmap')).toEqual({
      variable: 'REQUEST_HEADERS:User-Agent',
      data: 'sqlmap',
    });
  });

  it('keeps data it cannot split', () => {
    expect(splitMatchedData('anything')).toEqual({ variable: null, data: 'anything' });
  });
});

describe('wafEventCurl', () => {
  it('rebuilds the request with its headers, quoting for a shell', () => {
    const curl = wafEventCurl(
      record([], {
        method: 'POST',
        uri: "/search?q=it's",
        headers: {
          host: ['app.example.com'],
          authorization: ['[redacted]'],
          'user-agent': ['curl/8'],
        },
        body: 'a=1',
      }),
      { host: 'fallback', method: 'GET', uri: '/' },
    );
    expect(curl).toBe(
      "curl -X 'POST' 'https://app.example.com/search?q=it'\\''s' -H 'authorization: [redacted]' " +
        "-H 'user-agent: curl/8' --data-raw 'a=1'",
    );
  });

  it('falls back to the event when the record has no request', () => {
    expect(wafEventCurl(null, { host: 'h.example.com', method: 'get', uri: '/x' })).toBe(
      "curl -X 'GET' 'https://h.example.com/x'",
    );
  });

  it('drops a method that is not a plain verb and keeps the URI inert', () => {
    const curl = wafEventCurl(
      record([], {
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the shell expansion is the payload
        method: "X' /;touch${IFS}/tmp/PWNED;#",
        uri: '/a?x=$(id)&y=`id`',
        headers: { host: ['app.example.com'] },
      }),
      { host: 'fallback', method: 'GET', uri: '/' },
    );
    expect(curl).toBe("curl -X 'GET' 'https://app.example.com/a?x=$(id)&y=`id`'");
    expect(wafEventCurl(null, { host: 'h', method: "X'", uri: '/' })).toBe(
      "curl -X 'GET' 'https://h/'",
    );
  });
});

describe('wafEventKey', () => {
  const row = {
    ts: 1_700_000_000,
    clientIp: '203.0.113.7',
    method: 'GET',
    uri: '/',
    ruleId: 942100,
    rawData: '{"transaction":{"id":"abc"}}',
  };

  it('is stable for the same row and differs for another', () => {
    expect(wafEventKey(row)).toBe(wafEventKey({ ...row }));
    expect(wafEventKey(row)).not.toBe(
      wafEventKey({ ...row, rawData: '{"transaction":{"id":"x"}}' }),
    );
  });

  it('carries the second, and refuses anything else as a key', () => {
    expect(wafEventKeyTs(wafEventKey(row))).toBe(1_700_000_000);
    expect(wafEventKeyTs('1700000000.zz')).toBeNull();
    expect(wafEventKeyTs("1' OR 1=1")).toBeNull();
  });
});
