/** The two editors of the page: limits, and whose prompts are stored. Drafts live in the page. */

import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { IconAlertTriangle, IconPlus, IconTrash2, IconX } from '@/components/ui/icons';
import { normalizeProvider } from '@/features/keyRouting/logic';
import { AddField, KeyPicker, NumberField, SaveRow } from './fields';
import {
  MAX_PROMPT_DAYS,
  newLimit,
  unreportedProviders,
  validateLimits,
  withModel,
  validatePromptLog,
  withKind,
  type KeyLimit,
  type LimitIssueCode,
  type PromptLogConfig,
} from './logic';
import styles from './KeyUsagePage.module.scss';

interface EditorProps<T> {
  draft: T;
  proxyKeys: string[];
  dirty: boolean;
  saving: boolean;
  onChange: (draft: T) => void;
  onDiscard: () => void;
  onSave: () => void;
}

/** One of a few values as buttons; an unknown current value leaves none pressed. */
function Choice<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.field} role="group" aria-label={label}>
      <span className={styles.label}>{label}</span>
      <div className={styles.chips}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`${styles.chip} ${value === option.value ? styles.chipOn : ''}`}
            aria-pressed={value === option.value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LimitsEditor({
  draft,
  proxyKeys,
  knownProviders,
  dirty,
  saving,
  onChange,
  onDiscard,
  onSave,
}: EditorProps<KeyLimit[]> & { knownProviders: string[] }) {
  const { t, i18n } = useTranslation();
  const issues = validateLimits(draft);
  const update = (index: number, change: Partial<KeyLimit>) =>
    onChange(draft.map((limit, i) => (i === index ? { ...limit, ...change } : limit)));

  const renderLimit = (limit: KeyLimit, index: number) => {
    const own = issues.filter((issue) => issue.index === index);
    const has = (...codes: LimitIssueCode[]) => own.some((issue) => codes.includes(issue.code));
    const chosen = limit.providers.map(normalizeProvider);
    const providers = Array.from(new Set([...knownProviders, ...chosen]));
    const unreported = unreportedProviders(limit);
    const setProvider = (provider: string, on: boolean) =>
      update(index, {
        providers: on
          ? [...chosen.filter((p) => p !== provider), provider]
          : chosen.filter((p) => p !== provider),
      });

    return (
      <li key={index} className={styles.rule}>
        <div className={styles.fields}>
          <label className={`${styles.field} ${styles.grow}`}>
            <span className={styles.label}>{t('key_usage.name')}</span>
            <input
              className="input"
              value={limit.name}
              spellCheck={false}
              autoComplete="off"
              disabled={saving}
              aria-invalid={has('empty_name', 'duplicate_name')}
              onChange={(event) => update(index, { name: event.target.value })}
            />
          </label>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onChange(draft.filter((_, i) => i !== index))}
            disabled={saving}
            aria-label={t('key_usage.remove_limit', { limit: limit.name || index + 1 })}
          >
            <IconTrash2 size={16} />
          </Button>
        </div>

        <KeyPicker
          entries={limit.keys}
          proxyKeys={proxyKeys}
          disabled={saving}
          onChange={(keys) => update(index, { keys })}
        />

        <Choice
          label={t('key_usage.scope')}
          value={limit.scope}
          options={[
            { value: 'each', label: t('key_usage.scope_each') },
            { value: 'shared', label: t('key_usage.scope_shared') },
          ]}
          disabled={saving}
          onChange={(scope) => update(index, { scope })}
        />

        <div className={styles.field} role="group" aria-label={t('key_routing.providers')}>
          <span className={styles.label}>
            {t('key_routing.providers')}{' '}
            {chosen.length === 0 && limit.kind === 'tokens' && (
              <span className={styles.muted}>{t('key_usage.all_providers')}</span>
            )}
          </span>
          <div className={styles.chips}>
            {providers.map((provider) => {
              const on = chosen.includes(provider);
              return (
                <button
                  key={provider}
                  type="button"
                  className={`${styles.chip} ${on ? styles.chipOn : ''}`}
                  aria-pressed={on}
                  disabled={saving}
                  onClick={() => setProvider(provider, !on)}
                >
                  {provider || '—'}
                  {on && <IconX size={12} aria-hidden="true" />}
                </button>
              );
            })}
            <AddField
              label={t('key_routing.other_provider')}
              disabled={saving}
              onAdd={(value) => setProvider(normalizeProvider(value), true)}
            />
          </div>
        </div>

        <div className={styles.field} role="group" aria-label={t('key_usage.models')}>
          <span className={styles.label}>
            {t('key_usage.models')}{' '}
            {limit.models.length === 0 && (
              <span className={styles.muted}>{t('key_usage.all_models')}</span>
            )}
          </span>
          <div className={styles.chips}>
            {limit.models.map((model, at) => (
              <button
                key={at}
                type="button"
                className={`${styles.chip} ${styles.chipOn}`}
                disabled={saving}
                aria-label={t('key_routing.allowed_remove', { model: model || '—' })}
                onClick={() => update(index, { models: limit.models.filter((_, i) => i !== at) })}
              >
                {model || '—'}
                <IconX size={12} aria-hidden="true" />
              </button>
            ))}
            <AddField
              label={t('key_usage.add_model')}
              disabled={saving}
              onAdd={(value) => update(index, { models: withModel(limit.models, value) })}
            />
          </div>
        </div>

        <div className={styles.fields}>
          <Choice
            label={t('key_usage.kind')}
            value={limit.kind}
            options={[
              { value: 'quota-percent', label: t('key_usage.kind_quota') },
              { value: 'tokens', label: t('key_usage.kind_tokens') },
            ]}
            disabled={saving}
            onChange={(kind) => update(index, withKind(limit, kind))}
          />
          {limit.kind === 'quota-percent' ? (
            <NumberField
              key="quota"
              label={t('key_usage.quota_percent')}
              value={limit.quotaPercent}
              min={0}
              max={100}
              step="any"
              invalid={has('bad_amount', 'one_amount')}
              disabled={saving}
              onChange={(quotaPercent) => update(index, { quotaPercent })}
            />
          ) : (
            <>
              <NumberField
                key="tokens"
                label={t('key_usage.tokens_amount')}
                hint={
                  limit.tokens > 0 ? new Intl.NumberFormat(i18n.language).format(limit.tokens) : ''
                }
                value={limit.tokens}
                min={1}
                step={1}
                invalid={has('bad_amount', 'one_amount')}
                disabled={saving}
                onChange={(tokens) => update(index, { tokens })}
              />
              <Choice
                label={t('key_usage.window')}
                value={limit.window}
                options={[
                  { value: 'daily', label: t('key_usage.window_daily') },
                  { value: 'weekly', label: t('key_usage.window_weekly') },
                ]}
                disabled={saving}
                onChange={(window) => update(index, { window })}
              />
            </>
          )}
        </div>

        {(own.length > 0 || unreported.length > 0) && (
          <ul className={styles.notes}>
            {own.map((issue) => (
              <li key={issue.code} className={styles.noteError}>
                {t(`key_usage.issue_${issue.code}`)}
              </li>
            ))}
            {unreported.length > 0 && (
              <li>{t('key_usage.warning_unreported', { providers: unreported.join(', ') })}</li>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <section className={`card ${styles.section}`} aria-labelledby="key-usage-editor">
      <div className={styles.sectionHead}>
        <h2 id="key-usage-editor" className={styles.sectionTitle}>
          {t('key_usage.editor_title')}
        </h2>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onChange([...draft, newLimit()])}
          disabled={saving}
        >
          <IconPlus size={14} aria-hidden="true" /> {t('key_usage.add_limit')}
        </Button>
      </div>
      <p className={styles.muted}>{t('key_usage.editor_hint')}</p>
      {draft.length === 0 ? (
        <p className={styles.emptyBox}>{t('key_usage.no_limits')}</p>
      ) : (
        <ol className={styles.rules}>{draft.map(renderLimit)}</ol>
      )}
      <SaveRow
        dirty={dirty}
        saving={saving}
        blocked={issues.length > 0}
        saveLabel={t('key_usage.save_limits')}
        onDiscard={onDiscard}
        onSave={onSave}
      />
    </section>
  );
}

export function PromptLogEditor({
  draft,
  proxyKeys,
  dirty,
  saving,
  onChange,
  onDiscard,
  onSave,
}: EditorProps<PromptLogConfig>) {
  const { t } = useTranslation();
  const issues = validatePromptLog(draft);
  return (
    <section
      id="key-usage-prompt-settings"
      className={`card ${styles.section}`}
      aria-labelledby="key-usage-prompt-log"
    >
      <h2 id="key-usage-prompt-log" className={styles.sectionTitle}>
        {t('key_usage.prompt_title')}
      </h2>
      <p className={styles.muted}>{t('key_usage.prompt_hint')}</p>
      <div className={styles.alert} role="note">
        <IconAlertTriangle size={16} aria-hidden="true" />
        <span>{t('key_usage.prompt_notice')}</span>
      </div>
      <KeyPicker
        entries={draft.keys}
        proxyKeys={proxyKeys}
        disabled={saving}
        onChange={(keys) => onChange({ ...draft, keys })}
      />
      {draft.keys.length === 0 && <p className={styles.muted}>{t('key_usage.prompt_off')}</p>}
      <NumberField
        label={t('key_usage.prompt_days')}
        value={draft.days}
        min={1}
        max={MAX_PROMPT_DAYS}
        step={1}
        invalid={issues.includes('prompt_bad_days')}
        disabled={saving}
        onChange={(days) => onChange({ ...draft, days })}
      />
      {issues.length > 0 && (
        <ul className={styles.notes}>
          {issues.map((code) => (
            <li key={code} className={styles.noteError}>
              {t(`key_usage.issue_${code}`)}
            </li>
          ))}
        </ul>
      )}
      <SaveRow
        dirty={dirty}
        saving={saving}
        blocked={issues.length > 0}
        saveLabel={t('key_usage.save_prompt_log')}
        onDiscard={onDiscard}
        onSave={onSave}
      />
    </section>
  );
}
