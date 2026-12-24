/**
 * Picks the targets of one alias, or the models a rule's keys may use: a searchable checklist
 * of the models of the rule's providers. Mounted while open; the choice reaches the page's draft only on apply.
 */

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectionCheckbox } from '@/components/ui/SelectionCheckbox';
import { keyRoutingApi } from '@/services/api/keyRouting';
import { getErrorMessage } from '@/utils/helpers';
import { applyPick, normalizeProvider, pickerGroups, targetKey, type KeyTarget } from './logic';
import styles from './KeyRoutingPage.module.scss';

interface ModelPickerProps {
  title: string;
  hint: string;
  providers: string[];
  targets: KeyTarget[];
  onApply: (targets: KeyTarget[]) => void;
  onClose: () => void;
}

export function ModelPicker({ title, hint, providers, targets, onApply, onClose }: ModelPickerProps) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<Record<string, string[] | null> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(targets.filter((x) => x.provider.trim() && x.model.trim()).map(targetKey))
  );
  const wanted = Array.from(new Set(providers.map(normalizeProvider).filter(Boolean))).join(',');

  useEffect(() => {
    let active = true;
    keyRoutingApi
      .getModels(wanted ? wanted.split(',') : [])
      .then((models) => active && setCatalog(models))
      .catch((err: unknown) => active && setError(getErrorMessage(err)));
    return () => {
      active = false;
    };
  }, [wanted]);

  const groups = useMemo(
    () => pickerGroups(wanted.split(','), catalog ?? {}, targets),
    [wanted, catalog, targets]
  );
  const query = search.trim().toLowerCase();
  const shown = groups.map((group) => ({
    ...group,
    models: group.models.filter((m) => `${group.provider}/${m}`.toLowerCase().includes(query)),
  }));
  const loading = catalog === null && error === null;

  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            onClick={() => {
              onApply(applyPick(targets, groups, selected));
              onClose();
            }}
            disabled={loading}
          >
            {t('key_routing.pick_apply', { selected: selected.size })}
          </Button>
        </>
      }
    >
      <div className={styles.picker}>
        <input
          className="input"
          type="search"
          value={search}
          placeholder={t('key_routing.pick_search')}
          aria-label={t('key_routing.pick_search')}
          onChange={(event) => setSearch(event.target.value)}
        />
        <span className={styles.muted}>{hint}</span>
        {error !== null && (
          <span className={styles.noteError} role="alert">
            {t('key_routing.pick_failed', { message: error })}
          </span>
        )}
        {loading ? (
          <span className={styles.muted} role="status">
            {t('key_routing.pick_loading')}
          </span>
        ) : (
          <div className={styles.pickerList}>
            {shown.map((group) => (
              <section key={group.provider} aria-label={group.provider}>
                <h3 className={styles.pickerProvider}>{group.provider}</h3>
                {group.failed && (
                  <p className={styles.muted}>{t('key_routing.pick_no_list')}</p>
                )}
                {!group.failed && group.models.length === 0 && (
                  <p className={styles.muted}>{t('key_routing.pick_empty')}</p>
                )}
                <ul className={styles.pickerModels}>
                  {group.models.map((model) => {
                    const key = targetKey({ provider: group.provider, model });
                    return (
                      <li key={key}>
                        <SelectionCheckbox
                          checked={selected.has(key)}
                          onChange={() => toggle(key)}
                          label={<span className={styles.mono}>{model}</span>}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
