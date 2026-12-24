import { describe, expect, test } from 'bun:test';
import en from '@/i18n/locales/en.json';
import {
  appendPrompts,
  countMatching,
  displayKeyEntry,
  limitsEqual,
  newLimit,
  normalizeLimits,
  normalizePromptLog,
  normalizePrompts,
  normalizeUsage,
  promptLogEqual,
  serializeLimits,
  serializePromptLog,
  serverDay,
  unreportedProviders,
  validateLimits,
  validatePromptLog,
  withKind,
  type KeyLimit,
  type PromptRecord,
} from '@/features/keyUsage/logic';

const KEY = 'vibe-coding-ab-0123456789abcdef0123456789abcdef';
const quota = (change: Partial<KeyLimit> = {}): KeyLimit => ({
  ...newLimit(),
  name: 'pool',
  keys: ['vibe-'],
  providers: ['codex'],
  quotaPercent: 60,
  ...change,
});
const tokens = (change: Partial<KeyLimit> = {}): KeyLimit =>
  quota({ kind: 'tokens', quotaPercent: 0, tokens: 5_000_000, providers: [], ...change });
const codes = (...limits: KeyLimit[]) => validateLimits(limits).map((issue) => issue.code);

describe('limits: config format', () => {
  test('an old config without the fields loads as no limits and no prompt log', () => {
    for (const missing of [undefined, null]) {
      expect(normalizeLimits(missing)).toEqual([]);
      expect(normalizePromptLog(missing)).toEqual({ keys: [], days: 14 });
    }
    expect(validateLimits([])).toEqual([]);
    expect(validatePromptLog(normalizePromptLog(undefined))).toEqual([]);
  });

  test('serialises exactly the fields of the Go struct limitRule', () => {
    expect(
      serializeLimits([
        quota({ name: ' Pool ', keys: [' vibe- '], scope: 'Shared', providers: [' Codex '] }),
        tokens({ window: 'daily' }),
      ])
    ).toEqual([
      {
        name: 'Pool',
        keys: ['vibe-'],
        scope: 'shared',
        providers: ['codex'],
        'quota-percent': 60,
      },
      { name: 'pool', keys: ['vibe-'], scope: 'each', tokens: 5_000_000, window: 'daily' },
    ]);
  });

  test('defaults of the plugin apply on load and survive a round trip', () => {
    const saved = [{ name: 'a', keys: ['k-'], tokens: 10 }];
    const loaded = normalizeLimits(saved);
    expect(loaded[0]).toMatchObject({ scope: 'each', window: 'weekly', kind: 'tokens' });
    expect(limitsEqual(loaded, normalizeLimits(serializeLimits(loaded)))).toBe(true);
    expect(limitsEqual(loaded, [{ ...loaded[0], tokens: 11 }])).toBe(false);
  });

  test('broken values show up as issues instead of being repaired silently', () => {
    expect(validateLimits(normalizeLimits({ name: 'x' }))).not.toEqual([]);
    expect(validateLimits(normalizeLimits(['x']))).not.toEqual([]);
    const typed = { name: 'a', keys: 'k-', providers: 'codex', 'quota-percent': '60' };
    expect(codes(...normalizeLimits([typed]))).toEqual([
      'empty_key',
      'empty_provider',
      'bad_amount',
    ]);
  });
});

describe('limits: validation mirrors parseLimits', () => {
  test('accepts valid limits', () => {
    expect(codes(quota(), tokens({ name: 'b' }), quota({ name: 'c', scope: '' }))).toEqual([]);
    expect(codes(quota({ quotaPercent: 0.5 }), tokens({ name: 'b', window: '' }))).toEqual([]);
    expect(codes(quota({ quotaPercent: 100, window: 'monthly' }))).toEqual([]);
  });

  test('names are required and unique, compared as Go lower-cases them', () => {
    expect(codes(quota({ name: ' ' }))).toEqual(['empty_name']);
    expect(codes(quota(), quota({ name: ' POOL' }))).toEqual(['duplicate_name']);
    expect(codes(quota({ name: 'İ' }), quota({ name: 'i' }))).toEqual(['duplicate_name']);
  });

  test('keys, providers, scope and window', () => {
    expect(codes(quota({ keys: [] }))).toEqual(['no_keys']);
    expect(codes(quota({ keys: ['a', ' '] }))).toEqual(['empty_key']);
    expect(codes(quota({ providers: ['codex', ''] }))).toEqual(['empty_provider']);
    expect(codes(quota({ providers: [] }))).toEqual(['quota_needs_providers']);
    expect(codes(quota({ scope: 'all' }))).toEqual(['bad_scope']);
    expect(codes(tokens({ window: 'monthly' }))).toEqual(['bad_window']);
  });

  test('exactly one amount, in range', () => {
    expect(codes(quota({ quotaPercent: 0 }))).toEqual(['one_amount']);
    expect(codes(quota({ tokens: 5 }))).toEqual(['one_amount']);
    for (const quotaPercent of [-1, 100.1, NaN, Infinity]) {
      expect(codes(quota({ quotaPercent }))).toContain('bad_amount');
    }
    for (const amount of [-1, 1.5, NaN, 1e21]) {
      expect(codes(tokens({ tokens: amount }))).toContain('bad_amount');
    }
  });

  test('changing the kind leaves one amount', () => {
    const both = quota({ tokens: 5 });
    expect(codes(withKind(both, 'quota-percent'))).toEqual([]);
    expect(codes(withKind(both, 'tokens'))).toEqual([]);
    expect(serializeLimits([withKind(both, 'tokens')])[0]).not.toHaveProperty('quota-percent');
  });

  test('warns about providers that never report a quota', () => {
    expect(unreportedProviders(quota({ providers: ['Codex', 'Vertex'] }))).toEqual(['vertex']);
    expect(unreportedProviders(tokens({ providers: ['vertex'] }))).toEqual([]);
  });
});

describe('prompt log mirrors parsePromptLog', () => {
  test('missing or 0 days is the default', () => {
    expect(normalizePromptLog({ keys: ['a'] })).toEqual({ keys: ['a'], days: 14 });
    expect(normalizePromptLog({ keys: null, days: 0 })).toEqual({ keys: [], days: 14 });
  });

  test('days 1 to 90, no empty key', () => {
    expect(validatePromptLog({ keys: ['a'], days: 1 })).toEqual([]);
    expect(validatePromptLog({ keys: [], days: 90 })).toEqual([]);
    for (const days of [0, -1, 91, 1.5, NaN]) {
      expect(validatePromptLog({ keys: [], days })).toEqual(['prompt_bad_days']);
    }
    expect(validatePromptLog({ keys: [' '], days: 14 })).toEqual(['prompt_empty_key']);
    expect(validatePromptLog(normalizePromptLog('on'))).toEqual(['prompt_empty_key']);
    expect(validatePromptLog(normalizePromptLog({ days: '7' }))).toEqual(['prompt_bad_days']);
  });

  test('saves trimmed keys and days only', () => {
    const config = { keys: [' a '], days: 7 };
    expect(serializePromptLog(config)).toEqual({ keys: ['a'], days: 7 });
    expect(promptLogEqual(config, { keys: ['a'], days: 7 })).toBe(true);
    expect(promptLogEqual(config, { keys: ['a'], days: 8 })).toBe(false);
  });
});

describe('usage page helpers', () => {
  test('full keys are never shown, prefixes are', () => {
    expect(displayKeyEntry('vibe-coding-', [KEY])).toBe('vibe-coding-');
    for (const secret of [KEY, KEY.slice(0, -1), 'sk-proj-AbCdEfGhIjKlMnOpQrStUv']) {
      expect(displayKeyEntry(secret, [KEY])).toContain('••••');
      expect(displayKeyEntry(secret, [KEY])).not.toContain(secret.slice(-12));
    }
    expect(displayKeyEntry('short-key', ['short-key'])).toContain('••••');
  });

  test('counts the keys an entry covers', () => {
    expect(countMatching(['vibe-', KEY], [KEY, 'aiw-1'])).toBe(1);
    expect(countMatching([' '], [KEY])).toBe(0);
  });

  test('server days do not depend on the browser time zone', () => {
    const day = (back: number) =>
      serverDay('2026-03-01T00:00:00+03:00', back).toISOString().slice(0, 10);
    expect([day(0), day(1), day(6)]).toEqual(['2026-03-01', '2026-02-28', '2026-02-23']);
  });

  test('paging skips prompts already shown', () => {
    const item = (id: string) => ({ id, key_id: 'k' }) as PromptRecord;
    const ids = appendPrompts([item('3'), item('2')], [item('2'), item('1')]).map((i) => i.id);
    expect(ids).toEqual(['3', '2', '1']);
  });

  test('rejects answers of an older plugin or an error page', () => {
    expect(() => normalizeUsage('<html>')).toThrow();
    expect(() => normalizeUsage({ keys: [] })).toThrow();
    expect(() => normalizePrompts({ items: [] })).toThrow();
    expect(normalizeUsage({ keys: [], limits: [], accounts: [] }).keys).toEqual([]);
  });

  test('every issue has a text', () => {
    const texts = en.key_usage as Record<string, string>;
    [
      'empty_name',
      'duplicate_name',
      'no_keys',
      'empty_key',
      'empty_provider',
      'bad_scope',
      'bad_amount',
      'one_amount',
      'quota_needs_providers',
      'bad_window',
      'prompt_empty_key',
      'prompt_bad_days',
    ].forEach((code) => expect(texts[`issue_${code}`]).toBeTruthy());
  });
});
