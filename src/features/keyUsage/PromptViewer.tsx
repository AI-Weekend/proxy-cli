/** The prompts tab: what the keys chosen under "Prompt log" asked, newest first. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { IconChevronDown, IconChevronUp } from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { keyUsageApi } from '@/services/api/keyUsage';
import { useAuthStore } from '@/stores';
import { getErrorMessage } from '@/utils/helpers';
import { appendPrompts, type PromptRecord } from './logic';
import styles from './KeyUsagePage.module.scss';

const RANGES = [
  [24, 'request_log.range_24'],
  [168, 'request_log.range_168'],
  [720, 'request_log.range_720'],
  [2160, 'key_usage.range_2160'],
] as const;
const PAGE = 50;

interface Shown {
  enabled: boolean;
  items: PromptRecord[];
  /** Offset of the next page: prompts the server sent, also ones already shown. */
  next: number;
  hasMore: boolean;
}

export function PromptViewer({
  keyLabels,
  onOpenSettings,
}: {
  /** Labels of the proxy's keys. The answer names only keys of the days it had to read. */
  keyLabels: string[];
  onOpenSettings: () => void;
}) {
  const { t, i18n } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const apiBase = useAuthStore((state) => state.apiBase);

  const [hours, setHours] = useState(168);
  const [key, setKey] = useState('');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [seenKeys, setSeenKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const requestRef = useRef(0);

  const fetchPage = useCallback(
    async (previous: Shown | null) => {
      const request = ++requestRef.current;
      if (connectionStatus !== 'connected') {
        setError(t('notification.connection_required'));
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const offset = previous?.next ?? 0;
        const page = await keyUsageApi.getPrompts(apiBase, {
          hours,
          key,
          q: search,
          limit: PAGE,
          offset,
        });
        if (request !== requestRef.current) return;
        setShown({
          enabled: page.enabled,
          items: appendPrompts(previous?.items ?? [], page.items),
          next: offset + page.items.length,
          hasMore: page.has_more,
        });
        setSeenKeys((current) => Array.from(new Set([...current, ...page.keys])));
        setError(null);
      } catch (err: unknown) {
        if (request === requestRef.current) {
          setError(getErrorMessage(err) || t('common.unknown_error'));
        }
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [apiBase, connectionStatus, hours, key, search, t]
  );
  const load = useCallback(() => fetchPage(null), [fetchPage]);

  useEffect(() => {
    void load();
    return () => {
      // Late responses for other filters must not replace the current ones.
      requestRef.current += 1;
    };
  }, [load]);
  useHeaderRefresh(load);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchText.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const dateTime = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'medium' }).format(
      new Date(value)
    );
  const settingsButton = (
    <Button variant="secondary" onClick={onOpenSettings}>
      {t('key_usage.open_settings')}
    </Button>
  );

  const renderItem = (item: PromptRecord) => {
    const id = `${item.key_id}/${item.id}`;
    const expanded = open === id;
    return (
      <li key={id} className={styles.prompt}>
        <button
          type="button"
          className={styles.promptHead}
          aria-expanded={expanded}
          onClick={() => setOpen(expanded ? null : id)}
        >
          <span className={styles.promptMeta}>
            <span>{dateTime(item.time)}</span>
            <strong>{item.key || '–'}</strong>
            <span>{item.asked}</span>
            {item.session && <span>{t('key_usage.session', { session: item.session })}</span>}
            {expanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
          </span>
          {!expanded && <span className={styles.promptPreview}>{item.text.slice(0, 300)}</span>}
        </button>
        {expanded && (
          <>
            <pre className={styles.promptText}>{item.text}</pre>
            {item.truncated && <p className={styles.muted}>{t('key_usage.truncated')}</p>}
          </>
        )}
      </li>
    );
  };

  const renderBody = () => {
    if (!shown) {
      return error === null ? <Skeleton height={180} /> : null;
    }
    if (shown.items.length === 0) {
      if (!shown.enabled) {
        return (
          <EmptyState
            title={t('key_usage.prompts_off_title')}
            description={t('key_usage.prompts_off_text')}
            action={settingsButton}
          />
        );
      }
      return (
        <EmptyState
          title={t('key_usage.prompts_empty_title')}
          description={t('key_usage.prompts_empty_text')}
        />
      );
    }
    return (
      <>
        {!shown.enabled && (
          <div className={styles.alert} role="status">
            <span>{t('key_usage.prompts_off_old')}</span>
          </div>
        )}
        <ul className={styles.prompts} aria-busy={loading}>
          {shown.items.map(renderItem)}
        </ul>
        {shown.hasMore && (
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            disabled={loading}
            onClick={() => void fetchPage(shown)}
          >
            {t('request_log.load_more')}
          </Button>
        )}
      </>
    );
  };

  return (
    <section className={`card ${styles.section}`} aria-label={t('key_usage.tab_prompts')}>
      <div className={styles.filters}>
        <Select
          value={String(hours)}
          onChange={(value) => setHours(Number(value))}
          ariaLabel={t('request_log.range')}
          fullWidth={false}
          options={RANGES.map(([value, label]) => ({ value: String(value), label: t(label) }))}
        />
        <Select
          value={key}
          onChange={setKey}
          ariaLabel={t('request_log.col_key')}
          fullWidth={false}
          options={[
            { value: '', label: t('request_log.all_keys') },
            ...Array.from(new Set([...seenKeys, ...keyLabels, ...(key ? [key] : [])]))
              .filter(Boolean)
              .sort()
              .map((value) => ({ value, label: value })),
          ]}
        />
        <input
          className={`input ${styles.search}`}
          type="search"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          placeholder={t('key_usage.search_prompts')}
          aria-label={t('key_usage.search_prompts')}
        />
      </div>
      {error !== null && (
        <div className={styles.alert} role="alert">
          <span>{t('key_usage.prompts_failed', { message: error })}</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t('key_routing.retry')}
          </Button>
        </div>
      )}
      {renderBody()}
    </section>
  );
}
