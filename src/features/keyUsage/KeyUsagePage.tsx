/**
 * Usage & limits page of the key-router plugin: tokens per client key, the accounts' weekly
 * quota, the limits (state and editor), and the prompts of the keys that are logged.
 *
 * Edits are local drafts until saved, one for the limits and one for the prompt log. The live
 * data refresh on their own and never touch the drafts.
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { IconAlertTriangle } from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { apiKeysApi } from '@/services/api/apiKeys';
import { keyRoutingApi, type KeyRouterStatus } from '@/services/api/keyRouting';
import { keyUsageApi } from '@/services/api/keyUsage';
import { useAuthStore, useNotificationStore } from '@/stores';
import { getErrorMessage } from '@/utils/helpers';
import {
  limitsEqual,
  promptLogEqual,
  validateLimits,
  validatePromptLog,
  type KeyLimit,
  type PromptLogConfig,
  type UsageView,
} from './logic';
import { PromptViewer } from './PromptViewer';
import { LimitsEditor, PromptLogEditor } from './SettingsSections';
import { AccountsSection, KeyUsageSection, LimitStatesSection } from './UsageSections';
import styles from './KeyUsagePage.module.scss';

const REFRESH_MS = 30_000;
/** The backend reloads its config a moment after a save; then the limit states are new. */
const APPLIED_MS = 3_000;
const TABS = ['usage', 'prompts'] as const;
type Tab = (typeof TABS)[number];

interface Config {
  limits: KeyLimit[];
  promptLog: PromptLogConfig;
  keys: string[];
  providers: string[];
  status: KeyRouterStatus;
}

export function KeyUsagePage() {
  const { t } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const apiBase = useAuthStore((state) => state.apiBase);
  const showNotification = useNotificationStore((state) => state.showNotification);
  const showConfirmation = useNotificationStore((state) => state.showConfirmation);

  const [tab, setTab] = useState<Tab>('usage');
  const [view, setView] = useState<UsageView | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [limits, setLimits] = useState<KeyLimit[]>([]);
  const [promptLog, setPromptLog] = useState<PromptLogConfig>({ keys: [], days: 0 });
  const [saving, setSaving] = useState(false);
  const viewRequest = useRef(0);
  const configRequest = useRef(0);
  const appliedTimer = useRef(0);

  const loadView = useCallback(async () => {
    const request = ++viewRequest.current;
    if (connectionStatus !== 'connected') {
      setViewError(t('notification.connection_required'));
      return;
    }
    try {
      const next = await keyUsageApi.getUsage(apiBase);
      if (request !== viewRequest.current) return;
      setView(next);
      setViewError(null);
    } catch (err: unknown) {
      if (request === viewRequest.current) {
        setViewError(getErrorMessage(err) || t('common.unknown_error'));
      }
    }
  }, [apiBase, connectionStatus, t]);

  const loadConfig = useCallback(async () => {
    const request = ++configRequest.current;
    if (connectionStatus !== 'connected') {
      setConfigError(t('notification.connection_required'));
      return;
    }
    try {
      const [nextLimits, nextPromptLog, keys, providers, status] = await Promise.all([
        keyUsageApi.getLimits(),
        keyUsageApi.getPromptLog(),
        apiKeysApi.list(),
        keyRoutingApi.getKnownProviders(),
        keyRoutingApi.getStatus(),
      ]);
      if (request !== configRequest.current) return;
      setConfig({ limits: nextLimits, promptLog: nextPromptLog, keys, providers, status });
      setLimits(nextLimits);
      setPromptLog(nextPromptLog);
      setConfigError(null);
    } catch (err: unknown) {
      if (request === configRequest.current) {
        setConfigError(getErrorMessage(err) || t('common.unknown_error'));
      }
    }
  }, [connectionStatus, t]);

  useEffect(() => {
    void loadView();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadView();
    }, REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(appliedTimer.current);
      viewRequest.current += 1;
    };
  }, [loadView]);

  useEffect(() => {
    void loadConfig();
    return () => {
      // Late responses from this mount must not land on a later one.
      configRequest.current += 1;
    };
  }, [loadConfig]);

  const limitsDirty = config !== null && !limitsEqual(limits, config.limits);
  const promptLogDirty = config !== null && !promptLogEqual(promptLog, config.promptLog);
  const dirty = limitsDirty || promptLogDirty;

  const refresh = useCallback(async () => {
    if (!dirty) {
      await Promise.all([loadView(), loadConfig()]);
      return;
    }
    void loadView();
    showConfirmation({
      title: t('key_usage.unsaved_title'),
      message: t('key_usage.refresh_discards'),
      confirmText: t('key_routing.discard'),
      cancelText: t('common.cancel'),
      variant: 'danger',
      onConfirm: () => void loadConfig(),
    });
  }, [dirty, loadConfig, loadView, showConfirmation, t]);
  // The prompts tab has its own refresh.
  useHeaderRefresh(refresh, tab === 'usage');

  useUnsavedChangesGuard({
    shouldBlock: dirty && !saving,
    dialog: {
      title: t('key_usage.unsaved_title'),
      message: t('key_usage.leave_discards'),
      confirmText: t('key_routing.discard'),
      cancelText: t('common.cancel'),
      variant: 'danger',
    },
  });

  /** Writes one value; the other editor's draft stays as it is. */
  const save = async (write: () => Promise<unknown>, saved: Partial<Config>, message: string) => {
    setSaving(true);
    // A config read that started before this write would bring the old value back.
    configRequest.current += 1;
    try {
      await write();
      setConfig((current) => current && { ...current, ...saved });
      showNotification(message, 'success');
      window.clearTimeout(appliedTimer.current);
      appliedTimer.current = window.setTimeout(() => void loadView(), APPLIED_MS);
    } catch (err: unknown) {
      showNotification(t('key_usage.save_failed', { message: getErrorMessage(err) }), 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveLimits = () => {
    if (validateLimits(limits).length > 0) return;
    void save(() => keyUsageApi.saveLimits(limits), { limits }, t('key_usage.limits_saved'));
  };
  const savePromptLog = () => {
    if (validatePromptLog(promptLog).length > 0) return;
    void save(
      () => keyUsageApi.savePromptLog(promptLog),
      { promptLog },
      t('key_usage.prompt_log_saved')
    );
  };

  const openPromptSettings = () => {
    setTab('usage');
    window.requestAnimationFrame(() =>
      document.getElementById('key-usage-prompt-settings')?.scrollIntoView({ block: 'start' })
    );
  };

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tab === 'usage' ? 'prompts' : 'usage';
    setTab(next);
    document.getElementById(`key-usage-tab-${next}`)?.focus();
  };

  const renderLive = () => (
    <>
      {viewError !== null && (
        <div className={styles.alert} role="alert">
          <IconAlertTriangle size={16} aria-hidden="true" />
          <span>{t('key_usage.load_failed', { message: viewError })}</span>
          <Button variant="secondary" size="sm" onClick={() => void loadView()}>
            {t('key_routing.retry')}
          </Button>
        </div>
      )}
      {view ? (
        <>
          <KeyUsageSection view={view} />
          <AccountsSection view={view} />
          <LimitStatesSection view={view} />
        </>
      ) : (
        viewError === null && (
          <div aria-busy="true" aria-label={t('key_usage.loading')}>
            <Skeleton height={180} />
          </div>
        )
      )}
    </>
  );

  const renderSettings = () => {
    if (!config) {
      return configError === null ? (
        <Skeleton height={140} />
      ) : (
        <EmptyState
          title={t('key_usage.config_failed', { message: configError })}
          action={
            <Button variant="secondary" onClick={() => void loadConfig()}>
              {t('key_routing.retry')}
            </Button>
          }
        />
      );
    }
    return (
      <>
        {configError !== null && (
          <div className={styles.alert} role="alert">
            {t('key_usage.config_failed', { message: configError })}
          </div>
        )}
        <LimitsEditor
          draft={limits}
          proxyKeys={config.keys}
          knownProviders={config.providers}
          dirty={limitsDirty}
          saving={saving}
          onChange={setLimits}
          onDiscard={() => setLimits(config.limits)}
          onSave={saveLimits}
        />
        <PromptLogEditor
          draft={promptLog}
          proxyKeys={config.keys}
          dirty={promptLogDirty}
          saving={saving}
          onChange={setPromptLog}
          onDiscard={() => setPromptLog(config.promptLog)}
          onSave={savePromptLog}
        />
      </>
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t('key_usage.title')}</h1>
        <p className={styles.subtitle}>{t('key_usage.subtitle')}</p>
      </header>
      <div
        className={styles.tabs}
        role="tablist"
        aria-label={t('key_usage.title')}
        onKeyDown={onTabKey}
      >
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`key-usage-tab-${id}`}
            aria-selected={tab === id}
            aria-controls="key-usage-panel"
            tabIndex={tab === id ? 0 : -1}
            className={`${styles.chip} ${tab === id ? styles.chipOn : ''}`}
            onClick={() => setTab(id)}
          >
            {t(`key_usage.tab_${id}`)}
          </button>
        ))}
      </div>
      {config && (config.status === 'disabled' || config.status === 'missing') && (
        <div className={styles.alert} role="alert">
          <IconAlertTriangle size={16} aria-hidden="true" />
          <span>{t(`key_routing.status_${config.status}`)}</span>
        </div>
      )}
      <div
        id="key-usage-panel"
        role="tabpanel"
        aria-labelledby={`key-usage-tab-${tab}`}
        className={styles.page}
      >
        {tab === 'usage' ? (
          <>
            {renderLive()}
            {renderSettings()}
          </>
        ) : (
          <PromptViewer
            keyLabels={view?.keys.map((row) => row.label) ?? []}
            onOpenSettings={openPromptSettings}
          />
        )}
      </div>
    </div>
  );
}
