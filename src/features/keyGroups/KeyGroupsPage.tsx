/**
 * Key groups: who may use which models, and how much, as a list or as a map. Both show the same
 * draft and share one save bar. Saving writes the limits, the prompt log and the rules (only the
 * ones that changed); the plugin applies them without a restart.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { IconAlertTriangle, IconPlus } from '@/components/ui/icons';
import { isProblemAuthFile } from '@/features/authFiles/constants';
import {
  cloneRoutes,
  matchRoute,
  normalizeProvider,
  routesEqual,
  type KeyRoute,
} from '@/features/keyRouting/logic';
import { limitsEqual, promptLogEqual, type UsageView } from '@/features/keyUsage/logic';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { apiKeysApi } from '@/services/api/apiKeys';
import { authFilesApi } from '@/services/api/authFiles';
import { keyRoutingApi, type KeyRouterStatus } from '@/services/api/keyRouting';
import { keyUsageApi } from '@/services/api/keyUsage';
import { useAuthStore, useNotificationStore } from '@/stores';
import { copyToClipboard } from '@/utils/clipboard';
import { getErrorMessage } from '@/utils/helpers';
import { GroupDetail, type Section } from './GroupDetail';
import { GroupMap } from './GroupMap';
import {
  brokenGroups,
  draftIssues,
  groupKeys,
  groupProviders,
  groupTitle,
  hidesModels,
  newKey,
  removeGroup,
  type GroupDraft,
} from './logic';
import { NewGroup } from './NewGroup';
import { useGroupText } from './text';
import styles from './KeyGroupsPage.module.scss';

const VIEWS = ['list', 'map'] as const;
type View = (typeof VIEWS)[number];
const VIEW_KEY = 'key-groups-view';
const REFRESH_MS = 30_000;

interface Loaded {
  saved: GroupDraft;
  keys: string[];
  known: string[];
  failing: string[];
  status: KeyRouterStatus;
}

const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'map' ? 'map' : 'list';
  } catch {
    return 'list';
  }
};

let lastUid = 0;
const nextUid = () => (lastUid += 1);
const toGroups = (routes: KeyRoute[]) =>
  cloneRoutes(routes).map((route) => ({ ...route, uid: nextUid() }));

/** Providers where every credential file has a problem; one that works is enough. */
async function failingProviders(): Promise<string[]> {
  try {
    const { files } = await authFilesApi.list();
    const byProvider = new Map<string, boolean>();
    files.forEach((file) => {
      const provider = normalizeProvider(String(file.provider || file.type || ''));
      if (!provider) return;
      const bad = file.disabled === true || isProblemAuthFile(file);
      byProvider.set(provider, (byProvider.get(provider) ?? true) && bad);
    });
    return Array.from(byProvider).flatMap(([provider, bad]) => (bad ? [provider] : []));
  } catch {
    return [];
  }
}

const readSaved = () =>
  Promise.all([keyRoutingApi.getRoutes(), keyUsageApi.getLimits(), keyUsageApi.getPromptLog()]);

export function KeyGroupsPage() {
  const text = useGroupText();
  const { t } = text;
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const apiBase = useAuthStore((state) => state.apiBase);
  const showNotification = useNotificationStore((state) => state.showNotification);
  const showConfirmation = useNotificationStore((state) => state.showConfirmation);

  const [view, setView] = useState<View>(readView);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<GroupDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [catalog, setCatalog] = useState<Record<string, string[] | null> | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [open, setOpen] = useState<Section | null>(null);
  const [creating, setCreating] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const request = useRef(0);

  const draftRef = useRef<GroupDraft | null>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const load = useCallback(async () => {
    const own = ++request.current;
    if (connectionStatus !== 'connected') {
      setError(t('notification.connection_required'));
      return;
    }
    setError(null);
    try {
      const [[routes, limits, promptLog], keys, known, failing, status] = await Promise.all([
        readSaved(),
        apiKeysApi.list(),
        keyRoutingApi.getKnownProviders(),
        failingProviders(),
        keyRoutingApi.getStatus(),
      ]);
      if (own !== request.current) return;
      const saved: GroupDraft = { groups: toGroups(routes), limits, promptLog };
      setLoaded({ saved, keys, known, failing, status });
      setDraft(saved);
      setCreating(null);
      // The groups are new objects; keep the chosen one by its prefix.
      setSelected((uid) => {
        const before = draftRef.current?.groups.find((g) => g.uid === uid)?.prefix;
        return (saved.groups.find((g) => g.prefix === before) ?? saved.groups[0])?.uid ?? null;
      });
    } catch (err: unknown) {
      if (own === request.current) setError(getErrorMessage(err) || t('common.unknown_error'));
    }
  }, [connectionStatus, t]);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  /** Usage is extra: the page works without it. */
  const loadUsage = useCallback(async () => {
    if (connectionStatus !== 'connected') return;
    try {
      setUsage(await keyUsageApi.getUsage(apiBase));
    } catch {
      setUsage(null);
    }
  }, [apiBase, connectionStatus]);

  useEffect(() => {
    void loadUsage();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadUsage();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loadUsage]);

  const providers = useMemo(
    () => Array.from(new Set(draft?.groups.flatMap(groupProviders) ?? [])).sort().join(','),
    [draft]
  );
  useEffect(() => {
    let active = true;
    if (!providers) return;
    keyRoutingApi
      .getModels(providers.split(','))
      .then((models) => active && setCatalog(models))
      .catch(() => active && setCatalog(null));
    return () => {
      active = false;
    };
  }, [providers]);

  const dirty =
    loaded !== null &&
    draft !== null &&
    draft !== loaded.saved &&
    !(
      routesEqual(draft.groups, loaded.saved.groups) &&
      limitsEqual(draft.limits, loaded.saved.limits) &&
      promptLogEqual(draft.promptLog, loaded.saved.promptLog)
    );

  const unsaved = {
    title: t('key_groups.unsaved'),
    message: t('key_groups.unsaved_text'),
    confirmText: t('key_routing.discard'),
    cancelText: t('common.cancel'),
    variant: 'danger' as const,
  };
  const refresh = useCallback(async () => {
    await Promise.all([load(), loadUsage()]);
  }, [load, loadUsage]);
  useHeaderRefresh(() => {
    if (!dirty && creating === null) return refresh();
    showConfirmation({ ...unsaved, onConfirm: () => void refresh() });
  });
  useUnsavedChangesGuard({
    shouldBlock: (dirty || creating !== null) && !saving,
    dialog: unsaved,
  });

  const changeView = (next: View) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Only remembered for this visit then.
    }
  };

  if (!loaded || !draft) {
    return (
      <div className={styles.page}>
        <h1 className={styles.title}>{t('key_groups.title')}</h1>
        {error === null ? (
          <div aria-busy="true" aria-label={t('key_groups.loading')}>
            <Skeleton height={320} />
          </div>
        ) : (
          <EmptyState
            title={t('key_groups.load_failed', { message: error })}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                {t('key_routing.retry')}
              </Button>
            }
          />
        )}
      </div>
    );
  }

  const { saved, keys, known, failing, status } = loaded;
  const issues = draftIssues(draft);
  const blocked = issues.routes.length + issues.limits.length + issues.promptLog.length > 0;
  const broken = brokenGroups(draft);
  const denied = (d: GroupDraft) => keys.filter((key) => matchRoute(d.groups, key) < 0).length;
  const group = draft.groups.find((g) => g.uid === selected) ?? null;

  const write = async (next: GroupDraft): Promise<boolean> => {
    setSaving(true);
    request.current += 1;
    let base = saved;
    try {
      // Someone else may have saved meanwhile; writing over it would undo their change.
      const [routes, limits, promptLog] = await readSaved();
      if (
        !routesEqual(routes, base.groups) ||
        !limitsEqual(limits, base.limits) ||
        !promptLogEqual(promptLog, base.promptLog)
      ) {
        showNotification(t('key_groups.changed_elsewhere'), 'error');
        return false;
      }
      // Limits first: a new group's keys are never open without them.
      if (!limitsEqual(next.limits, base.limits)) {
        await keyUsageApi.saveLimits(next.limits);
        base = { ...base, limits: next.limits };
      }
      if (!promptLogEqual(next.promptLog, base.promptLog)) {
        await keyUsageApi.savePromptLog(next.promptLog);
        base = { ...base, promptLog: next.promptLog };
      }
      if (!routesEqual(next.groups, base.groups)) {
        await keyRoutingApi.saveRoutes(next.groups);
      }
      base = next;
      setDraft(next);
      showNotification(t('key_groups.saved'), 'success');
      window.setTimeout(() => void loadUsage(), 3_000);
      return true;
    } catch (err: unknown) {
      showNotification(t('key_groups.save_failed', { message: getErrorMessage(err) }), 'error');
      return false;
    } finally {
      // What was written stays written, also when a later part failed.
      setLoaded((current) => current && { ...current, saved: base });
      setSaving(false);
    }
  };

  const save = () => {
    if (blocked) return;
    const count = denied(draft);
    if (count > denied(saved)) {
      showConfirmation({
        title: t('key_routing.confirm_denied_title'),
        message: t('key_routing.confirm_denied', { count }),
        confirmText: t('key_groups.save'),
        cancelText: t('common.cancel'),
        variant: 'danger',
        onConfirm: () => void write(draft),
      });
      return;
    }
    void write(draft);
  };

  const create = async (next: GroupDraft, uid: number) => {
    if (!(await write(next))) return;
    setCreating(null);
    setSelected(uid);
    setOpen(null);
    changeView('list');
  };

  const remove = () => {
    if (!group) return;
    showConfirmation({
      title: t('key_groups.remove_title', { name: groupTitle(group) }),
      message: t('key_groups.remove_text', { count: groupKeys(draft.groups, group.uid, keys).length }),
      confirmText: t('key_groups.remove'),
      cancelText: t('common.cancel'),
      variant: 'danger',
      onConfirm: () => {
        const next = removeGroup(draft, group.uid);
        setDraft(next);
        setSelected(next.groups[0]?.uid ?? null);
        setOpen(null);
      },
    });
  };

  const makeKey = async () => {
    if (!group) return;
    const key = newKey(group.prefix);
    setSaving(true);
    try {
      const current = await apiKeysApi.list();
      await apiKeysApi.replace([...current, key]);
      setLoaded((now) => now && { ...now, keys: [...current, key] });
      setFreshKey(key);
      window.setTimeout(() => void loadUsage(), 3_000);
    } catch (err: unknown) {
      showNotification(t('key_groups.key_failed', { message: getErrorMessage(err) }), 'error');
    } finally {
      setSaving(false);
    }
  };

  const pick = (uid: number) => {
    setSelected(uid);
    setOpen(null);
  };
  const note = (uid: number) => {
    const g = draft.groups.find((x) => x.uid === uid)!;
    if (broken.has(uid)) return t('key_groups.badge_incomplete');
    const accounts = groupProviders(g);
    if (accounts.some((p) => failing.includes(p) || !known.includes(p))) {
      return t('key_groups.badge_account');
    }
    return hidesModels(g) ? t('key_groups.badge_leak') : '';
  };

  return (
    <div className={`${styles.page} ${dirty && creating === null ? styles.withBar : ''}`}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t('key_groups.title')}</h1>
          <p className={styles.subtitle}>{t('key_groups.subtitle')}</p>
        </div>
        {creating === null && (
          <div className={styles.row}>
            <div className={styles.views} role="group" aria-label={t('key_groups.view')}>
              {VIEWS.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={view === name}
                  onClick={() => changeView(name)}
                >
                  {t(`key_groups.view_${name}`)}
                </button>
              ))}
            </div>
            <Button
              onClick={() => setCreating(nextUid())}
              disabled={dirty || saving}
              title={dirty ? t('key_groups.save_first') : undefined}
            >
              <IconPlus size={16} aria-hidden="true" /> {t('key_groups.new')}
            </Button>
          </div>
        )}
      </header>

      {status !== 'active' && (
        <div className={styles.note} role="alert">
          <IconAlertTriangle size={18} aria-hidden="true" />
          <p>{t(`key_routing.status_${status}`)}</p>
        </div>
      )}
      {error !== null && (
        <div className={styles.note} role="alert">
          <IconAlertTriangle size={18} aria-hidden="true" />
          <p>{t('key_groups.load_failed', { message: error })}</p>
        </div>
      )}

      {creating !== null ? (
        <NewGroup
          key={creating}
          base={draft}
          uid={creating}
          known={known}
          catalog={catalog}
          saving={saving}
          onCancel={() => setCreating(null)}
          onCreate={(next) => void create(next, creating)}
        />
      ) : draft.groups.length === 0 ? (
        <EmptyState title={t('key_groups.empty')} description={t('key_routing.no_rules')} />
      ) : view === 'map' ? (
        <GroupMap
          draft={draft}
          known={known}
          failing={failing}
          keys={keys}
          selected={selected}
          saving={saving}
          onSelect={pick}
          onEdit={(uid) => {
            setSelected(uid);
            setOpen('models');
            changeView('list');
          }}
          onChange={setDraft}
        />
      ) : (
        <div className={`card ${styles.list}`}>
          <ul className={styles.groups} aria-label={t('key_groups.title')}>
            {draft.groups.map((g) => {
              const warning = note(g.uid);
              return (
                <li key={g.uid}>
                  <button type="button" aria-pressed={g.uid === selected} onClick={() => pick(g.uid)}>
                    <strong>{groupTitle(g)}</strong>
                    <span>
                      {[
                        text.providers(g),
                        t('key_routing.matched_keys', {
                          count: groupKeys(draft.groups, g.uid, keys).length,
                        }),
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                    {warning && <span className={styles.badge}>{warning}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {group && (
            <GroupDetail
              key={group.uid}
              draft={draft}
              group={group}
              known={known}
              failing={failing}
              catalog={catalog}
              keys={groupKeys(draft.groups, group.uid, keys)}
              usage={usage}
              apiBase={apiBase}
              saving={saving}
              keyBlocked={dirty || saving ? t('key_groups.key_save_first') : null}
              open={open}
              onOpen={setOpen}
              onChange={setDraft}
              onRemove={remove}
              onNewKey={() => void makeKey()}
            />
          )}
        </div>
      )}

      {denied(draft) > 0 && (
        <p className={styles.muted}>{t('key_groups.outside', { count: denied(draft) })}</p>
      )}
      <p className={styles.muted}>
        <Link to="/key-routing">{t('key_groups.advanced')}</Link>
      </p>

      {dirty && creating === null && createPortal(
        <div className={styles.saveBar} role="status">
          <span>{t(blocked ? 'key_groups.fix_first' : 'key_groups.unsaved')}</span>
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() => {
              setDraft(saved);
              if (!saved.groups.some((g) => g.uid === selected)) {
                setSelected(saved.groups[0]?.uid ?? null);
              }
              setOpen(null);
            }}
          >
            {t('key_routing.discard')}
          </Button>
          <Button onClick={save} disabled={saving || blocked} loading={saving}>
            {t('key_groups.save')}
          </Button>
        </div>,
        document.body
      )}

      <Modal
        open={freshKey !== null}
        title={t('key_groups.key_ready')}
        onClose={() => setFreshKey(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFreshKey(null)}>
              {t('common.close')}
            </Button>
            <Button
              onClick={() =>
                void copyToClipboard(freshKey ?? '').then((ok) =>
                  showNotification(
                    t(ok ? 'key_groups.copied' : 'key_groups.copy_failed'),
                    ok ? 'success' : 'error'
                  )
                )
              }
            >
              {t('key_groups.copy')}
            </Button>
          </>
        }
      >
        <p className={styles.freshKey}>{freshKey}</p>
        <p className={styles.muted}>{t('key_groups.key_ready_text')}</p>
      </Modal>
    </div>
  );
}
