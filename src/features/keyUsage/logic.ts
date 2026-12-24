/**
 * Usage & limits: token usage per client key, budgets, and the prompt log of the key-router
 * plugin (`plugins.configs.key-router.limits` and `.prompt-log`).
 *
 * Normalising, serialising and validation mirror the plugin's own parsing
 * (deploy/cliproxy/plugins/key-router/limits.go `parseLimits`, promptlog.go `parsePromptLog`):
 * a config the plugin rejects makes it deny every key, so nothing with an issue may be saved.
 */
import { maskKey } from '@/features/keyRouting/logic';

export type LimitKind = 'quota-percent' | 'tokens';

export interface KeyLimit {
  name: string;
  /** Key prefixes, or full keys. */
  keys: string[];
  /** each | shared; anything else is kept so it shows up as an issue. */
  scope: string;
  providers: string[];
  /** Models that run (never an alias) the limit is about; empty: every model. */
  models: string[];
  /** 0: not set. NaN: not a number. */
  quotaPercent: number;
  /** 0: not set. NaN: not a number. */
  tokens: number;
  /** daily | weekly; only used with tokens. */
  window: string;
  /** Which of the two amounts the editor shows. */
  kind: LimitKind;
}

/** A limit in the plugin's format (limitRule), as it is saved. */
export interface SavedKeyLimit {
  name: string;
  keys: string[];
  scope: string;
  providers?: string[];
  models?: string[];
  'quota-percent'?: number;
  tokens?: number;
  window?: string;
}

export interface PromptLogConfig {
  keys: string[];
  days: number;
}

export const DEFAULT_PROMPT_DAYS = 14;
export const MAX_PROMPT_DAYS = 90;

/** Providers whose answers carry a weekly quota (ledger.go). */
export const QUOTA_PROVIDERS = ['claude', 'codex'];

export type LimitIssueCode =
  | 'empty_name'
  | 'duplicate_name'
  | 'no_keys'
  | 'empty_key'
  | 'empty_provider'
  | 'empty_model'
  | 'bad_scope'
  | 'bad_amount'
  | 'one_amount'
  | 'quota_needs_providers'
  | 'bad_window';

export interface LimitIssue {
  code: LimitIssueCode;
  index: number;
}

export type PromptLogIssueCode = 'prompt_empty_key' | 'prompt_bad_days';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Go's strings.TrimSpace. */
const trim = (value: string) => value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');

/**
 * Go's strings.ToLower: one character at a time. JavaScript turns "İ" into two characters, so
 * the plugin would see a duplicate name ("İ", "i") that the page does not.
 */
const lower = (value: string) =>
  Array.from(value, (char) => (char === 'İ' ? 'i' : char.toLowerCase())).join('');

const word = (value: string) => lower(trim(value));

const asString = (value: unknown) => (typeof value === 'string' ? value : String(value ?? ''));

/** A list of strings; a value that is not a list becomes one empty entry, which is an issue. */
const asList = (value: unknown): string[] => {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value.map(asString) : [''];
};

const asNumber = (value: unknown) => {
  if (value === undefined || value === null) return 0;
  return typeof value === 'number' ? value : NaN;
};

/**
 * The plugin's modelID: limits compare models without case, Gemini's "models/" and the thinking
 * suffix, "name(high)".
 */
export const limitModelId = (name: string) => {
  const plain = trim(name).replace(/^models\//, '');
  const open = plain.lastIndexOf('(');
  return word(open > 0 && plain.endsWith(')') ? plain.slice(0, open) : plain);
};

export const newLimit = (): KeyLimit => ({
  name: '',
  keys: [],
  scope: 'each',
  providers: [],
  models: [],
  quotaPercent: 0,
  tokens: 0,
  window: 'weekly',
  kind: 'quota-percent',
});

/** Backend value -> limits; anything that is not a limit becomes an empty one so it shows up. */
export function normalizeLimits(value: unknown): KeyLimit[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return [newLimit()];
  return value.map((entry) => {
    if (!isRecord(entry)) return newLimit();
    const quotaPercent = asNumber(entry['quota-percent']);
    const tokens = asNumber(entry.tokens);
    return {
      name: asString(entry.name),
      keys: asList(entry.keys),
      scope: word(asString(entry.scope)) || 'each',
      providers: asList(entry.providers),
      models: asList(entry.models),
      quotaPercent,
      tokens,
      window: word(asString(entry.window)) || 'weekly',
      kind: tokens !== 0 && quotaPercent === 0 ? 'tokens' : 'quota-percent',
    };
  });
}

/** Limits as they are saved. Unset fields are left out; a quota limit is always weekly. */
export function serializeLimits(limits: KeyLimit[]): SavedKeyLimit[] {
  return limits.map((limit) => ({
    name: trim(limit.name),
    keys: limit.keys.map(trim),
    scope: word(limit.scope) || 'each',
    ...(limit.providers.length > 0 ? { providers: limit.providers.map(word) } : {}),
    ...(limit.models.length > 0 ? { models: limit.models.map(limitModelId) } : {}),
    ...(limit.quotaPercent !== 0 ? { 'quota-percent': limit.quotaPercent } : {}),
    ...(limit.tokens !== 0 ? { tokens: limit.tokens } : {}),
    ...(limit.quotaPercent > 0 ? {} : { window: word(limit.window) || 'weekly' }),
  }));
}

/** The plugin's parseLimits checks. It stops at the first error, the page lists them all. */
export function validateLimits(limits: KeyLimit[]): LimitIssue[] {
  const issues: LimitIssue[] = [];
  const seen = new Set<string>();
  limits.forEach((limit, index) => {
    const add = (code: LimitIssueCode) => issues.push({ code, index });
    const name = word(limit.name);
    if (!name) add('empty_name');
    else if (seen.has(name)) add('duplicate_name');
    seen.add(name);

    if (limit.keys.length === 0) add('no_keys');
    else if (limit.keys.some((key) => !trim(key))) add('empty_key');
    if (limit.providers.some((provider) => !trim(provider))) add('empty_provider');
    if (limit.models.some((model) => !limitModelId(model))) add('empty_model');
    if (!['', 'each', 'shared'].includes(word(limit.scope))) add('bad_scope');

    const { quotaPercent, tokens } = limit;
    // Tokens is an int64 in the plugin: a fraction would be cut off there.
    if (
      !(quotaPercent >= 0 && quotaPercent <= 100) ||
      !Number.isSafeInteger(tokens) ||
      tokens < 0
    ) {
      add('bad_amount');
    } else if (quotaPercent > 0 === tokens > 0) {
      add('one_amount');
    }
    if (quotaPercent > 0) {
      if (limit.providers.length === 0) add('quota_needs_providers');
    } else if (!['', 'daily', 'weekly'].includes(word(limit.window))) {
      add('bad_window');
    }
  });
  return issues;
}

/** Providers of a quota limit that never report a weekly quota: nothing is measured there. */
export const unreportedProviders = (limit: KeyLimit): string[] =>
  limit.quotaPercent > 0 || limit.kind === 'quota-percent'
    ? limit.providers.map(word).filter((p) => p && !QUOTA_PROVIDERS.includes(p))
    : [];

/** Adds a model once, as the plugin compares it. */
export const withModel = (models: string[], added: string): string[] => {
  const id = limitModelId(added);
  return !id || models.some((m) => limitModelId(m) === id) ? models : [...models, id];
};

/** Changing the kind drops the other amount: the plugin takes exactly one. */
export const withKind = (limit: KeyLimit, kind: LimitKind): KeyLimit => ({
  ...limit,
  kind,
  quotaPercent: kind === 'quota-percent' ? limit.quotaPercent : 0,
  tokens: kind === 'tokens' ? limit.tokens : 0,
});

/** Missing, null and 0 days mean the default, as in the plugin. */
export function normalizePromptLog(value: unknown): PromptLogConfig {
  if (value === undefined || value === null) return { keys: [], days: DEFAULT_PROMPT_DAYS };
  if (!isRecord(value)) return { keys: [''], days: DEFAULT_PROMPT_DAYS };
  const days = asNumber(value.days);
  return { keys: asList(value.keys), days: days === 0 ? DEFAULT_PROMPT_DAYS : days };
}

export const serializePromptLog = (config: PromptLogConfig): PromptLogConfig => ({
  keys: config.keys.map(trim),
  days: config.days,
});

/** The plugin's parsePromptLog checks (0 days, its "not set", is never written by the page). */
export function validatePromptLog(config: PromptLogConfig): PromptLogIssueCode[] {
  const issues: PromptLogIssueCode[] = [];
  if (config.keys.some((key) => !trim(key))) issues.push('prompt_empty_key');
  if (!Number.isInteger(config.days) || config.days < 1 || config.days > MAX_PROMPT_DAYS) {
    issues.push('prompt_bad_days');
  }
  return issues;
}

/** NaN and null serialise alike; both are invalid, so an edit between them does not matter. */
export const limitsEqual = (a: KeyLimit[], b: KeyLimit[]) =>
  JSON.stringify(serializeLimits(a)) === JSON.stringify(serializeLimits(b));

export const promptLogEqual = (a: PromptLogConfig, b: PromptLogConfig) =>
  JSON.stringify(serializePromptLog(a)) === JSON.stringify(serializePromptLog(b));

/** How many of the proxy's keys the entries cover (the plugin's hasAnyPrefix). */
export const countMatching = (entries: string[], proxyKeys: string[]) => {
  const prefixes = entries.map(trim).filter(Boolean);
  return proxyKeys.filter((key) => prefixes.some((prefix) => trim(key).startsWith(prefix))).length;
};

/**
 * A key entry for display: a short prefix as it is, a full key (or something long enough to be
 * most of one) masked.
 */
export function displayKeyEntry(entry: string, proxyKeys: string[]): string {
  const value = trim(entry);
  const isKey = proxyKeys.some((key) => trim(key) === value);
  const secretTail = /[0-9a-f]{12,}$/i.test(value);
  const looksLikePrefix = value.length <= 20 || (value.endsWith('-') && value.length <= 40);
  return isKey || secretTail || !looksLikePrefix ? maskKey(value) : value;
}

/* Live data: GET /v0/management/key-router/usage and /prompts. */

export interface UsageCounter {
  requests: number;
  failed: number;
  fresh: number;
  cached: number;
  out: number;
  counted: number;
}

export interface KeyUsage {
  id: string;
  label: string;
  last?: string;
  today: UsageCounter;
  week: UsageCounter;
  /** Seven days, oldest first; the last one is today. */
  days: UsageCounter[];
  /** This week, per provider. */
  providers: (UsageCounter & { provider: string })[];
}

export interface LimitEntry {
  id: string;
  label: string;
  used: number;
  percent: number;
  exceeded: boolean;
}

export interface LimitState {
  name: string;
  scope: string;
  kind: 'quota' | 'tokens';
  window: string;
  limit: number;
  providers: string[];
  models?: string[];
  measured: boolean;
  resets_at?: string;
  entries: LimitEntry[];
  /** Shared limits: what each key took of the budget. */
  members?: LimitEntry[];
}

export interface AccountQuota {
  provider: string;
  account: string;
  used_percent: number;
  outside_percent: number;
  resets_at: string;
  shares: LimitEntry[];
}

export interface UsageView {
  now: string;
  day_start: string;
  week_start: string;
  keys: KeyUsage[];
  limits: LimitState[];
  accounts: AccountQuota[];
}

export interface PromptRecord {
  id: string;
  time: string;
  key_id: string;
  key: string;
  session?: string;
  asked: string;
  text: string;
  truncated?: boolean;
}

export interface PromptView {
  now: string;
  enabled: boolean;
  days: number;
  keys: string[];
  items: PromptRecord[];
  has_more: boolean;
}

export interface PromptQuery {
  hours: number;
  key: string;
  q: string;
  limit: number;
  offset: number;
}

const hasLists = (value: unknown, names: string[]): value is Record<string, unknown> =>
  isRecord(value) && names.every((name) => Array.isArray(value[name]));

/** Throws when the answer is not a usage view (an older plugin, a proxy error page). */
export function normalizeUsage(raw: unknown): UsageView {
  if (!hasLists(raw, ['keys', 'limits', 'accounts'])) throw new Error('Unexpected usage response');
  return raw as unknown as UsageView;
}

export function normalizePrompts(raw: unknown): PromptView {
  if (!hasLists(raw, ['keys', 'items'])) throw new Error('Unexpected prompt log response');
  return raw as unknown as PromptView;
}

const promptId = (item: PromptRecord) => `${item.key_id}/${item.id}`;

/** The next page after the shown ones; a prompt that arrived meanwhile shifts the pages. */
export function appendPrompts(shown: PromptRecord[], next: PromptRecord[]): PromptRecord[] {
  const have = new Set(shown.map(promptId));
  return [...shown, ...next.filter((item) => !have.has(promptId(item)))];
}

/**
 * The calendar day `back` days before the server's today, as a UTC date to format in UTC: the
 * browser may be in another time zone than the server that counts the days.
 */
export function serverDay(dayStart: string, back: number): Date {
  const [year, month, day] = dayStart.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - back));
}
