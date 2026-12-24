import { describe, expect, test } from 'bun:test';
import {
  applyPick,
  assignKeys,
  cloneRoutes,
  isChatModel,
  maskKey,
  matchRoute,
  normalizeRoutes,
  pickerGroups,
  routesEqual,
  routeWarnings,
  serializeRoutes,
  targetShare,
  validateRoutes,
  type KeyRoute,
} from '@/features/keyRouting/logic';

// Same rules and keys as deploy/cliproxy/plugins/key-router/router_test.go.
const ROUTES: KeyRoute[] = [
  { prefix: 'aiw-codex-', providers: ['codex'], models: [] },
  { prefix: 'aiw-', providers: ['Claude'], models: [] },
];
const CLAUDE_KEY = 'aiw-pilot-45-0123456789abcdef0123456789abcdef';
const CODEX_KEY = 'aiw-codex-01-0123456789abcdef0123456789abcdef';

describe('key routing: matching mirrors the plugin', () => {
  test('first matching prefix wins', () => {
    expect(matchRoute(ROUTES, CODEX_KEY)).toBe(0);
    expect(matchRoute(ROUTES, CLAUDE_KEY)).toBe(1);
  });

  test('a key matching no rule is denied', () => {
    expect(matchRoute(ROUTES, 'other-key')).toBe(-1);
    expect(assignKeys(ROUTES, ['other-key'])[0]).toEqual({
      key: 'other-key',
      index: -1,
      providers: [],
      models: [],
    });
  });

  test('providers are lower-cased like the plugin', () => {
    expect(assignKeys(ROUTES, [CLAUDE_KEY])[0].providers).toEqual(['claude']);
  });

  test('prefixes are trimmed; an empty prefix matches nothing', () => {
    expect(matchRoute([{ prefix: '  aiw-  ', providers: ['claude'], models: [] }], CLAUDE_KEY)).toBe(0);
    expect(matchRoute([{ prefix: '   ', providers: ['claude'], models: [] }], CLAUDE_KEY)).toBe(-1);
  });
});

describe('key routing: validation mirrors parseConfig', () => {
  test('valid rules have no issues', () => {
    expect(validateRoutes(ROUTES)).toEqual([]);
  });

  test('rejects what the plugin rejects', () => {
    expect(validateRoutes([]).map((i) => i.code)).toEqual(['no_rules']);
    expect(validateRoutes([{ prefix: '', providers: ['claude'], models: [] }])).toEqual([
      { code: 'empty_prefix', index: 0 },
    ]);
    expect(validateRoutes([{ prefix: 'aiw-', providers: [], models: [] }])).toEqual([
      { code: 'no_providers', index: 0 },
    ]);
    expect(validateRoutes([{ prefix: 'aiw-', providers: [' '], models: [] }])).toEqual([
      { code: 'empty_provider', index: 0 },
    ]);
  });
});

describe('key routing: warnings', () => {
  test('a broader rule above shadows a narrower one', () => {
    const warnings = routeWarnings(
      [
        { prefix: 'aiw-', providers: ['claude'], models: [] },
        { prefix: 'aiw-codex-', providers: ['codex'], models: [] },
      ],
      ['claude', 'codex']
    );
    expect(warnings).toContainEqual({ code: 'shadowed', index: 1, by: 0 });
  });

  test('unknown, duplicate and several providers', () => {
    const codes = routeWarnings(
      [{ prefix: 'aiw-', providers: ['claude', 'Claude', 'codx'], models: [] }],
      ['claude', 'codex']
    ).map((w) => `${w.code}:${w.provider ?? ''}`);
    expect(codes).toContain('duplicate_provider:claude');
    expect(codes).toContain('unknown_provider:codx');
    expect(codes).toContain('several_providers:');
  });

  test('no unknown-provider warning without a known list', () => {
    expect(routeWarnings([{ prefix: 'aiw-', providers: ['x'], models: [] }], [])).toEqual([]);
  });
});

describe('key routing: serialization and helpers', () => {
  test('normalizes backend values and serializes the plugin format', () => {
    const read = normalizeRoutes([{ prefix: ' aiw- ', providers: ['Claude'], models: [] }, 'junk']);
    expect(read).toEqual([
      { prefix: ' aiw- ', providers: ['Claude'], models: [] },
      { prefix: '', providers: [], models: [] },
    ]);
    expect(serializeRoutes(read.slice(0, 1))).toEqual([{ prefix: 'aiw-', providers: ['claude'] }]);
    expect(normalizeRoutes(null)).toEqual([]);
  });

  test('equality ignores whitespace and case the plugin ignores', () => {
    expect(
      routesEqual(ROUTES, [
        { prefix: 'aiw-codex- ', providers: ['CODEX'], models: [] },
        { prefix: 'aiw-', providers: ['claude'], models: [] },
      ])
    ).toBe(true);
    expect(routesEqual(ROUTES, [...ROUTES].reverse())).toBe(false);
  });

  test('masking never shows the secret part', () => {
    expect(maskKey(CODEX_KEY)).toBe('aiw-codex-01-••••cdef');
    expect(maskKey(CODEX_KEY)).not.toContain('0123456789ab');
    expect(maskKey('short')).toBe('••••');
    expect(maskKey('sk-somethinglongenough')).toBe('sk-som••••ough');
  });
});

// Same rules as deploy/cliproxy/plugins/key-router/alias_test.go.
const ALIASED: unknown = [
  {
    prefix: 'aiw-codex-',
    providers: ['codex'],
    models: [
      {
        alias: 'claude-sonnet-5-5',
        'rewrite-response-model': true,
        targets: [{ provider: 'Codex', model: 'gpt-5.6-luna' }],
      },
    ],
  },
  {
    prefix: 'sk-',
    providers: ['claude', 'codex'],
    models: [
      {
        alias: 'claude-sonnet-5-5',
        'rewrite-response-model': true,
        targets: [
          { provider: 'claude', model: 'claude-sonnet-5-5' },
          { provider: 'codex', model: 'gpt-5.6-luna', weight: 3 },
        ],
      },
    ],
  },
  { prefix: 'aiw-', providers: ['claude'] },
];

describe('key routing: model aliases', () => {
  test('read, saved and compared in the plugin format', () => {
    const routes = normalizeRoutes(ALIASED);
    expect(routes[0].models[0]).toEqual({
      alias: 'claude-sonnet-5-5',
      rewriteResponseModel: true,
      targets: [{ provider: 'Codex', model: 'gpt-5.6-luna', weight: 1 }],
    });
    expect(routes[2].models).toEqual([]);
    const saved = serializeRoutes(routes);
    expect(saved[0].models?.[0].targets).toEqual([{ provider: 'codex', model: 'gpt-5.6-luna' }]);
    expect(saved[1].models?.[0].targets[1]).toEqual({ provider: 'codex', model: 'gpt-5.6-luna', weight: 3 });
    // A rule without models is saved as before models existed.
    expect(saved[2]).toEqual({ prefix: 'aiw-', providers: ['claude'] });
    expect(validateRoutes(routes)).toEqual([]);
    expect(routesEqual(routes, cloneRoutes(routes))).toBe(true);
  });

  test('saving keeps the models (a panel save never drops them)', () => {
    const routes = normalizeRoutes(ALIASED);
    expect(normalizeRoutes(JSON.parse(JSON.stringify(serializeRoutes(routes))))).toEqual(
      routes.map((r) => ({ ...r, models: r.models.map((m) => ({ ...m, targets: m.targets.map((t) => ({ ...t, provider: t.provider.toLowerCase() })) })) }))
    );
  });

  test('clone is deep', () => {
    const routes = normalizeRoutes(ALIASED);
    const copy = cloneRoutes(routes);
    copy[0].models[0].targets[0].model = 'changed';
    expect(routes[0].models[0].targets[0].model).toBe('gpt-5.6-luna');
  });

  test('rejects what parseModels rejects', () => {
    const rule = (models: unknown): KeyRoute[] =>
      normalizeRoutes([{ prefix: 'a', providers: ['claude'], models }]);
    const codes = (models: unknown) => validateRoutes(rule(models)).map((i) => i.code);
    expect(codes([{ targets: [{ provider: 'claude', model: 'm' }] }])).toEqual(['empty_alias']);
    expect(codes([{ alias: 'x' }])).toEqual(['no_targets']);
    expect(codes([{ alias: 'x', targets: [{ provider: 'claude' }] }])).toEqual(['empty_target']);
    expect(codes([{ alias: 'x', targets: [{ provider: 'codex', model: 'm' }] }])).toEqual([
      'target_not_allowed',
    ]);
    expect(
      codes([
        { alias: 'x', targets: [{ provider: 'claude', model: 'm' }] },
        { alias: 'X', targets: [{ provider: 'claude', model: 'm' }] },
      ])
    ).toEqual(['duplicate_alias']);
    expect(codes([{ alias: 'x', targets: [{ provider: 'claude', model: 'm', weight: -1 }] }])).toEqual([
      'bad_weight',
    ]);
    expect(codes([{ alias: 'x', targets: [{ provider: 'claude', model: 'm', weight: 1.5 }] }])).toEqual([
      'bad_weight',
    ]);
    // weight 0 is the plugin's default (1), not an error.
    expect(codes([{ alias: 'x', targets: [{ provider: 'claude', model: 'm', weight: 0 }] }])).toEqual([]);
    const issue = validateRoutes(rule([{ alias: 'x', targets: [{ provider: 'codex', model: 'm' }] }]))[0];
    expect(issue).toEqual({ code: 'target_not_allowed', index: 0, model: 0, provider: 'codex' });
  });

  test('preview lists the aliases a key sees', () => {
    const routes = normalizeRoutes(ALIASED);
    expect(assignKeys(routes, [CODEX_KEY, CLAUDE_KEY]).map((a) => a.models)).toEqual([
      ['claude-sonnet-5-5'],
      [],
    ]);
  });
});

describe('key routing: model picker', () => {
  const targets = [
    { provider: 'codex', model: 'gpt-5.6-luna', weight: 3 },
    { provider: 'Vertex', model: 'typed-by-hand', weight: 2 },
    { provider: 'codex', model: '', weight: 1 },
  ];
  const catalog = {
    codex: ['gpt-5.6-luna', 'gpt-6.2-sol', 'gpt-image-2'],
    vertex: ['gemini-3.8-flash', 'imagen-4.0-generate-001'],
  };
  const groups = pickerGroups(['codex', 'vertex'], catalog, targets);

  test('lists chat models and the targets the alias already has', () => {
    expect(groups).toEqual([
      { provider: 'codex', models: ['gpt-6.2-sol', 'gpt-5.6-luna'], failed: false },
      { provider: 'vertex', models: ['typed-by-hand', 'gemini-3.8-flash'], failed: false },
    ]);
  });

  test('an unreadable list still shows the current targets', () => {
    expect(pickerGroups(['vertex'], { vertex: null }, [targets[1]])).toEqual([
      { provider: 'vertex', models: ['typed-by-hand'], failed: true },
    ]);
  });

  test('a target of a provider the rule no longer has stays visible', () => {
    expect(pickerGroups(['codex'], catalog, targets).map((g) => g.provider)).toEqual([
      'codex',
      'vertex',
    ]);
  });

  test('several models at once: kept ones keep weight, new ones get 1, unticked ones go', () => {
    const picked = new Set(['codex/gpt-5.6-luna', 'codex/gpt-6.2-sol', 'vertex/gemini-3.8-flash']);
    expect(applyPick(targets, groups, picked)).toEqual([
      targets[0],
      { provider: 'codex', model: 'gpt-6.2-sol', weight: 1 },
      { provider: 'vertex', model: 'gemini-3.8-flash', weight: 1 },
    ]);
    expect(applyPick(targets, groups, new Set())).toEqual([]);
  });

  test('image, video and embedding models are not offered', () => {
    [
      'gemini-3-pro-image',
      'gemini-nano-banana-3',
      'imagen-3.0-fast-generate-001',
      'grok-imagine-video-1.5',
    ].forEach((id) => expect(isChatModel(id)).toBe(false));
    ['gemini-3.8-flash', 'gpt-6.2-sol', 'claude-sonnet-5-5'].forEach((id) =>
      expect(isChatModel(id)).toBe(true)
    );
  });

  test('share of conversations', () => {
    const list = [1, 1, 2].map((weight) => ({ provider: 'codex', model: 'm', weight }));
    expect(list.map((_, i) => targetShare(list, i))).toEqual([0.25, 0.25, 0.5]);
    expect(targetShare([{ ...list[0], weight: 0 }], 0)).toBeNull();
  });
});

describe('model access', () => {
  const rule = (extra: object) =>
    normalizeRoutes([{ prefix: 'vertex-', providers: ['vertex'], ...extra }]);
  const picked = {
    'model-access': 'selected',
    'allowed-models': [{ provider: 'vertex', model: 'gemini-3.5-flash' }],
  };

  test('round trip, and nothing extra for rules without it', () => {
    expect(serializeRoutes(rule(picked))[0]).toEqual({
      prefix: 'vertex-',
      providers: ['vertex'],
      ...picked,
    } as never);
    expect(serializeRoutes(rule({ 'model-access': 'all' }))[0]).toEqual({
      prefix: 'vertex-',
      providers: ['vertex'],
    });
  });

  test('what the plugin would reject is an issue', () => {
    const codes = (extra: object) => validateRoutes(rule(extra)).map((i) => i.code);
    expect(codes(picked)).toEqual([]);
    expect(codes({ 'model-access': 'selected' })).toEqual(['no_allowed']);
    expect(codes({ 'model-access': 'aliases' })).toEqual(['no_aliases']);
    expect(codes({ ...picked, 'allowed-models': [{ provider: 'codex', model: 'x' }] })).toEqual([
      'allowed_provider',
    ]);
  });

  test('the preview shows the picked models', () => {
    expect(assignKeys(rule(picked), ['vertex-1'])[0].models).toEqual(['gemini-3.5-flash']);
  });
});
