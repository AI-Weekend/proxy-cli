/** Inputs shared by the limits editor and the prompt log settings. */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { IconX } from '@/components/ui/icons';
import { maskKey } from '@/features/keyRouting/logic';
import { countMatching, displayKeyEntry } from './logic';
import styles from './KeyUsagePage.module.scss';

/** A text field with an Add button; Enter adds too. */
export function AddField({
  label,
  disabled,
  onAdd,
}: {
  label: string;
  disabled: boolean;
  onAdd: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const add = () => {
    if (!text.trim()) return;
    onAdd(text.trim());
    setText('');
  };
  return (
    <span className={styles.addField}>
      <input
        className="input"
        value={text}
        placeholder={label}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            add();
          }
        }}
      />
      <Button variant="secondary" size="sm" onClick={add} disabled={disabled || !text.trim()}>
        {t('key_routing.add_provider')}
      </Button>
    </span>
  );
}

/** Keys of the proxy (masked) and typed prefixes. Full keys never reach the page's markup. */
export function KeyPicker({
  entries,
  proxyKeys,
  disabled,
  onChange,
}: {
  entries: string[];
  proxyKeys: string[];
  disabled: boolean;
  onChange: (entries: string[]) => void;
}) {
  const { t } = useTranslation();
  const add = (value: string) => {
    if (!entries.includes(value)) onChange([...entries, value]);
  };
  const options = proxyKeys
    .map((key, index) => ({ key: key.trim(), value: String(index) }))
    .filter(({ key }) => key && !entries.includes(key))
    .map(({ key, value }) => ({ value, label: maskKey(key) }));

  return (
    <div className={styles.field} role="group" aria-label={t('key_usage.keys')}>
      <span className={styles.label}>
        {t('key_usage.keys')}{' '}
        <span className={styles.muted}>
          {t('key_routing.matched_keys', { count: countMatching(entries, proxyKeys) })}
        </span>
      </span>
      <div className={styles.chips}>
        {entries.map((entry, index) => {
          const shown = displayKeyEntry(entry, proxyKeys) || '—';
          return (
            <button
              key={index}
              type="button"
              className={`${styles.chip} ${styles.chipOn}`}
              disabled={disabled}
              aria-label={t('key_usage.remove_key', { key: shown })}
              onClick={() => onChange(entries.filter((_, i) => i !== index))}
            >
              {shown}
              <IconX size={12} aria-hidden="true" />
            </button>
          );
        })}
        <Select
          value=""
          options={options}
          onChange={(value) => add(proxyKeys[Number(value)].trim())}
          placeholder={t('key_usage.pick_key')}
          ariaLabel={t('key_usage.pick_key')}
          disabled={disabled || options.length === 0}
          fullWidth={false}
          size="sm"
        />
        <AddField label={t('key_usage.key_prefix')} disabled={disabled} onAdd={add} />
      </div>
    </div>
  );
}

const parseAmount = (text: string) => (text.trim() === '' ? 0 : Number(text));
const formatAmount = (value: number) => (value === 0 || Number.isNaN(value) ? '' : String(value));

/** A number field that keeps what is being typed ("0", "0."); empty is 0, "not set". */
export function NumberField({
  label,
  value,
  min,
  max,
  step,
  hint,
  invalid,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max?: number;
  step: number | 'any';
  hint?: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(() => formatAmount(value));
  return (
    <label className={styles.field}>
      <span className={styles.label}>
        {label} {hint && <span className={styles.muted}>{hint}</span>}
      </span>
      <input
        className={`input ${styles.number}`}
        type="number"
        min={min}
        max={max}
        step={step}
        value={Object.is(parseAmount(text), value) ? text : formatAmount(value)}
        aria-invalid={invalid}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
          onChange(parseAmount(event.target.value));
        }}
      />
    </label>
  );
}

export function SaveRow({
  dirty,
  saving,
  blocked,
  saveLabel,
  onDiscard,
  onSave,
}: {
  dirty: boolean;
  saving: boolean;
  blocked: boolean;
  saveLabel: string;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.saveRow}>
      <span className={styles.muted}>
        {dirty ? t('key_routing.unsaved') : t('key_routing.saved_state')}
      </span>
      <Button variant="secondary" onClick={onDiscard} disabled={!dirty || saving}>
        {t('key_routing.discard')}
      </Button>
      <Button onClick={onSave} disabled={!dirty || saving || blocked} loading={saving}>
        {saveLabel}
      </Button>
    </div>
  );
}
