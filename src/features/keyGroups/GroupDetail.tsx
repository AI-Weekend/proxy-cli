/** One group: its sentence, its four settings, a model name to try, and its keys. */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { IconAlertTriangle } from '@/components/ui/icons';
import { apiKeyNameFingerprint, readApiKeyNames } from '@/features/config/apiKeyNames';
import { maskKey } from '@/features/keyRouting/logic';
import type { UsageView } from '@/features/keyUsage/logic';
import { LimitEditor, ModelsEditor, PromptEditor, ProvidersEditor } from './editors';
import {
  brokenGroups,
  checkModel,
  groupProviders,
  groupTitle,
  hidesModels,
  keyUsageId,
  promptState,
  samePrefix,
  setPrefix,
  tightestLimit,
  updateGroup,
  type GroupDraft,
  type KeyGroup,
} from './logic';
import { providerName, useGroupText } from './text';
import styles from './KeyGroupsPage.module.scss';

export type Section = 'who' | 'account' | 'models' | 'limit' | 'prompt';

interface GroupDetailProps {
  draft: GroupDraft;
  group: KeyGroup;
  known: string[];
  /** Providers whose accounts all have a problem. */
  failing: string[];
  catalog: Record<string, string[] | null> | null;
  keys: string[];
  usage: UsageView | null;
  apiBase: string;
  saving: boolean;
  /** Why a key cannot be made now, or null. */
  keyBlocked: string | null;
  open: Section | null;
  onOpen: (section: Section | null) => void;
  onChange: (draft: GroupDraft) => void;
  onRemove: () => void;
  onNewKey: () => void;
}

function Row({
  title,
  text,
  open,
  onToggle,
  children,
}: {
  title: string;
  text: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { t } = useGroupText();
  return (
    <section className={styles.setting}>
      <div className={styles.settingHead}>
        <h3>{title}</h3>
        <p>{text}</p>
        <Button
          variant="secondary"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${title}: ${t(open ? 'key_groups.close' : 'key_groups.edit')}`}
        >
          {t(open ? 'key_groups.close' : 'key_groups.edit')}
        </Button>
      </div>
      {open && children}
    </section>
  );
}

/** Name and prefix. The prefix is applied when the field is left: limits follow it. */
function WhoEditor({
  draft,
  group,
  saving,
  onChange,
  onRemove,
}: Pick<GroupDetailProps, 'draft' | 'group' | 'saving' | 'onChange' | 'onRemove'>) {
  const { t } = useGroupText();
  const [prefix, setText] = useState(group.prefix);
  const clash = samePrefix(draft, group.uid, prefix);
  const commit = () => {
    if (!prefix.trim() || clash) setText(group.prefix);
    else if (prefix.trim() !== group.prefix.trim()) onChange(setPrefix(draft, group.uid, prefix));
  };
  return (
    <div className={styles.editor}>
      <div className={styles.row}>
        <label className={styles.field}>
          <span>{t('key_groups.name')}</span>
          <input
            className="input"
            value={group.name ?? ''}
            placeholder={group.prefix}
            disabled={saving}
            onChange={(event) =>
              onChange(updateGroup(draft, group.uid, (g) => ({ ...g, name: event.target.value })))
            }
          />
        </label>
        <label className={styles.field}>
          <span>{t('key_groups.prefix')}</span>
          <input
            className="input"
            value={prefix}
            spellCheck={false}
            autoComplete="off"
            disabled={saving}
            aria-invalid={Boolean(clash)}
            onChange={(event) => setText(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => event.key === 'Enter' && commit()}
          />
        </label>
      </div>
      {clash ? (
        <p className={styles.error}>{t('key_groups.prefix_taken', { name: groupTitle(clash) })}</p>
      ) : (
        <p className={styles.muted}>{t('key_groups.prefix_hint')}</p>
      )}
      <div>
        <Button variant="danger" size="sm" onClick={onRemove} disabled={saving}>
          {t('key_groups.remove')}
        </Button>
      </div>
    </div>
  );
}

function TryModel({ group, catalog }: Pick<GroupDetailProps, 'group' | 'catalog'>) {
  const { t, percent } = useGroupText();
  const [asked, setAsked] = useState('');
  const result = checkModel(group, asked, catalog);
  let text = t('key_groups.try_hint');
  if (result?.kind === 'alias') {
    text = t('key_groups.try_alias', {
      models:
        result.targets
          .map(({ model, share }) =>
            result.targets.length > 1 && share !== null ? `${model} (${percent(share * 100)})` : model
          )
          .join(', ') || '—',
    });
  } else if (result?.kind === 'works') {
    text = t(result.hidden ? 'key_groups.try_hidden' : 'key_groups.try_works');
  } else if (result?.kind === 'unlisted') {
    text = t('key_groups.try_unlisted');
  } else if (result?.kind === 'denied') {
    text = t('key_groups.try_denied', { names: result.names.join(', ') || '—' });
  }
  return (
    <section className={styles.part}>
      <label className={styles.partTitle} htmlFor="key-groups-try">
        {t('key_groups.try_title')}
      </label>
      <input
        id="key-groups-try"
        className={`input ${styles.tryInput}`}
        value={asked}
        placeholder="gpt-6.2-sol"
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => setAsked(event.target.value)}
      />
      <p
        role="status"
        className={
          result?.kind === 'denied' ? styles.error : result ? styles.strong : styles.muted
        }
      >
        {text}
      </p>
    </section>
  );
}

function Keys({
  keys,
  usage,
  apiBase,
  keyBlocked,
  onNewKey,
}: Pick<GroupDetailProps, 'keys' | 'usage' | 'apiBase' | 'keyBlocked' | 'onNewKey'>) {
  const { t, percent, compact } = useGroupText();
  const names = readApiKeyNames(apiBase);
  return (
    <section className={styles.part}>
      <div className={styles.partHead}>
        <h3 className={styles.partTitle}>{t('key_groups.keys')}</h3>
        <Button variant="secondary" onClick={onNewKey} disabled={keyBlocked !== null}>
          {t('key_groups.new_key')}
        </Button>
      </div>
      {keyBlocked !== null && <p className={styles.muted}>{keyBlocked}</p>}
      {keys.length === 0 ? (
        <p className={styles.muted}>{t('key_groups.no_keys')}</p>
      ) : (
        <ul className={styles.keys}>
          {keys.map((key) => {
            const id = keyUsageId(key);
            const name = names[apiKeyNameFingerprint(apiBase, key)];
            const used = usage?.keys.find((k) => k.id === id);
            const tight = usage ? tightestLimit(usage.limits, id) : null;
            const amount = tight?.state.kind === 'quota' ? percent : compact;
            return (
              <li key={key}>
                <span className={styles.keyName}>
                  {name && <strong>{name}</strong>}
                  <span className={name ? styles.muted : undefined}>{maskKey(key)}</span>
                </span>
                {tight ? (
                  <span className={styles.bar} aria-hidden="true">
                    <span
                      className={tight.entry.percent >= 85 ? styles.barHigh : undefined}
                      style={{ width: `${Math.min(Math.max(tight.entry.percent, 0), 100)}%` }}
                    />
                  </span>
                ) : (
                  <span className={styles.grow} />
                )}
                <span className={styles.keyUsed}>
                  {tight && (tight.state.models?.length ?? 0) > 0 && (
                    <span className={styles.muted}>{tight.state.models?.join(', ')} </span>
                  )}
                  {tight
                    ? t('key_usage.used_of', {
                        used: amount(tight.entry.used),
                        limit: amount(tight.state.limit),
                      })
                    : used
                      ? t('key_groups.tokens_week', { tokens: compact(used.week.counted) })
                      : '–'}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function GroupDetail(props: GroupDetailProps) {
  const { draft, group, known, failing, saving, open, onOpen, onChange } = props;
  const text = useGroupText();
  const { t } = text;
  const toggle = (section: Section) => () => onOpen(open === section ? null : section);
  const providers = groupProviders(group);
  const missing = providers.filter((p) => !known.includes(p));
  const bad = providers.filter((p) => failing.includes(p));
  const editor = { draft, group, disabled: saving, onChange };
  const prompt = promptState(draft, group);

  return (
    <div className={styles.detail}>
      <div className={styles.summary}>
        <h2>{groupTitle(group)}</h2>
        <p className={styles.sentence}>
          <strong>{group.prefix || '…'}</strong> {text.sentence(group)} {text.limits(draft, group)}
        </p>
      </div>

      {brokenGroups(draft).has(group.uid) && (
        <div className={styles.note} role="alert">
          <IconAlertTriangle size={18} aria-hidden="true" />
          <p>{t('key_groups.incomplete')}</p>
        </div>
      )}
      {hidesModels(group) && (
        <div className={styles.note} role="note">
          <IconAlertTriangle size={18} aria-hidden="true" />
          <p>{t('key_groups.leak')}</p>
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() =>
              onChange(updateGroup(draft, group.uid, (g) => ({ ...g, access: 'aliases' })))
            }
          >
            {t('key_groups.leak_fix')}
          </Button>
        </div>
      )}
      {(missing.length > 0 || bad.length > 0) && (
        <div className={styles.note} role="note">
          <IconAlertTriangle size={18} aria-hidden="true" />
          <p>
            {missing.length > 0 &&
              t('key_groups.missing_account', { providers: missing.map(providerName).join(', ') })}{' '}
            {bad.length > 0 &&
              t('key_groups.failing_account', { providers: bad.map(providerName).join(', ') })}
          </p>
          <Link to="/auth-files">{t('nav.auth_files')}</Link>
        </div>
      )}

      <div>
        <Row
          title={t('key_groups.who')}
          text={t('key_groups.starts_with', { prefix: group.prefix || '…' })}
          open={open === 'who'}
          onToggle={toggle('who')}
        >
          <WhoEditor {...props} />
        </Row>
        <Row
          title={t('key_groups.account')}
          text={text.providers(group) || '—'}
          open={open === 'account'}
          onToggle={toggle('account')}
        >
          <ProvidersEditor {...editor} known={known} />
        </Row>
        <Row
          title={t('key_groups.models')}
          text={text.models(group)}
          open={open === 'models'}
          onToggle={toggle('models')}
        >
          <ModelsEditor {...editor} />
        </Row>
        <Row
          title={t('key_groups.limit')}
          text={text.limits(draft, group)}
          open={open === 'limit'}
          onToggle={toggle('limit')}
        >
          <LimitEditor {...editor} catalog={props.catalog} />
        </Row>
        <Row
          title={t('key_groups.prompt')}
          text={t(`key_groups.prompt_is_${prompt}`, { count: draft.promptLog.days })}
          open={open === 'prompt'}
          onToggle={toggle('prompt')}
        >
          <PromptEditor {...editor} />
        </Row>
      </div>

      <TryModel group={group} catalog={props.catalog} />
      <Keys {...props} />
    </div>
  );
}
