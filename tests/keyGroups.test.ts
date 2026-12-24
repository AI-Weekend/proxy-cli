import { describe, expect, test } from 'bun:test';
import en from '@/i18n/locales/en.json';
import {
  addLimit,
  brokenGroups,
  buildMap,
  checkModel,
  connected,
  draftIssues,
  groupKeys,
  hidesModels,
  keyUsageId,
  limitModels,
  newKey,
  nextLimitModel,
  otherLimits,
  ownLimits,
  placeGroup,
  promptState,
  removeGroup,
  setLimitModels,
  setLimitUnit,
  setPrefix,
  setPromptLogged,
  setProviders,
  tightestLimit,
  type GroupDraft,
  type KeyGroup,
} from '@/features/keyGroups/logic';
import { matchRoute, normalizeRoutes, serializeRoutes } from '@/features/keyRouting/logic';
import {
  limitModelId,
  newLimit,
  normalizeLimits,
  serializeLimits,
  validateLimits,
  withModel,
} from '@/features/keyUsage/logic';

const group = (uid: number, prefix: string, rest: Partial<KeyGroup> = {}): KeyGroup => ({
  uid,
  prefix,
  providers: ['codex'],
  models: [],
  ...rest,
});
const limit = (name: string, keys: string[], rest = {}) => ({
  ...newLimit(),
  name,
  keys,
  providers: ['codex'],
  quotaPercent: 10,
  ...rest,
});
const DRAFT: GroupDraft = {
  groups: [
    group(1, 'vibe-', {
      name: 'Vibe',
      models: [
        {
          alias: 'claude-sonnet-5-5',
          rewriteResponseModel: true,
          targets: [
            { provider: 'codex', model: 'gpt-5.6-luna', weight: 3 },
            { provider: 'codex', model: 'gpt-6.2-sol', weight: 1 },
          ],
        },
      ],
    }),
    group(2, 'vertex-', {
      providers: ['vertex'],
      access: 'selected',
      allowed: [{ provider: 'vertex', model: 'gemini-3.8-flash' }],
    }),
  ],
  limits: [
    limit('each', ['vibe-']),
    limit('pool', ['vibe-', 'vertex-'], { scope: 'shared' }),
    limit('one-key', ['vibe-abc']),
  ],
  promptLog: { keys: ['vibe-'], days: 14 },
};

describe('key groups: the saved format', () => {
  test('the name is kept through a save and a load, and left out when empty', () => {
    const saved = serializeRoutes(DRAFT.groups);
    expect(saved[0].name).toBe('Vibe');
    expect('name' in saved[1]).toBe(false);
    expect('uid' in saved[0]).toBe(false);
    expect(normalizeRoutes(saved)[0].name).toBe('Vibe');
  });
});

describe('key groups: limits', () => {
  test('a group owns the limits of exactly its prefix and names the others', () => {
    expect(ownLimits(DRAFT, DRAFT.groups[0]).map((l) => l.limit.name)).toEqual(['each']);
    expect(otherLimits(DRAFT, DRAFT.groups[0]).map((l) => l.name)).toEqual(['pool', 'one-key']);
    expect(otherLimits(DRAFT, DRAFT.groups[1]).map((l) => l.name)).toEqual(['pool']);
  });

  test('a new limit is a quota share where one is reported, tokens elsewhere, with a free name', () => {
    let draft = addLimit(DRAFT, 1, 'each', 'per-key');
    draft = addLimit(draft, 1, 'each', 'per-key');
    draft = addLimit(draft, 2, 'shared', 'total');
    const [a, b, c] = draft.limits.slice(3);
    expect([a.name, b.name, c.name]).toEqual(['vibe-per-key', 'vibe-per-key-2', 'vertex-total']);
    expect([a.kind, a.providers]).toEqual(['quota-percent', ['codex']]);
    expect([c.kind, c.window, c.scope, c.providers]).toEqual(['tokens', 'daily', 'shared', []]);
    // Without an amount it must not be saved.
    expect(brokenGroups(draft)).toEqual(new Set([1, 2]));
  });

  test('changing the unit leaves exactly one amount', () => {
    const daily = setLimitUnit(DRAFT.limits[0], DRAFT.groups[0], 'daily');
    expect(serializeLimits([{ ...daily, tokens: 5 }])[0]).toEqual({
      name: 'each',
      keys: ['vibe-'],
      scope: 'each',
      tokens: 5,
      window: 'daily',
    });
    const back = setLimitUnit({ ...daily, tokens: 5 }, DRAFT.groups[0], 'quota');
    expect([back.tokens, back.providers]).toEqual([0, ['codex']]);
    expect(normalizeLimits(serializeLimits([{ ...back, quotaPercent: 7 }]))[0].quotaPercent).toBe(7);
  });

  test('the fullest per-key budget is shown; shared and unmeasured ones are not', () => {
    const state = (name: string, percent: number, rest = {}) => ({
      name,
      scope: 'each',
      kind: 'quota' as const,
      window: 'weekly',
      limit: 10,
      providers: ['codex'],
      measured: true,
      entries: [{ id: 'k', label: '', used: percent / 10, percent, exceeded: false }],
      ...rest,
    });
    const states = [
      state('a', 20),
      state('b', 70),
      state('c', 90, { scope: 'shared' }),
      state('d', 95, { measured: false }),
    ];
    expect(tightestLimit(states, 'k')?.state.name).toBe('b');
    expect(tightestLimit(states, 'other')).toBeNull();
  });
});

describe('key groups: changing a group', () => {
  test('limits and prompt log follow a new prefix', () => {
    const next = setPrefix(DRAFT, 1, ' coding- ');
    expect(next.groups[0].prefix).toBe('coding-');
    expect(next.limits.map((l) => l.keys)).toEqual([
      ['coding-'],
      ['coding-', 'vertex-'],
      ['vibe-abc'],
    ]);
    expect(next.promptLog.keys).toEqual(['coding-']);
  });

  test('an empty prefix and one of another group change nothing', () => {
    expect(setPrefix(DRAFT, 1, ' ')).toBe(DRAFT);
    expect(setPrefix(DRAFT, 1, 'vertex-')).toBe(DRAFT);
  });

  test('a longer prefix is placed before the group that would take its keys', () => {
    const groups = [group(1, 'a-'), group(2, 'b-'), group(3, 'b-x-')];
    const placed = placeGroup(groups, 3);
    expect(placed.map((g) => g.uid)).toEqual([1, 3, 2]);
    expect(placed[matchRoute(placed, 'b-x-1')].uid).toBe(3);
    expect(placed[matchRoute(placed, 'b-1')].uid).toBe(2);
    expect(placeGroup(groups, 2)).toBe(groups);
    expect(groupKeys(placed, 2, ['b-1', 'b-x-1', 'z'])).toEqual(['b-1']);
  });

  test('leaving a provider drops its models and moves the quota limit', () => {
    const both = setProviders(DRAFT, 1, ['codex', 'claude']);
    expect(both.limits[0].providers).toEqual(['codex']);
    const moved = setProviders(both, 1, ['claude']);
    expect(moved.groups[0].models[0].targets).toEqual([]);
    expect(moved.limits[0].providers).toEqual(['claude']);
    // The pool belongs to two groups: not this page's to change.
    expect(moved.limits[1].providers).toEqual(['codex']);
    // No provider at all, then one again: the limit is whole again.
    const again = setProviders(setProviders(DRAFT, 1, []), 1, ['codex']);
    expect(again.limits[0].providers).toEqual(['codex']);
  });

  test('deleting takes the own limits and its entries elsewhere', () => {
    const next = removeGroup(DRAFT, 1);
    expect(next.groups.map((g) => g.uid)).toEqual([2]);
    expect(next.limits.map((l) => [l.name, l.keys])).toEqual([
      ['pool', ['vertex-']],
      ['one-key', ['vibe-abc']],
    ]);
    expect(next.promptLog.keys).toEqual([]);
    expect(DRAFT.limits).toHaveLength(3);
  });

  test('prompt log: own, wider, single keys, off', () => {
    const state = (keys: string[]) =>
      promptState({ ...DRAFT, promptLog: { keys, days: 14 } }, DRAFT.groups[0]);
    expect([state(['vibe-']), state(['vi']), state(['vibe-abc']), state(['x'])]).toEqual([
      'on',
      'wider',
      'some',
      'off',
    ]);
    const off = setPromptLogged(DRAFT, DRAFT.groups[0], false);
    expect(off.promptLog.keys).toEqual([]);
    expect(setPromptLogged(off, DRAFT.groups[0], true).promptLog.keys).toEqual(['vibe-']);
  });
});

describe('key groups: trying a model name mirrors the plugin', () => {
  const catalog = { codex: ['gpt-6.2-sol'], vertex: null };
  const [vibe, vertex] = DRAFT.groups;

  test('an alias wins, whatever its case', () => {
    expect(checkModel(vibe, 'Claude-Sonnet-5-5', catalog)).toEqual({
      kind: 'alias',
      targets: [
        { model: 'gpt-5.6-luna', share: 0.75 },
        { model: 'gpt-6.2-sol', share: 0.25 },
      ],
    });
  });

  test('all: hidden models still work, until only the names are allowed', () => {
    expect(hidesModels(vibe)).toBe(true);
    expect(checkModel(vibe, 'gpt-6.2-sol', catalog)).toEqual({ kind: 'works', hidden: true });
    expect(checkModel(vibe, 'nope', catalog)).toEqual({ kind: 'unlisted' });
    expect(checkModel({ ...vibe, access: 'aliases' }, 'gpt-6.2-sol', catalog)).toEqual({
      kind: 'denied',
      names: ['claude-sonnet-5-5'],
    });
  });

  test('selected: the picked models, also as clients write them', () => {
    for (const name of ['gemini-3.8-flash', 'models/gemini-3.8-flash', 'gemini-3.8-flash(high)']) {
      expect(checkModel(vertex, name, catalog)).toEqual({ kind: 'works', hidden: false });
    }
    expect(checkModel(vertex, 'gemini-4-neon', catalog)?.kind).toBe('denied');
    expect(checkModel(vertex, ' ', catalog)).toBeNull();
  });
});

describe('key groups: keys', () => {
  test('a new key has the prefix and 128 random bits', () => {
    expect(newKey('vibe-')).toMatch(/^vibe-[0-9a-f]{32}$/);
    expect(newKey('vibe-')).not.toBe(newKey('vibe-'));
  });

  test('the usage id is the start of the hash the plugin uses', () => {
    const hash = new Bun.CryptoHasher('sha256')
      .update('cli-proxy-api:caller-scope:v1\0vibe-abc')
      .digest('hex');
    expect(keyUsageId(' vibe-abc ')).toBe(hash.slice(0, 16));
  });
});

describe('key groups: the map', () => {
  const map = buildMap(DRAFT.groups, ['claude', 'codex', 'vertex']);

  test('shows aliases on their model, the open rest of a provider, and unused accounts', () => {
    expect(map.models.map((m) => [m.provider, m.model, m.aliases])).toEqual([
      ['codex', 'gpt-5.6-luna', ['claude-sonnet-5-5']],
      ['codex', 'gpt-6.2-sol', ['claude-sonnet-5-5']],
      ['codex', '', []],
      ['vertex', 'gemini-3.8-flash', []],
    ]);
    expect(map.providers.map((p) => p.provider)).toEqual(['codex', 'vertex', 'claude']);
  });

  test('restricting to the names removes the open line', () => {
    const closed = buildMap([{ ...DRAFT.groups[0], access: 'aliases' }], []);
    expect(closed.models.map((m) => m.model)).toEqual(['gpt-5.6-luna', 'gpt-6.2-sol']);
  });

  test('follows the lines from every side', () => {
    expect(connected(map, 'group:2')).toEqual(
      new Set(['group:2', 'model:vertex/gemini-3.8-flash', 'provider:vertex'])
    );
    expect(connected(map, 'model:codex/gpt-6.2-sol').has('group:1')).toBe(true);
    expect(connected(map, 'provider:codex').has('group:2')).toBe(false);
    expect(connected(map, 'provider:claude')).toEqual(new Set(['provider:claude']));
  });
});

test('every problem the plugin would reject has a text', () => {
  const codes = [
    'no_providers',
    'empty_provider',
    'empty_alias',
    'duplicate_alias',
    'no_targets',
    'empty_target',
    'target_not_allowed',
    'bad_weight',
    'no_allowed',
    'no_aliases',
    'allowed_provider',
  ];
  const texts = en.key_groups as Record<string, string>;
  expect(codes.filter((code) => !texts[`issue_${code}`])).toEqual([]);
  expect(draftIssues(DRAFT)).toEqual({ routes: [], limits: [], promptLog: [] });
});

describe('key groups: limits per model', () => {
  const picked = group(1, 'aiw-', {
    access: 'selected',
    allowed: [
      { provider: 'codex', model: 'gpt-6.2-sol' },
      { provider: 'codex', model: 'gpt-5.6-luna' },
    ],
  });
  const base: GroupDraft = { groups: [picked], limits: [], promptLog: { keys: [], days: 14 } };

  test('each picked model gets its own amount: 10% and 5% of the week', () => {
    let draft = base;
    for (const amount of [10, 5]) {
      const model = nextLimitModel(draft, picked, limitModels(picked, null))!;
      draft = addLimit(draft, 1, 'each', model.id, model);
      draft = {
        ...draft,
        limits: draft.limits.map((l) => (l.quotaPercent ? l : { ...l, quotaPercent: amount })),
      };
    }
    expect(nextLimitModel(draft, picked, limitModels(picked, null))).toBeUndefined();
    expect(draftIssues(draft).limits).toEqual([]);
    const saved = serializeLimits(draft.limits);
    expect(saved).toEqual([
      {
        name: 'aiw-gpt-6.2-sol',
        keys: ['aiw-'],
        scope: 'each',
        providers: ['codex'],
        models: ['gpt-6.2-sol'],
        'quota-percent': 10,
      },
      {
        name: 'aiw-gpt-5.6-luna',
        keys: ['aiw-'],
        scope: 'each',
        providers: ['codex'],
        models: ['gpt-5.6-luna'],
        'quota-percent': 5,
      },
    ]);
    expect(serializeLimits(normalizeLimits(saved))).toEqual(saved);
  });

  test('a limit is about the model that runs, also behind an alias', () => {
    expect(limitModels(DRAFT.groups[0], { codex: ['gpt-9'] })).toEqual([
      { provider: 'codex', id: 'gpt-5.6-luna', model: 'gpt-5.6-luna', aliases: ['claude-sonnet-5-5'] },
      { provider: 'codex', id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', aliases: ['claude-sonnet-5-5'] },
      { provider: 'codex', id: 'gpt-9', model: 'gpt-9', aliases: [] },
    ]);
  });

  test('names are compared as the plugin does, and an empty one is refused', () => {
    expect(['Models/GPT-X', 'models/GPT-X(high)', ' gpt-x '].map(limitModelId)).toEqual([
      'models/gpt-x',
      'gpt-x',
      'gpt-x',
    ]);
    expect(withModel(['gpt-x'], 'GPT-X(low)')).toEqual(['gpt-x']);
    expect(validateLimits([limit('a', ['k'], { models: [' '] })]).map((i) => i.code)).toEqual([
      'empty_model',
    ]);
  });

  test('a quota limit follows its models to their account', () => {
    const both = group(1, 'x-', {
      providers: ['codex', 'claude'],
      access: 'selected',
      allowed: [
        { provider: 'codex', model: 'gpt-x' },
        { provider: 'claude', model: 'opus' },
      ],
    });
    const [gpt, opus] = limitModels(both, null);
    const start = limit('a', ['x-'], { providers: ['codex', 'claude'] });
    const one = setLimitModels(start, both, [opus]);
    expect([one.models, one.providers]).toEqual([['opus'], ['claude']]);
    expect(setLimitModels(one, both, [gpt, opus]).providers).toEqual(['codex', 'claude']);
    expect(setLimitModels(one, both, []).providers).toEqual(['codex', 'claude']);
  });
});
