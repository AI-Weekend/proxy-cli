import { describe, expect, test } from 'bun:test';
import en from '@/i18n/locales/en.json';
import {
  ERROR_KINDS,
  errorKindKey,
  formatMs,
  formatRate,
  niceMax,
  normalizeRequestLog,
  successRate,
} from '@/features/requestLog/logic';

describe('request log', () => {
  test('success rate leaves canceled requests out and never rounds a failure away', () => {
    expect(successRate({ success: 0, failed: 0 })).toBeNull();
    expect(successRate({ success: 3, failed: 1 })).toBe(0.75);
    expect(formatRate(9999 / 10000, 'en')).toBe('99.9%');
    expect(formatRate(1, 'en')).toBe('100%');
    expect(formatRate(null, 'en')).toBe('–');
  });

  test('durations', () => {
    expect(formatMs(85, 'en')).toBe('85 ms');
    expect(formatMs(1530, 'en')).toBe('1.5 s');
    expect(formatMs(61_400, 'en')).toBe('61 s');
  });

  test('axis maximum is round and holds the tallest column', () => {
    expect([0, 4, 5, 11, 21, 45, 99, 101].map(niceMax)).toEqual([4, 4, 5, 20, 40, 50, 100, 200]);
  });

  test('every reason has a text; unknown ones fall back', () => {
    const texts = en.request_log as Record<string, string>;
    ERROR_KINDS.forEach((kind) => expect(texts[`kind_${kind}`]).toBeTruthy());
    expect(errorKindKey('new_kind')).toBe('request_log.kind_unknown');
    expect(errorKindKey('rate_limit')).toBe('request_log.kind_rate_limit');
  });

  test('rejects an answer that is not a request log', () => {
    expect(() => normalizeRequestLog('<html>')).toThrow();
    expect(() => normalizeRequestLog({ total: 1 })).toThrow();
  });
});
