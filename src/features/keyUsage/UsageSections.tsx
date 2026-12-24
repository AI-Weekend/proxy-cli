/** The live, read-only part of the page: tokens per key, account quotas and limit states. */

import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconChevronUp } from '@/components/ui/icons';
import { formatCompact } from '@/features/requestLog/logic';
import {
  serverDay,
  type LimitEntry,
  type LimitState,
  type UsageCounter,
  type UsageView,
} from './logic';
import styles from './KeyUsagePage.module.scss';

const COUNTERS = ['requests', 'fresh', 'cached', 'out', 'counted'] as const;

const useFormat = () => {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return {
    locale,
    compact: (value: number) => formatCompact(value, locale),
    percent: (value: number) =>
      new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
        value / 100
      ),
    dateTime: (value: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value)
      ),
  };
};

function Bar({ percent, exceeded = false }: { percent: number; exceeded?: boolean }) {
  return (
    <span className={styles.bar} aria-hidden="true">
      <span
        className={exceeded ? styles.barFull : undefined}
        style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
      />
    </span>
  );
}

function CounterCells({ counter }: { counter: UsageCounter }) {
  const { compact } = useFormat();
  return COUNTERS.map((name) => (
    <td key={name} className={`${styles.num} ${name === 'counted' ? styles.strong : ''}`}>
      {compact(counter[name])}
    </td>
  ));
}

function CounterHeads() {
  const { t } = useTranslation();
  return COUNTERS.map((name) => (
    <th key={name} scope="col" className={styles.num}>
      {t(`key_usage.col_${name}`)}
    </th>
  ));
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: { id: string; label: string; counter: UsageCounter }[];
}) {
  const { t } = useTranslation();
  const { compact } = useFormat();
  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <CounterHeads />
            <th scope="col" className={styles.num}>
              {t('request_log.failed')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className={styles.nowrap}>{row.label}</td>
              <CounterCells counter={row.counter} />
              <td className={styles.num}>{compact(row.counter.failed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function KeyUsageSection({ view }: { view: UsageView }) {
  const { t } = useTranslation();
  const { locale, dateTime } = useFormat();
  const [open, setOpen] = useState<string | null>(null);
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

  return (
    <section className={`card ${styles.section}`} aria-labelledby="key-usage-keys">
      <h2 id="key-usage-keys" className={styles.sectionTitle}>
        {t('key_usage.keys_title')}
      </h2>
      <p className={styles.muted}>{t('key_usage.counted_hint')}</p>
      {view.keys.length === 0 ? (
        <p className={styles.emptyBox}>{t('key_usage.no_usage')}</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col" rowSpan={2}>
                  {t('request_log.col_key')}
                </th>
                <th scope="col" rowSpan={2}>
                  {t('key_usage.last_request')}
                </th>
                <th scope="colgroup" colSpan={COUNTERS.length} className={styles.group}>
                  {t('key_usage.today')}
                </th>
                <th scope="colgroup" colSpan={COUNTERS.length} className={styles.group}>
                  {t('key_usage.this_week')}
                </th>
                <th rowSpan={2} aria-label={t('request_log.details')} />
              </tr>
              <tr>
                <CounterHeads />
                <CounterHeads />
              </tr>
            </thead>
            <tbody>
              {view.keys.map((row) => {
                const expanded = open === row.id;
                const toggle = () => setOpen(expanded ? null : row.id);
                return (
                  <Fragment key={row.id}>
                    <tr className={styles.row} onClick={toggle}>
                      <td className={styles.nowrap}>{row.label || '–'}</td>
                      <td className={styles.nowrap}>{row.last ? dateTime(row.last) : '–'}</td>
                      <CounterCells counter={row.today} />
                      <CounterCells counter={row.week} />
                      <td>
                        <button
                          type="button"
                          className={styles.expand}
                          aria-expanded={expanded}
                          aria-label={`${t('request_log.details')}: ${row.label}`}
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
                        <td colSpan={3 + 2 * COUNTERS.length}>
                          <div className={styles.detail}>
                            <Breakdown
                              title={t('key_usage.last_days')}
                              rows={row.days
                                .map((counter, index) => ({
                                  id: String(index),
                                  label: day.format(
                                    serverDay(view.day_start, row.days.length - 1 - index)
                                  ),
                                  counter,
                                }))
                                .reverse()}
                            />
                            {row.providers.length > 0 && (
                              <Breakdown
                                title={t('key_usage.by_provider')}
                                rows={row.providers.map((counter) => ({
                                  id: counter.provider,
                                  label: counter.provider || '–',
                                  counter,
                                }))}
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AccountsSection({ view }: { view: UsageView }) {
  const { t } = useTranslation();
  const { percent, dateTime } = useFormat();
  return (
    <section className={`card ${styles.section}`} aria-labelledby="key-usage-accounts">
      <h2 id="key-usage-accounts" className={styles.sectionTitle}>
        {t('key_usage.accounts_title')}
      </h2>
      <p className={styles.muted}>{t('key_usage.accounts_hint')}</p>
      {view.accounts.length === 0 ? (
        <p className={styles.emptyBox}>{t('key_usage.no_accounts')}</p>
      ) : (
        <ul className={styles.states}>
          {view.accounts.map((account) => (
            <li key={`${account.provider}/${account.account}`} className={styles.rule}>
              <div className={styles.stateHead}>
                <span className={styles.provider}>{account.provider}</span>
                <strong className={styles.breakable}>{account.account}</strong>
                <span className={styles.muted}>
                  {t('key_usage.renews', { time: dateTime(account.resets_at) })}
                </span>
              </div>
              <div className={styles.meter}>
                <span>{t('key_usage.quota_used')}</span>
                <Bar percent={account.used_percent} exceeded={account.used_percent >= 100} />
                <span className={styles.meterValue}>{percent(account.used_percent)}</span>
              </div>
              <div className={styles.members}>
                {account.shares.map((share) => (
                  <div key={share.id} className={styles.meter}>
                    <span>{share.label || share.id}</span>
                    <Bar percent={share.percent} />
                    <span className={styles.meterValue}>{percent(share.percent)}</span>
                  </div>
                ))}
                <div className={styles.meter} title={t('key_usage.outside_hint')}>
                  <span>{t('key_usage.outside')}</span>
                  <Bar percent={account.outside_percent} />
                  <span className={styles.meterValue}>{percent(account.outside_percent)}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LimitStatesSection({ view }: { view: UsageView }) {
  const { t } = useTranslation();
  const { compact, percent, dateTime } = useFormat();

  const renderEntry = (limit: LimitState, entry: LimitEntry, label: string) => {
    const amount = limit.kind === 'quota' ? percent : compact;
    return (
      <div key={entry.id} className={styles.meter}>
        <span>
          {label}{' '}
          {entry.exceeded && (
            <span className={`${styles.badge} ${styles.exceeded}`}>{t('key_usage.exceeded')}</span>
          )}
        </span>
        <Bar percent={entry.percent} exceeded={entry.exceeded} />
        <span className={styles.meterValue}>
          {t('key_usage.used_of', { used: amount(entry.used), limit: amount(limit.limit) })} (
          {percent(entry.percent)})
        </span>
      </div>
    );
  };

  return (
    <section className={`card ${styles.section}`} aria-labelledby="key-usage-limits">
      <h2 id="key-usage-limits" className={styles.sectionTitle}>
        {t('key_usage.states_title')}
      </h2>
      {view.limits.length === 0 ? (
        <p className={styles.emptyBox}>{t('key_usage.no_limits')}</p>
      ) : (
        <ul className={styles.states}>
          {view.limits.map((limit) => (
            <li key={limit.name} className={styles.rule}>
              <div className={styles.stateHead}>
                <strong className={styles.breakable}>{limit.name}</strong>
                {limit.providers.map((provider) => (
                  <span key={provider} className={styles.provider}>
                    {provider}
                  </span>
                ))}
                {limit.models?.map((model) => (
                  <span key={`model:${model}`} className={styles.provider}>
                    {model}
                  </span>
                ))}
                <span className={styles.muted}>
                  {[
                    t(limit.scope === 'shared' ? 'key_usage.scope_shared' : 'key_usage.scope_each'),
                    t(`key_usage.${limit.kind === 'quota' ? 'kind_quota' : 'kind_tokens'}`),
                    limit.kind === 'tokens' &&
                      t(`key_usage.window_${limit.window === 'daily' ? 'daily' : 'weekly'}`),
                    limit.resets_at && t('key_usage.renews', { time: dateTime(limit.resets_at) }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {!limit.measured && (
                  <span className={`${styles.badge} ${styles.neutral}`}>
                    {t('key_usage.not_measured')}
                  </span>
                )}
              </div>
              {limit.measured && (
                <>
                  {limit.entries.length === 0 && (
                    <p className={styles.muted}>{t('key_usage.no_matching_keys')}</p>
                  )}
                  {limit.entries.map((entry) =>
                    renderEntry(
                      limit,
                      entry,
                      limit.scope === 'shared' ? t('key_usage.total') : entry.label || entry.id
                    )
                  )}
                  {(limit.members?.length ?? 0) > 0 && (
                    <div className={styles.members}>
                      {limit.members?.map((entry) =>
                        renderEntry(limit, entry, entry.label || entry.id)
                      )}
                    </div>
                  )}
                </>
              )}
              {!limit.measured && (limit.members?.length ?? 0) > 0 && (
                <p className={styles.muted}>
                  {limit.members?.map((entry) => entry.label || entry.id).join(', ')}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
