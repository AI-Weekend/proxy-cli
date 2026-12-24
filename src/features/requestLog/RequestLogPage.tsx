/**
 * Request log page: where each request went, whether it worked and why it did not. The data
 * comes from the key-router plugin, which keeps it on the server without prompts or answers.
 */

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { IconChevronDown, IconChevronUp } from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { requestLogApi } from '@/services/api/requestLog';
import { useAuthStore } from '@/stores';
import { getErrorMessage } from '@/utils/helpers';
import {
  errorKindKey,
  formatCompact,
  formatMs,
  formatRate,
  niceMax,
  successRate,
  targetName,
  type Outcome,
  type RequestLogView,
  type RequestRecord,
  type SeriesBucket,
} from './logic';
import styles from './RequestLogPage.module.scss';

const RANGES = [1, 24, 168, 720] as const;
const PAGE = 50;
const MAX_ROWS = 500;
const REFRESH_MS = 10_000;

const OUTCOME_CLASS: Record<Outcome, string> = {
  success: styles.success,
  failed: styles.failed,
  canceled: styles.canceled,
};

export function RequestLogPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const apiBase = useAuthStore((state) => state.apiBase);

  const [hours, setHours] = useState(24);
  const [key, setKey] = useState('');
  const [outcome, setOutcome] = useState('');
  const [target, setTarget] = useState('');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [view, setView] = useState<RequestLogView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (connectionStatus !== 'connected') {
      setError(t('notification.connection_required'));
      return;
    }
    try {
      const next = await requestLogApi.get(apiBase, {
        hours,
        key,
        outcome,
        target,
        q: search,
        limit,
      });
      if (request !== requestRef.current) return;
      setView(next);
      setError(null);
    } catch (err: unknown) {
      if (request === requestRef.current) setError(getErrorMessage(err));
    }
  }, [apiBase, connectionStatus, hours, key, limit, outcome, search, t, target]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      // Late responses for other filters must not replace the current ones.
      requestRef.current += 1;
    };
  }, [load]);
  useHeaderRefresh(load);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchText.trim());
      setLimit(PAGE);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const filter = (apply: (value: string) => void) => (value: string) => {
    apply(value);
    setLimit(PAGE);
  };
  const count = (value: number) => new Intl.NumberFormat(locale).format(value);
  const dateTime = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' }).format(
      new Date(value)
    );

  const renderSummary = (data: RequestLogView) => (
    <dl className={styles.tiles}>
      {[
        [t('request_log.total'), count(data.total), ''],
        [
          t('request_log.success_rate'),
          formatRate(successRate(data), locale),
          t('request_log.success_rate_hint'),
        ],
        [
          t('request_log.failed'),
          count(data.failed),
          t('request_log.canceled_count', { value: count(data.canceled) }),
        ],
        [
          t('request_log.avg_duration'),
          data.success > 0 ? formatMs(data.avg_ms, locale) : '–',
          data.success > 0 ? t('request_log.p95', { value: formatMs(data.p95_ms, locale) }) : '',
        ],
        [
          t('request_log.tokens'),
          formatCompact(data.tokens_in + data.tokens_out, locale),
          t('request_log.tokens_split', {
            input: formatCompact(data.tokens_in, locale),
            output: formatCompact(data.tokens_out, locale),
          }),
        ],
      ].map(([label, value, hint]) => (
        <div key={label} className={styles.tile}>
          <dt>{label}</dt>
          <dd className={styles.tileValue}>{value}</dd>
          {hint && <dd className={styles.muted}>{hint}</dd>}
        </div>
      ))}
    </dl>
  );

  const renderTargets = (data: RequestLogView) => (
    <section className={`card ${styles.section}`} aria-labelledby="request-log-targets">
      <h2 id="request-log-targets" className={styles.sectionTitle}>
        {t('request_log.targets_title')}
      </h2>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('request_log.col_target')}</th>
              <th className={styles.num}>{t('request_log.col_requests')}</th>
              <th className={styles.num}>{t('request_log.col_share')}</th>
              <th className={styles.num}>{t('request_log.success_rate')}</th>
              <th className={styles.num}>{t('request_log.failed')}</th>
              <th className={styles.num}>{t('request_log.avg_duration')}</th>
              <th className={styles.num}>{t('request_log.tokens')}</th>
            </tr>
          </thead>
          <tbody>
            {data.targets.map((row) => (
              <tr key={targetName(row.provider, row.model)}>
                <td>
                  <TargetLabel provider={row.provider} model={row.model} />
                </td>
                <td className={styles.num}>{count(row.total)}</td>
                <td className={styles.num}>{formatRate(row.total / data.total, locale)}</td>
                <td className={styles.num}>{formatRate(successRate(row), locale)}</td>
                <td className={styles.num}>{count(row.failed)}</td>
                <td className={styles.num}>
                  {row.success > 0 ? formatMs(row.avg_ms, locale) : '–'}
                </td>
                <td className={styles.num}>{formatCompact(row.tokens, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );

  const renderErrors = (data: RequestLogView) => (
    <section className={`card ${styles.section}`} aria-labelledby="request-log-errors">
      <h2 id="request-log-errors" className={styles.sectionTitle}>
        {t('request_log.errors_title')}
      </h2>
      {data.errors.length === 0 ? (
        <p className={styles.muted}>{t('request_log.no_errors')}</p>
      ) : (
        <ul className={styles.errors}>
          {data.errors.map((row) => (
            <li key={`${row.kind}/${row.code}`}>
              <div className={styles.errorHead}>
                <span className={`${styles.badge} ${styles.failed}`}>{row.code || '–'}</span>
                <strong>{t(errorKindKey(row.kind))}</strong>
                <span className={styles.muted}>
                  {t('request_log.error_count', {
                    value: count(row.count),
                    time: dateTime(row.last),
                  })}
                </span>
              </div>
              {row.error && <p className={styles.errorText}>{row.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const renderDetail = (row: RequestRecord) => (
    <div className={styles.detail}>
      {row.outcome !== 'success' && (
        <div>
          <strong>{t(errorKindKey(row.error_kind))}</strong>
          <p className={styles.errorText}>{row.error || t('request_log.no_message')}</p>
        </div>
      )}
      <dl className={styles.facts}>
        {[
          [t('request_log.col_asked'), row.asked || '–'],
          [t('request_log.col_key'), row.key || '–'],
          [t('request_log.tokens'), `${count(row.tokens_in)} / ${count(row.tokens_out)}`],
          [t('request_log.first_token'), row.ttft_ms ? formatMs(row.ttft_ms, locale) : '–'],
          [t('request_log.request_id'), row.trace || row.id],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {(row.attempts?.length ?? 0) > 1 && (
        <div>
          <strong>{t('request_log.attempts')}</strong>
          <ol className={styles.attempts}>
            {row.attempts?.map((attempt, index) => (
              <li key={index}>
                <TargetLabel provider={attempt.provider} model={attempt.model} />{' '}
                {attempt.failed
                  ? `${attempt.code || ''} ${attempt.error ?? ''}`
                  : t('request_log.outcome_success')}{' '}
                <span className={styles.muted}>{formatMs(attempt.ms, locale)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );

  const renderList = (data: RequestLogView) => (
    <section className={`card ${styles.section}`} aria-labelledby="request-log-list">
      <h2 id="request-log-list" className={styles.sectionTitle}>
        {t('request_log.list_title')}
      </h2>
      <div className={styles.filters}>
        <Select
          value={outcome}
          onChange={filter(setOutcome)}
          ariaLabel={t('request_log.col_outcome')}
          fullWidth={false}
          options={[
            { value: '', label: t('request_log.all_outcomes') },
            ...(['success', 'failed', 'canceled'] as const).map((value) => ({
              value,
              label: t(`request_log.outcome_${value}`),
            })),
          ]}
        />
        <Select
          value={target}
          onChange={filter(setTarget)}
          ariaLabel={t('request_log.col_target')}
          fullWidth={false}
          options={[
            { value: '', label: t('request_log.all_targets') },
            ...[
              ...new Set([
                ...data.targets.map((row) => targetName(row.provider, row.model)),
                ...(target ? [target] : []),
              ]),
            ].map((value) => ({ value, label: value })),
          ]}
        />
        <input
          className={`input ${styles.search}`}
          type="search"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          placeholder={t('request_log.search')}
          aria-label={t('request_log.search')}
        />
        <span className={styles.muted}>
          {t('request_log.matched', { value: count(data.matched) })}
        </span>
      </div>
      {data.items.length === 0 ? (
        <p className={styles.muted}>{t('request_log.no_match')}</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('request_log.col_time')}</th>
                <th>{t('request_log.col_outcome')}</th>
                <th>{t('request_log.col_target')}</th>
                <th>{t('request_log.col_asked')}</th>
                <th>{t('request_log.col_key')}</th>
                <th className={styles.num}>{t('request_log.col_duration')}</th>
                <th>{t('request_log.col_reason')}</th>
                <th aria-label={t('request_log.details')} />
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => {
                const expanded = open === row.id;
                const toggle = () => setOpen(expanded ? null : row.id);
                return (
                  <Fragment key={row.id}>
                    <tr className={styles.row} onClick={toggle}>
                      <td className={styles.nowrap}>{dateTime(row.time)}</td>
                      <td className={styles.nowrap}>
                        <span className={`${styles.badge} ${OUTCOME_CLASS[row.outcome]}`}>
                          {t(`request_log.outcome_${row.outcome}`)} · {row.code || '–'}
                        </span>
                      </td>
                      <td>
                        <TargetLabel provider={row.provider} model={row.model} />
                      </td>
                      <td className={styles.nowrap}>{row.asked}</td>
                      <td className={styles.nowrap}>{row.key || '–'}</td>
                      <td className={styles.num}>{formatMs(row.ms, locale)}</td>
                      <td className={styles.reason}>
                        {row.outcome === 'success' ? '' : t(errorKindKey(row.error_kind))}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={styles.expand}
                          aria-expanded={expanded}
                          aria-label={t('request_log.details')}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggle();
                          }}
                        >
                          {expanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                        </button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={8}>{renderDetail(row)}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data.matched > data.items.length && limit < MAX_ROWS && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setLimit((current) => Math.min(MAX_ROWS, current + PAGE))}
        >
          {t('request_log.load_more')}
        </Button>
      )}
    </section>
  );

  const renderBody = () => {
    if (!view) {
      return error !== null ? (
        <EmptyState
          title={t('request_log.load_failed', { message: error || t('common.unknown_error') })}
          action={
            <Button variant="secondary" onClick={() => void load()}>
              {t('request_log.retry')}
            </Button>
          }
        />
      ) : (
        <div className={styles.page} aria-busy="true" aria-label={t('request_log.loading')}>
          {[0, 1].map((index) => (
            <Skeleton key={index} height={140} />
          ))}
        </div>
      );
    }
    return (
      <>
        {error !== null && (
          <div className={styles.alert} role="alert">
            {t('request_log.load_failed', { message: error })}
          </div>
        )}
        {view.total === 0 ? (
          <EmptyState
            title={t('request_log.empty_title')}
            description={t('request_log.empty_text')}
          />
        ) : (
          <>
            {renderSummary(view)}
            <OutcomeChart series={view.series} hours={hours} locale={locale} />
            {renderTargets(view)}
            {renderErrors(view)}
            {renderList(view)}
          </>
        )}
      </>
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t('request_log.title')}</h1>
        <p className={styles.subtitle}>
          {t('request_log.subtitle', { days: view?.retention_days ?? 30 })}
        </p>
      </header>
      <div className={styles.filters}>
        <Select
          value={String(hours)}
          onChange={filter((value) => setHours(Number(value)))}
          ariaLabel={t('request_log.range')}
          fullWidth={false}
          options={RANGES.map((value) => ({
            value: String(value),
            label: t(`request_log.range_${value}`),
          }))}
        />
        <Select
          value={key}
          onChange={filter(setKey)}
          ariaLabel={t('request_log.col_key')}
          fullWidth={false}
          options={[
            { value: '', label: t('request_log.all_keys') },
            ...[...new Set([...(view?.keys ?? []), ...(key ? [key] : [])])].map((value) => ({
              value,
              label: value,
            })),
          ]}
        />
      </div>
      {renderBody()}
    </div>
  );
}

function TargetLabel({ provider, model }: { provider?: string; model?: string }) {
  return (
    <span className={styles.target}>
      <span className={styles.provider}>{provider || '–'}</span>
      <span>{model || '–'}</span>
    </span>
  );
}

const SERIES: readonly Outcome[] = ['success', 'canceled', 'failed'];

/** Requests over time, stacked by outcome. The tables below carry the same numbers as text. */
function OutcomeChart({
  series,
  hours,
  locale,
}: {
  series: SeriesBucket[];
  hours: number;
  locale: string;
}) {
  const { t } = useTranslation();
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(...series.map((b) => b.success + b.failed + b.canceled), 0));
  const label = (bucket: SeriesBucket) =>
    new Intl.DateTimeFormat(
      locale,
      hours <= 24
        ? { hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
    ).format(new Date(bucket.time));
  const hovered = active === null ? undefined : series[active];

  return (
    <section className={`card ${styles.section}`} aria-labelledby="request-log-chart">
      <div className={styles.chartHead}>
        <h2 id="request-log-chart" className={styles.sectionTitle}>
          {t('request_log.chart_title')}
        </h2>
        <ul className={styles.legend}>
          {SERIES.map((name) => (
            <li key={name}>
              <span className={`${styles.swatch} ${styles[`fill_${name}`]}`} aria-hidden="true" />
              {t(`request_log.outcome_${name}`)}
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.chart} onMouseLeave={() => setActive(null)}>
        <div className={styles.axis} aria-hidden="true">
          {[max, max / 2, 0].map((tick) => (
            <span key={tick}>{formatCompact(tick, locale)}</span>
          ))}
        </div>
        <div className={styles.plot}>
          {series.map((bucket, index) => (
            <button
              type="button"
              key={bucket.time}
              className={styles.slot}
              aria-label={`${label(bucket)}: ${SERIES.map(
                (name) => `${t(`request_log.outcome_${name}`)} ${bucket[name]}`
              ).join(', ')}`}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
            >
              <span className={styles.column}>
                {[...SERIES]
                  .reverse()
                  .map((name) =>
                    bucket[name] > 0 ? (
                      <span
                        key={name}
                        className={styles[`fill_${name}`]}
                        style={{ height: `${(bucket[name] / max) * 100}%` }}
                      />
                    ) : null
                  )}
              </span>
            </button>
          ))}
          {hovered && active !== null && (
            <div
              className={styles.tooltip}
              aria-hidden="true"
              style={
                active < series.length / 2
                  ? { left: `${((active + 1) / series.length) * 100}%` }
                  : { right: `${(1 - active / series.length) * 100}%` }
              }
            >
              <strong>{label(hovered)}</strong>
              {SERIES.map((name) => (
                <span key={name}>
                  <span className={`${styles.swatch} ${styles[`fill_${name}`]}`} />
                  {t(`request_log.outcome_${name}`)}: {hovered[name]}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className={styles.timeAxis} aria-hidden="true">
        {[0, 6, 12, 18].map(
          (index) => series[index] && <span key={index}>{label(series[index])}</span>
        )}
      </div>
    </section>
  );
}
