/**
 * Key routing page: the rules of the key-router plugin, i.e. which upstream providers each
 * client API key may use and, optionally, the only model names it sees (aliases) and what they
 * run on. First matching prefix wins; a key matching no rule is denied.
 *
 * Edits are a local draft until saved. Saving writes only the rules list; the backend reloads
 * its config and the plugin applies the new rules without a restart.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronUp,
  IconPlus,
  IconTrash2,
  IconX,
} from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { apiKeysApi } from '@/services/api/apiKeys';
import { keyRoutingApi, type KeyRouterStatus } from '@/services/api/keyRouting';
import { useAuthStore, useNotificationStore } from '@/stores';
import { getErrorMessage } from '@/utils/helpers';
import {
  KEY_ACCESS,
  assignKeys,
  cloneRoutes,
  maskKey,
  normalizeProvider,
  routesEqual,
  routeWarnings,
  targetKey,
  targetShare,
  validateRoutes,
  type KeyModel,
  type KeyRoute,
  type KeyRouteIssue,
  type KeyRouteWarning,
  type KeyTarget,
} from './logic';
import { ModelPicker } from './ModelPicker';
import styles from './KeyRoutingPage.module.scss';

interface Loaded {
  routes: KeyRoute[];
  keys: string[];
  providers: string[];
  status: KeyRouterStatus;
}

export function KeyRoutingPage() {
  const { t, i18n } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const showNotification = useNotificationStore((state) => state.showNotification);
  const showConfirmation = useNotificationStore((state) => state.showConfirmation);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<KeyRoute[]>([]);
  const [newProvider, setNewProvider] = useState<Record<number, string>>({});
  /** Rule and alias whose models are being picked. */
  const [picking, setPicking] = useState<{ rule: number; model: number } | null>(null);
  /** Rule whose allowed models are being picked. */
  const [pickingAllowed, setPickingAllowed] = useState<number | null>(null);
  /** Allowed model being typed by hand, per rule. */
  const [newAllowed, setNewAllowed] = useState<Record<number, { provider: string; model: string }>>(
    {}
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (connectionStatus !== 'connected') {
      setLoading(false);
      setError(t('notification.connection_required'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [routes, keys, providers, status] = await Promise.all([
        keyRoutingApi.getRoutes(),
        apiKeysApi.list(),
        keyRoutingApi.getKnownProviders(),
        keyRoutingApi.getStatus(),
      ]);
      if (request !== requestRef.current) return;
      setLoaded({ routes, keys, providers, status });
      setDraft(cloneRoutes(routes));
      setNewProvider({});
      setNewAllowed({});
      setPicking(null);
      setPickingAllowed(null);
    } catch (err: unknown) {
      if (request !== requestRef.current) return;
      setError(getErrorMessage(err));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [connectionStatus, t]);

  useEffect(() => {
    void load();
    return () => {
      // Late responses from this mount must not land on a later one.
      requestRef.current += 1;
    };
  }, [load]);

  const dirty = loaded !== null && !routesEqual(draft, loaded.routes);
  const issues = useMemo(() => validateRoutes(draft), [draft]);
  const warnings = useMemo(
    () => routeWarnings(draft, loaded?.providers ?? []),
    [draft, loaded?.providers]
  );
  const assignments = useMemo(() => assignKeys(draft, loaded?.keys ?? []), [draft, loaded?.keys]);
  const deniedCount = assignments.filter((entry) => entry.index < 0).length;

  const refresh = useCallback(async () => {
    if (!dirty) return load();
    showConfirmation({
      title: t('key_routing.unsaved_title'),
      message: t('key_routing.refresh_discards'),
      confirmText: t('key_routing.discard'),
      cancelText: t('common.cancel'),
      variant: 'danger',
      onConfirm: () => void load(),
    });
  }, [dirty, load, showConfirmation, t]);
  useHeaderRefresh(refresh);

  useUnsavedChangesGuard({
    shouldBlock: dirty && !saving,
    dialog: {
      title: t('key_routing.unsaved_title'),
      message: t('key_routing.leave_discards'),
      confirmText: t('key_routing.discard'),
      cancelText: t('common.cancel'),
      variant: 'danger',
    },
  });

  const updateRule = (index: number, change: (route: KeyRoute) => KeyRoute) =>
    setDraft((current) => current.map((route, i) => (i === index ? change(route) : route)));

  const moveRule = (index: number, delta: -1 | 1) =>
    setDraft((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const removeRule = (index: number) =>
    setDraft((current) => current.filter((_, i) => i !== index));

  const addRule = () =>
    setDraft((current) => [...current, { prefix: '', providers: [], models: [] }]);

  const updateModel = (index: number, model: number, change: (m: KeyModel) => KeyModel) =>
    updateRule(index, (route) => ({
      ...route,
      models: route.models.map((m, i) => (i === model ? change(m) : m)),
    }));

  const addModel = (index: number) =>
    updateRule(index, (route) => ({
      ...route,
      models: [...route.models, { alias: '', rewriteResponseModel: false, targets: [] }],
    }));

  const removeModel = (index: number, model: number) =>
    updateRule(index, (route) => ({
      ...route,
      models: route.models.filter((_, i) => i !== model),
    }));

  const updateTarget = (index: number, model: number, at: number, change: Partial<KeyTarget>) =>
    updateModel(index, model, (m) => ({
      ...m,
      targets: m.targets.map((t, i) => (i === at ? { ...t, ...change } : t)),
    }));

  const addTarget = (index: number, model: number, provider: string) =>
    updateModel(index, model, (m) => ({
      ...m,
      targets: [...m.targets, { provider, model: '', weight: 1 }],
    }));

  const removeTarget = (index: number, model: number, at: number) =>
    updateModel(index, model, (m) => ({ ...m, targets: m.targets.filter((_, i) => i !== at) }));

  const toggleProvider = (index: number, provider: string) =>
    updateRule(index, (route) => {
      const has = route.providers.some((p) => normalizeProvider(p) === provider);
      return {
        ...route,
        providers: has
          ? route.providers.filter((p) => normalizeProvider(p) !== provider)
          : [...route.providers, provider],
      };
    });

  const addCustomProvider = (index: number) => {
    const provider = normalizeProvider(newProvider[index] ?? '');
    if (!provider) return;
    updateRule(index, (route) =>
      route.providers.some((p) => normalizeProvider(p) === provider)
        ? route
        : { ...route, providers: [...route.providers, provider] }
    );
    setNewProvider((current) => ({ ...current, [index]: '' }));
  };

  const addAllowed = (index: number, provider: string) => {
    const entry = { provider, model: (newAllowed[index]?.model ?? '').trim() };
    if (!entry.provider || !entry.model) return;
    updateRule(index, (route) =>
      (route.allowed ?? []).some((m) => targetKey(m) === targetKey(entry))
        ? route
        : { ...route, allowed: [...(route.allowed ?? []), entry] }
    );
    setNewAllowed((current) => ({ ...current, [index]: { provider, model: '' } }));
  };

  const doSave = async () => {
    setSaving(true);
    try {
      await keyRoutingApi.saveRoutes(draft);
      showNotification(t('key_routing.saved'), 'success');
      await load();
    } catch (err: unknown) {
      showNotification(t('key_routing.save_failed', { message: getErrorMessage(err) }), 'error');
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    if (issues.length > 0) return;
    if (deniedCount > 0) {
      showConfirmation({
        title: t('key_routing.confirm_denied_title'),
        message: t('key_routing.confirm_denied', { count: deniedCount }),
        confirmText: t('key_routing.save'),
        cancelText: t('common.cancel'),
        variant: 'danger',
        onConfirm: () => void doSave(),
      });
      return;
    }
    void doSave();
  };

  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const pickedRule = picking ? draft[picking.rule] : undefined;
  const allowedRule = pickingAllowed === null ? undefined : draft[pickingAllowed];
  const pickedModel = picking ? pickedRule?.models[picking.model] : undefined;

  const issueText = (issue: KeyRouteIssue) =>
    issue.index === undefined
      ? t(`key_routing.issue_${issue.code}`)
      : t(`key_routing.issue_${issue.code}`, {
          rule: issue.index + 1,
          alias: (issue.model ?? 0) + 1,
          provider: issue.provider ?? '',
        });

  const warningText = (warning: KeyRouteWarning) =>
    t(`key_routing.warning_${warning.code}`, {
      rule: warning.index + 1,
      by: (warning.by ?? 0) + 1,
      provider: warning.provider ?? '',
    });

  const renderStatus = (status: KeyRouterStatus) => {
    if (status === 'active') {
      return (
        <span className={`${styles.status} ${styles.statusOk}`}>
          {t('key_routing.status_active')}
        </span>
      );
    }
    return (
      <div className={styles.alert} role="alert">
        <IconAlertTriangle size={16} aria-hidden="true" />
        <span>{t(`key_routing.status_${status}`)}</span>
      </div>
    );
  };

  const renderBody = () => {
    if (loading && !loaded) {
      return (
        <div className={styles.skeletons} aria-busy="true" aria-label={t('key_routing.loading')}>
          {[0, 1].map((index) => (
            <Skeleton key={index} height={120} />
          ))}
        </div>
      );
    }
    if (error !== null && !loaded) {
      return (
        <EmptyState
          title={t('key_routing.load_failed', { message: error || t('common.unknown_error') })}
          action={
            <Button variant="secondary" onClick={() => void load()}>
              {t('key_routing.retry')}
            </Button>
          }
        />
      );
    }
    if (!loaded) return null;

    const known = loaded.providers;
    return (
      <>
        {renderStatus(loaded.status)}

        <section className="card" aria-labelledby="key-routing-rules">
          <div className="card-header">
            <h2 id="key-routing-rules" className="title">
              {t('key_routing.rules_title')}
            </h2>
            <Button variant="secondary" size="sm" onClick={addRule} disabled={saving}>
              <IconPlus size={14} aria-hidden="true" /> {t('key_routing.add_rule')}
            </Button>
          </div>
          <p className={styles.hint}>{t('key_routing.rules_hint')}</p>

          {draft.length === 0 ? (
            <p className={styles.emptyRules}>{t('key_routing.no_rules')}</p>
          ) : (
            <ol className={styles.rules}>
              {draft.map((route, index) => {
                const chosen = route.providers.map(normalizeProvider);
                const options = Array.from(new Set([...known, ...chosen.filter(Boolean)]));
                const ruleWarnings = warnings.filter((w) => w.index === index);
                const ruleIssues = issues.filter((issue) => issue.index === index);
                const matched = assignments.filter((entry) => entry.index === index).length;
                return (
                  <li key={index} className={styles.rule}>
                    <div className={styles.ruleHead}>
                      <span className={styles.ruleIndex} aria-hidden="true">
                        {index + 1}
                      </span>
                      <label className={styles.prefixField}>
                        <span className={styles.label}>{t('key_routing.prefix')}</span>
                        <input
                          className="input"
                          value={route.prefix}
                          placeholder="aiw-"
                          spellCheck={false}
                          autoComplete="off"
                          disabled={saving}
                          aria-invalid={ruleIssues.some((i) => i.code === 'empty_prefix')}
                          onChange={(event) =>
                            updateRule(index, (r) => ({ ...r, prefix: event.target.value }))
                          }
                        />
                      </label>
                      <span className={styles.matched}>
                        {t('key_routing.matched_keys', { count: matched })}
                      </span>
                      <div className={styles.ruleActions}>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => moveRule(index, -1)}
                          disabled={saving || index === 0}
                          aria-label={t('key_routing.move_up', { rule: index + 1 })}
                        >
                          <IconChevronUp size={16} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => moveRule(index, 1)}
                          disabled={saving || index === draft.length - 1}
                          aria-label={t('key_routing.move_down', { rule: index + 1 })}
                        >
                          <IconChevronDown size={16} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeRule(index)}
                          disabled={saving}
                          aria-label={t('key_routing.remove_rule', { rule: index + 1 })}
                        >
                          <IconTrash2 size={16} />
                        </Button>
                      </div>
                    </div>

                    <div
                      className={styles.providers}
                      role="group"
                      aria-label={t('key_routing.providers')}
                    >
                      <span className={styles.label}>{t('key_routing.providers')}</span>
                      {options.length === 0 && (
                        <span className={styles.muted}>{t('key_routing.no_known_providers')}</span>
                      )}
                      {options.map((provider) => {
                        const on = chosen.includes(provider);
                        return (
                          <button
                            key={provider}
                            type="button"
                            className={`${styles.chip} ${on ? styles.chipOn : ''}`}
                            aria-pressed={on}
                            disabled={saving}
                            onClick={() => toggleProvider(index, provider)}
                          >
                            {provider}
                            {on && <IconX size={12} aria-hidden="true" />}
                          </button>
                        );
                      })}
                      <span className={styles.addProvider}>
                        <input
                          className="input"
                          value={newProvider[index] ?? ''}
                          placeholder={t('key_routing.other_provider')}
                          aria-label={t('key_routing.other_provider')}
                          spellCheck={false}
                          autoComplete="off"
                          disabled={saving}
                          onChange={(event) =>
                            setNewProvider((current) => ({
                              ...current,
                              [index]: event.target.value,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              addCustomProvider(index);
                            }
                          }}
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => addCustomProvider(index)}
                          disabled={saving || !(newProvider[index] ?? '').trim()}
                        >
                          {t('key_routing.add_provider')}
                        </Button>
                      </span>
                    </div>

                    <div className={styles.models}>
                      <div
                        className={styles.providers}
                        role="group"
                        aria-label={t('key_routing.access')}
                      >
                        <span className={styles.label}>{t('key_routing.access')}</span>
                        {KEY_ACCESS.map((mode) => {
                          const on = (route.access ?? 'all') === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              className={`${styles.chip} ${on ? styles.chipOn : ''}`}
                              aria-pressed={on}
                              disabled={saving}
                              onClick={() => updateRule(index, (r) => ({ ...r, access: mode }))}
                            >
                              {t(`key_routing.access_${mode}`)}
                            </button>
                          );
                        })}
                      </div>
                      <span className={styles.muted}>
                        {t(
                          (route.access ?? 'all') === 'all' && route.models.length > 0
                            ? 'key_routing.access_all_hidden_hint'
                            : `key_routing.access_${route.access ?? 'all'}_hint`
                        )}
                      </span>
                      {route.access === 'selected' && (
                        <div
                          className={styles.providers}
                          role="group"
                          aria-label={t('key_routing.allowed')}
                        >
                          {(route.allowed ?? []).map((m) => (
                            <button
                              key={targetKey(m)}
                              type="button"
                              className={`${styles.chip} ${styles.chipOn}`}
                              disabled={saving}
                              aria-label={t('key_routing.allowed_remove', { model: m.model })}
                              onClick={() =>
                                updateRule(index, (r) => ({
                                  ...r,
                                  allowed: (r.allowed ?? []).filter(
                                    (x) => targetKey(x) !== targetKey(m)
                                  ),
                                }))
                              }
                            >
                              {chosen.length > 1 ? `${m.provider}/${m.model}` : m.model}
                              <IconX size={12} aria-hidden="true" />
                            </button>
                          ))}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setPickingAllowed(index)}
                            disabled={saving || chosen.length === 0}
                          >
                            <IconPlus size={14} aria-hidden="true" /> {t('key_routing.pick_models')}
                          </Button>
                          <span className={styles.addProvider}>
                            {chosen.length > 1 && (
                              <select
                                className="input"
                                value={newAllowed[index]?.provider || chosen[0]}
                                aria-label={t('key_routing.target_provider')}
                                disabled={saving}
                                onChange={(event) =>
                                  setNewAllowed((current) => ({
                                    ...current,
                                    [index]: {
                                      provider: event.target.value,
                                      model: current[index]?.model ?? '',
                                    },
                                  }))
                                }
                              >
                                {chosen.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            )}
                            <input
                              className="input"
                              value={newAllowed[index]?.model ?? ''}
                              placeholder={t('key_routing.allowed_other')}
                              aria-label={t('key_routing.allowed_other')}
                              spellCheck={false}
                              autoComplete="off"
                              disabled={saving}
                              onChange={(event) =>
                                setNewAllowed((current) => ({
                                  ...current,
                                  [index]: {
                                    provider: current[index]?.provider ?? '',
                                    model: event.target.value,
                                  },
                                }))
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  addAllowed(index, newAllowed[index]?.provider || chosen[0] || '');
                                }
                              }}
                            />
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                addAllowed(index, newAllowed[index]?.provider || chosen[0] || '')
                              }
                              disabled={
                                saving ||
                                chosen.length === 0 ||
                                !(newAllowed[index]?.model ?? '').trim()
                              }
                            >
                              {t('key_routing.add_provider')}
                            </Button>
                          </span>
                        </div>
                      )}
                    </div>

                    <div className={styles.models}>
                      <div className={styles.modelsHead}>
                        <span className={styles.label}>{t('key_routing.models')}</span>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => addModel(index)}
                          disabled={saving}
                        >
                          <IconPlus size={14} aria-hidden="true" /> {t('key_routing.add_model')}
                        </Button>
                      </div>
                      {route.models.length === 0 ? (
                        <span className={styles.muted}>{t('key_routing.no_aliases')}</span>
                      ) : (
                        <ul className={styles.modelList}>
                          {route.models.map((m, mi) => (
                            <li key={mi} className={styles.model}>
                              <div className={styles.modelHead}>
                                <label className={styles.aliasField}>
                                  <span className={styles.label}>{t('key_routing.alias')}</span>
                                  <input
                                    className="input"
                                    value={m.alias}
                                    placeholder="claude-sonnet-5-5"
                                    spellCheck={false}
                                    autoComplete="off"
                                    disabled={saving}
                                    aria-invalid={ruleIssues.some(
                                      (i) =>
                                        i.model === mi &&
                                        (i.code === 'empty_alias' || i.code === 'duplicate_alias')
                                    )}
                                    onChange={(event) =>
                                      updateModel(index, mi, (x) => ({
                                        ...x,
                                        alias: event.target.value,
                                      }))
                                    }
                                  />
                                </label>
                                <label className={styles.checkbox}>
                                  <input
                                    type="checkbox"
                                    checked={m.rewriteResponseModel}
                                    disabled={saving}
                                    onChange={(event) =>
                                      updateModel(index, mi, (x) => ({
                                        ...x,
                                        rewriteResponseModel: event.target.checked,
                                      }))
                                    }
                                  />
                                  {t('key_routing.rewrite_response_model')}
                                </label>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => removeModel(index, mi)}
                                  disabled={saving}
                                  aria-label={t('key_routing.remove_model', {
                                    alias: m.alias || mi + 1,
                                  })}
                                >
                                  <IconTrash2 size={16} />
                                </Button>
                              </div>
                              <div className={styles.targets}>
                                <span className={styles.label}>{t('key_routing.targets')}</span>
                                {m.targets.map((target, ti) => {
                                  const targetOptions = Array.from(
                                    new Set(
                                      [...chosen, normalizeProvider(target.provider)].filter(
                                        Boolean
                                      )
                                    )
                                  );
                                  const share = targetShare(m.targets, ti);
                                  return (
                                    <div key={ti} className={styles.target}>
                                      <select
                                        className="input"
                                        value={normalizeProvider(target.provider)}
                                        disabled={saving}
                                        aria-label={t('key_routing.target_provider')}
                                        onChange={(event) =>
                                          updateTarget(index, mi, ti, {
                                            provider: event.target.value,
                                          })
                                        }
                                      >
                                        <option value="">—</option>
                                        {targetOptions.map((p) => (
                                          <option key={p} value={p}>
                                            {p}
                                          </option>
                                        ))}
                                      </select>
                                      <input
                                        className="input"
                                        value={target.model}
                                        placeholder={t('key_routing.target_model')}
                                        aria-label={t('key_routing.target_model')}
                                        spellCheck={false}
                                        autoComplete="off"
                                        disabled={saving}
                                        onChange={(event) =>
                                          updateTarget(index, mi, ti, { model: event.target.value })
                                        }
                                      />
                                      <input
                                        className={`input ${styles.weight}`}
                                        type="number"
                                        min={1}
                                        step={1}
                                        value={target.weight}
                                        title={t('key_routing.weight_hint')}
                                        aria-label={t('key_routing.weight')}
                                        disabled={saving}
                                        onChange={(event) =>
                                          updateTarget(index, mi, ti, {
                                            weight: Number(event.target.value),
                                          })
                                        }
                                      />
                                      <span className={styles.share}>
                                        {share === null ? '—' : percent.format(share)}
                                      </span>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => removeTarget(index, mi, ti)}
                                        disabled={saving}
                                        aria-label={t('key_routing.remove_target')}
                                      >
                                        <IconX size={14} />
                                      </Button>
                                    </div>
                                  );
                                })}
                                <div className={styles.targetActions}>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => setPicking({ rule: index, model: mi })}
                                    disabled={saving || chosen.length === 0}
                                  >
                                    <IconPlus size={14} aria-hidden="true" />{' '}
                                    {t('key_routing.pick_models')}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => addTarget(index, mi, chosen[0] ?? '')}
                                    disabled={saving}
                                  >
                                    {t('key_routing.add_target')}
                                  </Button>
                                </div>
                                {m.targets.length > 1 && (
                                  <span className={styles.muted}>{t('key_routing.targets_hint')}</span>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {(ruleIssues.length > 0 || ruleWarnings.length > 0) && (
                      <ul className={styles.notes}>
                        {ruleIssues.map((issue, i) => (
                          <li key={`${issue.code}-${i}`} className={styles.noteError}>
                            {issueText(issue)}
                          </li>
                        ))}
                        {ruleWarnings.map((warning, i) => (
                          <li key={`${warning.code}-${i}`} className={styles.noteWarn}>
                            {warningText(warning)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {issues
            .filter((issue) => issue.index === undefined)
            .map((issue) => (
              <p key={issue.code} className={styles.noteError}>
                {issueText(issue)}
              </p>
            ))}

          <div className={styles.saveRow}>
            <span className={styles.muted}>
              {dirty ? t('key_routing.unsaved') : t('key_routing.saved_state')}
            </span>
            <Button
              variant="secondary"
              onClick={() =>
                loaded &&
                setDraft(cloneRoutes(loaded.routes))
              }
              disabled={!dirty || saving}
            >
              {t('key_routing.discard')}
            </Button>
            <Button
              onClick={save}
              disabled={!dirty || saving || issues.length > 0}
              loading={saving}
            >
              {t('key_routing.save')}
            </Button>
          </div>
        </section>

        <section className="card" aria-labelledby="key-routing-preview">
          <div className="card-header">
            <h2 id="key-routing-preview" className="title">
              {t('key_routing.preview_title')}
            </h2>
            {deniedCount > 0 && (
              <span className={`${styles.status} ${styles.statusWarn}`}>
                {t('key_routing.denied_count', { count: deniedCount })}
              </span>
            )}
          </div>
          <p className={styles.hint}>{t('key_routing.preview_hint')}</p>
          {assignments.length === 0 ? (
            <p className={styles.emptyRules}>{t('key_routing.no_keys')}</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t('key_routing.col_key')}</th>
                  <th scope="col">{t('key_routing.col_rule')}</th>
                  <th scope="col">{t('key_routing.col_providers')}</th>
                  <th scope="col">{t('key_routing.col_models')}</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((entry, i) => (
                  <tr key={i}>
                    <td className={styles.mono}>{maskKey(entry.key)}</td>
                    <td>{entry.index >= 0 ? `#${entry.index + 1}` : '—'}</td>
                    <td>
                      {entry.index >= 0 ? (
                        entry.providers.join(', ') || '—'
                      ) : (
                        <span className={styles.denied}>{t('key_routing.denied')}</span>
                      )}
                    </td>
                    <td>
                      {entry.index < 0
                        ? '—'
                        : entry.models.join(', ') || (
                            <span className={styles.muted}>{t('key_routing.all_models')}</span>
                          )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </>
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t('key_routing.title')}</h1>
        <p className={styles.subtitle}>{t('key_routing.subtitle')}</p>
      </header>
      {renderBody()}
      {picking && pickedRule && pickedModel && (
        <ModelPicker
          title={t('key_routing.pick_title', { alias: pickedModel.alias.trim() || '—' })}
          hint={t('key_routing.pick_hint')}
          providers={pickedRule.providers}
          targets={pickedModel.targets}
          onApply={(targets) =>
            updateModel(picking.rule, picking.model, (m) => ({ ...m, targets }))
          }
          onClose={() => setPicking(null)}
        />
      )}
      {pickingAllowed !== null && allowedRule && (
        <ModelPicker
          title={t('key_routing.allowed_pick_title', { prefix: allowedRule.prefix.trim() || '—' })}
          hint={t('key_routing.allowed_pick_hint')}
          providers={allowedRule.providers}
          targets={(allowedRule.allowed ?? []).map((m) => ({ ...m, weight: 1 }))}
          onApply={(targets) =>
            updateRule(pickingAllowed, (r) => ({
              ...r,
              allowed: targets.map(({ provider, model }) => ({ provider, model })),
            }))
          }
          onClose={() => setPickingAllowed(null)}
        />
      )}
    </div>
  );
}
