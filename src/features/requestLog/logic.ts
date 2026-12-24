/** Types and pure helpers of the Request log page. */

export type Outcome = 'success' | 'failed' | 'canceled';

export interface RequestAttempt {
  provider: string;
  model: string;
  failed: boolean;
  code?: number;
  error?: string;
  ms: number;
}

export interface RequestRecord {
  id: string;
  trace?: string;
  time: string;
  key?: string;
  asked: string;
  provider?: string;
  model?: string;
  stream: boolean;
  outcome: Outcome;
  code: number;
  error_kind?: string;
  error?: string;
  ms: number;
  ttft_ms?: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cached?: number;
  attempts?: RequestAttempt[];
}

export interface TargetStats {
  provider: string;
  model: string;
  total: number;
  success: number;
  failed: number;
  canceled: number;
  avg_ms: number;
  tokens: number;
}

export interface ErrorStats {
  kind: string;
  code: number;
  count: number;
  last: string;
  error: string;
}

export interface SeriesBucket {
  time: string;
  success: number;
  failed: number;
  canceled: number;
}

export interface RequestLogView {
  retention_days: number;
  total: number;
  success: number;
  failed: number;
  canceled: number;
  tokens_in: number;
  tokens_out: number;
  avg_ms: number;
  p95_ms: number;
  targets: TargetStats[];
  errors: ErrorStats[];
  series: SeriesBucket[];
  keys: string[];
  matched: number;
  items: RequestRecord[];
}

export interface RequestLogQuery {
  hours: number;
  key: string;
  outcome: string;
  target: string;
  q: string;
  limit: number;
}

/** Reasons the plugin reports (requestlog.go, errorKind); its "other" has no text of its own. */
export const ERROR_KINDS = [
  'rate_limit',
  'key_limit',
  'no_account',
  'account',
  'model_not_found',
  'bad_request',
  'timeout',
  'upstream',
  'route_denied',
  'model_denied',
  'canceled',
] as const;

export const errorKindKey = (kind: string | undefined) =>
  `request_log.kind_${(ERROR_KINDS as readonly string[]).includes(kind ?? '') ? kind : 'unknown'}`;

const LISTS = ['targets', 'errors', 'series', 'keys', 'items'] as const;

/** Throws when the answer is not a request log (an older plugin, a proxy error page). */
export function normalizeRequestLog(raw: unknown): RequestLogView {
  const view = raw as RequestLogView | null;
  if (
    typeof view !== 'object' ||
    view === null ||
    typeof view.total !== 'number' ||
    LISTS.some((name) => !Array.isArray(view[name]))
  ) {
    throw new Error('Unexpected request log response');
  }
  return view;
}

/** Share of requests that worked; canceled ones say nothing about the service. */
export function successRate(view: Pick<RequestLogView, 'success' | 'failed'>): number | null {
  const ended = view.success + view.failed;
  return ended === 0 ? null : view.success / ended;
}

/** 99.96 % must not read as 100 % while something failed. */
export function formatRate(rate: number | null, locale: string): string {
  if (rate === null) return '–';
  const shown = rate < 1 ? Math.min(Math.floor(rate * 1000) / 1000, 0.999) : 1;
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
    shown
  );
}

export function formatMs(ms: number, locale: string): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const digits = ms < 10_000 ? 1 : 0;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(ms / 1000)} s`;
}

export const formatCompact = (value: number, locale: string) =>
  new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);

/** A round axis maximum at or above the tallest column. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 5, 10].find((factor) => factor * power >= value) ?? 10;
  return step * power;
}

export const targetName = (provider?: string, model?: string) => `${provider ?? ''}/${model ?? ''}`;
