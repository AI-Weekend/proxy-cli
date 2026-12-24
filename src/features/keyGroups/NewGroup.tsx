/** A new group in four questions. Works on its own copy of the draft until it is created. */
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { validateLimits } from '@/features/keyUsage/logic';
import { validateRoutes } from '@/features/keyRouting/logic';
import { LimitEditor, ModelsEditor, PromptEditor, ProvidersEditor } from './editors';
import {
  groupProviders,
  groupTitle,
  ownLimits,
  samePrefix,
  setPrefix,
  updateGroup,
  type GroupDraft,
} from './logic';
import { useGroupText } from './text';
import styles from './KeyGroupsPage.module.scss';

const STEPS = ['who', 'account', 'models', 'limit'] as const;

export function NewGroup({
  base,
  uid,
  known,
  catalog,
  saving,
  onCancel,
  onCreate,
}: {
  base: GroupDraft;
  uid: number;
  known: string[];
  catalog: Record<string, string[] | null> | null;
  saving: boolean;
  onCancel: () => void;
  onCreate: (draft: GroupDraft) => void;
}) {
  const text = useGroupText();
  const { t } = text;
  const [step, setStep] = useState(0);
  const [prefix, setText] = useState('');
  const [draft, setDraft] = useState<GroupDraft>(() => ({
    ...base,
    groups: [
      ...base.groups,
      {
        uid,
        prefix: '',
        providers: known.length === 1 ? known : [],
        models: [],
        access: 'selected',
        allowed: [],
      },
    ],
  }));
  const group = draft.groups.find((g) => g.uid === uid)!;
  const clash = samePrefix(draft, uid, prefix);
  const own = new Set(ownLimits(draft, group).map(({ index }) => index));
  const editor = { draft, group, disabled: saving, onChange: setDraft };

  const problem = [
    clash
      ? t('key_groups.prefix_taken', { name: groupTitle(clash) })
      : !group.name?.trim() || !prefix.trim()
        ? t('key_groups.need_who')
        : '',
    groupProviders(group).length === 0 ? t('key_groups.pick_account') : '',
    validateRoutes([group]).length > 0 ? t('key_groups.need_models') : '',
    validateLimits(draft.limits).some((i) => own.has(i.index)) ? t('key_groups.need_limit') : '',
  ][step];
  const last = step === STEPS.length - 1;

  return (
    <form
      className={`card ${styles.wizard}`}
      aria-label={t('key_groups.new')}
      onSubmit={(event) => {
        event.preventDefault();
        if (problem || saving) return;
        if (last) onCreate(draft);
        else setStep(step + 1);
      }}
    >
      <div className={styles.wizardMain}>
        <ol className={styles.steps}>
          {STEPS.map((name, i) => (
            <li
              key={name}
              className={i <= step ? styles.stepDone : undefined}
              aria-current={i === step ? 'step' : undefined}
            >
              {i + 1}. {t(`key_groups.step_${name}`)}
            </li>
          ))}
        </ol>
        <h2 className={styles.question}>{t(`key_groups.ask_${STEPS[step]}`)}</h2>
        {step === 0 && (
          <div className={styles.editor}>
            <div className={styles.row}>
              <label className={styles.field}>
                <span>{t('key_groups.name')}</span>
                <input
                  className="input"
                  value={group.name ?? ''}
                  autoFocus
                  onChange={(event) =>
                    setDraft(updateGroup(draft, uid, (g) => ({ ...g, name: event.target.value })))
                  }
                />
              </label>
              <label className={styles.field}>
                <span>{t('key_groups.prefix')}</span>
                <input
                  className="input"
                  value={prefix}
                  placeholder="tasarim-"
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={Boolean(clash)}
                  onChange={(event) => {
                    setText(event.target.value);
                    setDraft(setPrefix(draft, uid, event.target.value));
                  }}
                />
              </label>
            </div>
            <p className={styles.muted}>{t('key_groups.prefix_hint')}</p>
          </div>
        )}
        {step === 1 && <ProvidersEditor {...editor} known={known} />}
        {step === 2 && <ModelsEditor {...editor} />}
        {step === 3 && (
          <>
            <LimitEditor {...editor} catalog={catalog} />
            <PromptEditor {...editor} />
          </>
        )}
        <p className={styles.need} role="status">
          {problem}
        </p>
        <div className={styles.row}>
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={() => (step === 0 ? onCancel() : setStep(step - 1))}
          >
            {t(step === 0 ? 'common.cancel' : 'key_groups.back')}
          </Button>
          <Button type="submit" disabled={Boolean(problem) || saving} loading={saving}>
            {t(last ? 'key_groups.create' : 'key_groups.next')}
          </Button>
        </div>
      </div>
      <aside className={styles.preview} aria-label={t('key_groups.preview')}>
        <h3>{t('key_groups.preview')}</h3>
        <p>
          <strong>{prefix.trim() || '…'}</strong> {text.sentence(group)} {text.limits(draft, group)}
        </p>
      </aside>
    </form>
  );
}
