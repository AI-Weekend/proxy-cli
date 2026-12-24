/** The editors of one group. The detail view opens them one at a time, the wizard in steps. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { IconPlus, IconTrash2, IconX } from '@/components/ui/icons';
import { ModelPicker } from '@/features/keyRouting/ModelPicker';
import {
  KEY_ACCESS,
  normalizeProvider,
  targetKey,
  targetShare,
  validateRoutes,
  type AllowedModel,
  type KeyAccess,
  type KeyModel,
  type KeyTarget,
} from '@/features/keyRouting/logic';
import { NumberField } from '@/features/keyUsage/fields';
import { limitModelId, validateLimits, type KeyLimit } from '@/features/keyUsage/logic';
import {
  addLimit,
  groupProviders,
  limitModels,
  limitUnit,
  limitUnits,
  nextLimitModel,
  otherLimits,
  ownLimits,
  promptState,
  setLimitModels,
  setLimitUnit,
  setPromptLogged,
  setProviders,
  updateGroup,
  type GroupDraft,
  type KeyGroup,
  type LimitModel,
  type LimitUnit,
} from './logic';
import { providerName, useGroupText } from './text';
import styles from './KeyGroupsPage.module.scss';

export interface EditorProps {
  draft: GroupDraft;
  group: KeyGroup;
  disabled: boolean;
  onChange: (draft: GroupDraft) => void;
}

function OptionButton({
  on,
  label,
  hint,
  disabled,
  onClick,
}: {
  on: boolean;
  label: string;
  hint?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.option} ${on ? styles.optionOn : ''}`}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
    >
      <span>{label}</span>
      {hint && <span className={styles.optionHint}>{hint}</span>}
    </button>
  );
}

export function ProvidersEditor({
  draft,
  group,
  disabled,
  onChange,
  known,
}: EditorProps & { known: string[] }) {
  const { t } = useTranslation();
  const chosen = groupProviders(group);
  const options = Array.from(new Set([...known, ...chosen]));
  return (
    <div className={styles.editor}>
      <div className={styles.options} role="group" aria-label={t('key_groups.account')}>
        {options.map((provider) => {
          const on = chosen.includes(provider);
          return (
            <OptionButton
              key={provider}
              on={on}
              label={providerName(provider)}
              hint={known.includes(provider) ? undefined : t('key_groups.no_account')}
              disabled={disabled}
              onClick={() =>
                onChange(
                  setProviders(
                    draft,
                    group.uid,
                    on ? chosen.filter((p) => p !== provider) : [...chosen, provider]
                  )
                )
              }
            />
          );
        })}
      </div>
      {options.length === 0 && <p className={styles.muted}>{t('key_routing.no_known_providers')}</p>}
      <p className={chosen.length === 0 ? styles.error : styles.muted}>
        {t(chosen.length === 0 ? 'key_groups.pick_account' : 'key_groups.account_hint')}
      </p>
    </div>
  );
}

function ManualModel({
  providers,
  disabled,
  onAdd,
}: {
  providers: string[];
  disabled: boolean;
  onAdd: (model: AllowedModel) => void;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState('');
  const [model, setModel] = useState('');
  const provider = providers.includes(picked) ? picked : (providers[0] ?? '');
  const add = () => {
    if (!provider || !model.trim()) return;
    onAdd({ provider, model: model.trim() });
    setModel('');
  };
  return (
    <div className={styles.manual}>
      {providers.length > 1 && (
        <Select
          value={provider}
          options={providers.map((p) => ({ value: p, label: providerName(p) }))}
          onChange={setPicked}
          ariaLabel={t('key_routing.target_provider')}
          disabled={disabled}
          fullWidth={false}
        />
      )}
      <input
        className="input"
        value={model}
        placeholder={t('key_groups.type_model')}
        aria-label={t('key_groups.type_model')}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        onChange={(event) => setModel(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          add();
        }}
      />
      <Button variant="secondary" onClick={add} disabled={disabled || !model.trim() || !provider}>
        {t('key_routing.add_provider')}
      </Button>
    </div>
  );
}

export function ModelsEditor({ draft, group, disabled, onChange }: EditorProps) {
  const { t, percent } = useGroupText();
  /** 'allowed', or the index of the alias whose models are being picked. */
  const [picking, setPicking] = useState<'allowed' | number | null>(null);
  const providers = groupProviders(group);
  const access: KeyAccess = group.access ?? 'all';
  const allowed = group.allowed ?? [];
  const issues = validateRoutes([group]).filter((i) => i.code !== 'empty_prefix');

  const update = (change: Partial<KeyGroup>) =>
    onChange(updateGroup(draft, group.uid, (g) => ({ ...g, ...change })));
  const updateModel = (at: number, change: Partial<KeyModel>) =>
    update({ models: group.models.map((m, i) => (i === at ? { ...m, ...change } : m)) });
  const updateTarget = (at: number, target: number, change: Partial<KeyTarget>) =>
    updateModel(at, {
      targets: group.models[at].targets.map((x, i) => (i === target ? { ...x, ...change } : x)),
    });
  const addAlias = () =>
    update({ models: [...group.models, { alias: '', rewriteResponseModel: true, targets: [] }] });
  const setAccess = (next: KeyAccess) =>
    update({
      access: next,
      ...(next === 'aliases' && group.models.length === 0
        ? { models: [{ alias: '', rewriteResponseModel: true, targets: [] }] }
        : {}),
    });
  const addAllowed = (model: AllowedModel) => {
    if (!allowed.some((m) => targetKey(m) === targetKey(model))) {
      update({ allowed: [...allowed, model] });
    }
  };

  return (
    <div className={styles.editor}>
      <div className={styles.modes} role="group" aria-label={t('key_groups.models')}>
        {KEY_ACCESS.map((mode) => (
          <OptionButton
            key={mode}
            on={access === mode}
            label={t(`key_groups.mode_${mode}`)}
            hint={t(`key_groups.mode_${mode}_hint`)}
            disabled={disabled}
            onClick={() => setAccess(mode)}
          />
        ))}
      </div>

      {access === 'selected' && (
        <div className={styles.block}>
          <h4 className={styles.blockTitle}>{t('key_groups.allowed_title')}</h4>
          {allowed.length > 0 && (
            <ul className={styles.tags}>
              {allowed.map((m, index) => (
                <li key={targetKey(m)} className={styles.tag}>
                  <span>
                    {m.model}
                    {providers.length > 1 && (
                      <span className={styles.muted}> {providerName(normalizeProvider(m.provider))}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className={styles.iconButton}
                    disabled={disabled}
                    aria-label={t('key_routing.allowed_remove', { model: m.model })}
                    onClick={() => update({ allowed: allowed.filter((_, i) => i !== index) })}
                  >
                    <IconX size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.row}>
            <Button
              variant="secondary"
              onClick={() => setPicking('allowed')}
              disabled={disabled || providers.length === 0}
            >
              {t('key_groups.pick_allowed')}
            </Button>
            <ManualModel providers={providers} disabled={disabled} onAdd={addAllowed} />
          </div>
        </div>
      )}

      <div className={styles.block}>
        <h4 className={styles.blockTitle}>{t('key_groups.alias_title')}</h4>
        <p className={styles.muted}>{t('key_groups.alias_hint')}</p>
        {group.models.map((m, at) => (
          <div key={at} className={styles.alias}>
            <div className={styles.aliasHead}>
              <label className={styles.field}>
                <span>{t('key_groups.alias_name')}</span>
                <input
                  className="input"
                  value={m.alias}
                  placeholder="claude-sonnet-5-5"
                  spellCheck={false}
                  autoComplete="off"
                  disabled={disabled}
                  onChange={(event) => updateModel(at, { alias: event.target.value })}
                />
              </label>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                aria-label={t('key_routing.remove_model', { alias: m.alias || at + 1 })}
                onClick={() => update({ models: group.models.filter((_, i) => i !== at) })}
              >
                <IconTrash2 size={16} />
              </Button>
            </div>
            <div className={styles.field}>
              <span>{t('key_groups.alias_targets')}</span>
              {m.targets.map((target, i) => {
                const share = targetShare(m.targets, i);
                return (
                  <div key={i} className={styles.target}>
                    <span className={styles.targetName}>
                      {target.model || '—'}{' '}
                      <span className={styles.muted}>{providerName(target.provider)}</span>
                    </span>
                    {m.targets.length > 1 && (
                      <label className={styles.weight}>
                        <span>{t('key_groups.share')}</span>
                        <input
                          className="input"
                          type="number"
                          min={1}
                          step={1}
                          value={Number.isNaN(target.weight) ? '' : target.weight}
                          disabled={disabled}
                          onChange={(event) =>
                            updateTarget(at, i, {
                              weight:
                                event.target.value === '' ? NaN : Number(event.target.value),
                            })
                          }
                        />
                        <span className={styles.shareValue}>
                          {share === null ? '—' : percent(share * 100)}
                        </span>
                      </label>
                    )}
                    <button
                      type="button"
                      className={styles.iconButton}
                      disabled={disabled}
                      aria-label={t('key_routing.allowed_remove', { model: target.model })}
                      onClick={() =>
                        updateModel(at, { targets: m.targets.filter((_, x) => x !== i) })
                      }
                    >
                      <IconX size={14} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
              {m.targets.length > 1 && (
                <p className={styles.muted}>{t('key_groups.share_hint')}</p>
              )}
            </div>
            <div className={styles.row}>
              <Button
                variant="secondary"
                onClick={() => setPicking(at)}
                disabled={disabled || providers.length === 0}
              >
                {t('key_groups.pick_target')}
              </Button>
              <ManualModel
                providers={providers}
                disabled={disabled}
                onAdd={(model) => {
                  if (!m.targets.some((x) => targetKey(x) === targetKey(model))) {
                    updateModel(at, { targets: [...m.targets, { ...model, weight: 1 }] });
                  }
                }}
              />
            </div>
            <div className={styles.switch}>
              <ToggleSwitch
                checked={m.rewriteResponseModel}
                disabled={disabled}
                label={t('key_groups.hide_real')}
                onChange={(rewriteResponseModel) => updateModel(at, { rewriteResponseModel })}
              />
            </div>
          </div>
        ))}
        <div>
          <Button variant="secondary" size="sm" onClick={addAlias} disabled={disabled}>
            <IconPlus size={14} aria-hidden="true" /> {t('key_groups.add_alias')}
          </Button>
        </div>
      </div>

      {issues.length > 0 && (
        <ul className={styles.errors}>
          {Array.from(new Set(issues.map((i) => t(`key_groups.issue_${i.code}`)))).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}

      {picking !== null && (picking === 'allowed' || group.models[picking]) && (
        <ModelPicker
          title={t(picking === 'allowed' ? 'key_groups.pick_allowed' : 'key_groups.pick_target')}
          hint={t(picking === 'allowed' ? 'key_routing.allowed_pick_hint' : 'key_routing.pick_hint')}
          providers={providers}
          targets={
            picking === 'allowed'
              ? allowed.map((m) => ({ ...m, weight: 1 }))
              : group.models[picking].targets
          }
          onApply={(targets) =>
            picking === 'allowed'
              ? update({ allowed: targets.map(({ provider, model }) => ({ provider, model })) })
              : updateModel(picking, { targets })
          }
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

const MILLION = 1_000_000;

/** Which models a limit is about: all of the group's together, or the chosen ones. */
function LimitModels({
  limit,
  index,
  group,
  options,
  disabled,
  onChange,
}: {
  limit: KeyLimit;
  index: number;
  group: KeyGroup;
  options: LimitModel[];
  disabled: boolean;
  onChange: (limit: KeyLimit) => void;
}) {
  const { t } = useTranslation();
  const chosen = limit.models.map(
    (id): LimitModel =>
      options.find((m) => m.id === limitModelId(id)) ?? {
        provider: '',
        id: limitModelId(id),
        model: id,
        aliases: [],
      }
  );
  const left = options.filter((m) => !chosen.some((c) => c.id === m.id));
  // Without a restriction a model may run although no list names it.
  const gone = (group.access ?? 'all') === 'all' ? [] : chosen.filter((m) => !m.provider);
  const label = (m: LimitModel) => (m.aliases.length > 0 ? `${m.model} (${m.aliases.join(', ')})` : m.model);
  return (
    <div className={styles.field} role="group" aria-labelledby={`limit-models-${index}`}>
      <span id={`limit-models-${index}`}>{t('key_groups.limit_models')}</span>
      <div className={styles.row}>
        {chosen.length === 0 && <span className={styles.strong}>{t('key_groups.limit_all_models')}</span>}
        {chosen.length > 0 && (
          <ul className={styles.tags}>
            {chosen.map((m, at) => (
              <li key={at} className={styles.tag}>
                <span>{label(m) || '—'}</span>
                <button
                  type="button"
                  className={styles.iconButton}
                  disabled={disabled}
                  aria-label={t('key_routing.allowed_remove', { model: m.model })}
                  onClick={() =>
                    onChange(setLimitModels(limit, group, chosen.filter((_, i) => i !== at)))
                  }
                >
                  <IconX size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {left.length > 0 && (
          <Select
            value=""
            options={left.map((m) => ({ value: m.id, label: label(m) }))}
            onChange={(id) =>
              onChange(setLimitModels(limit, group, [...chosen, ...left.filter((m) => m.id === id)]))
            }
            placeholder={t(
              chosen.length === 0 ? 'key_groups.limit_pick_model' : 'key_groups.limit_add_model'
            )}
            ariaLabel={t('key_groups.limit_pick_model')}
            disabled={disabled}
            fullWidth={false}
          />
        )}
      </div>
      {chosen.length > 1 && <p className={styles.muted}>{t('key_groups.limit_models_together')}</p>}
      {gone.length > 0 && (
        <p className={styles.error}>
          {t('key_groups.limit_model_gone', { models: gone.map((m) => m.model).join(', ') })}
        </p>
      )}
    </div>
  );
}

export function LimitEditor({
  draft,
  group,
  disabled,
  onChange,
  catalog,
}: EditorProps & { catalog: Record<string, string[] | null> | null }) {
  const { t } = useTranslation();
  const models = limitModels(group, catalog);
  const nextModel = nextLimitModel(draft, group, models);
  const own = ownLimits(draft, group);
  const others = otherLimits(draft, group);
  const issues = validateLimits(draft.limits);
  const update = (index: number, limit: KeyLimit) =>
    onChange({ ...draft, limits: draft.limits.map((l, i) => (i === index ? limit : l)) });
  const add = (scope: 'each' | 'shared') =>
    onChange(addLimit(draft, group.uid, scope, t(`key_groups.name_${scope}`)));

  return (
    <div className={styles.editor}>
      {own.map(({ limit, index }) => {
        const unit = limitUnit(limit);
        const codes = Array.from(
          new Set(issues.filter((i) => i.index === index).map((i) => i.code))
        );
        return (
          <div key={index} className={styles.limit}>
            <div className={styles.limitHead}>
              <strong>
                {t(limit.scope === 'shared' ? 'key_groups.scope_shared' : 'key_groups.scope_each')}
              </strong>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                aria-label={t('key_usage.remove_limit', { limit: limit.name })}
                onClick={() =>
                  onChange({ ...draft, limits: draft.limits.filter((_, i) => i !== index) })
                }
              >
                <IconTrash2 size={16} />
              </Button>
            </div>
            <div className={styles.row}>
              <NumberField
                key={unit === 'quota' ? 'quota' : 'tokens'}
                label={t(unit === 'quota' ? 'key_groups.percent' : 'key_groups.millions')}
                value={unit === 'quota' ? limit.quotaPercent : limit.tokens / MILLION}
                min={0}
                max={unit === 'quota' ? 100 : undefined}
                step="any"
                invalid={codes.some((c) => c === 'bad_amount' || c === 'one_amount')}
                disabled={disabled}
                onChange={(value) =>
                  update(
                    index,
                    unit === 'quota'
                      ? { ...limit, quotaPercent: value }
                      : { ...limit, tokens: Math.round(value * MILLION) }
                  )
                }
              />
              <div className={styles.field}>
                <span id={`limit-unit-${index}`}>{t('key_groups.unit')}</span>
                <Select
                  value={unit}
                  options={limitUnits(group, limit).map((value) => ({
                    value,
                    label: t(`key_groups.unit_${value}`),
                  }))}
                  onChange={(value) =>
                    update(index, setLimitUnit(limit, group, value as LimitUnit))
                  }
                  ariaLabelledBy={`limit-unit-${index}`}
                  disabled={disabled}
                  fullWidth={false}
                />
              </div>
            </div>
            <LimitModels
              limit={limit}
              index={index}
              group={group}
              options={models}
              disabled={disabled}
              onChange={(next) => update(index, next)}
            />
            {limit.providers.length > 0 && groupProviders(group).length > 1 && (
              <p className={styles.muted}>
                {t('key_groups.limit_counts', {
                  providers: limit.providers.map(providerName).join(', '),
                })}
              </p>
            )}
            {codes.length > 0 && (
              <ul className={styles.errors}>
                {codes.map((code) => (
                  <li key={code}>{t(`key_usage.issue_${code}`)}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      <div className={styles.row}>
        {(['each', 'shared'] as const).map((scope) => (
          <Button
            key={scope}
            variant="secondary"
            onClick={() => add(scope)}
            disabled={disabled || !group.prefix.trim() || groupProviders(group).length === 0}
          >
            <IconPlus size={14} aria-hidden="true" /> {t(`key_groups.add_${scope}`)}
          </Button>
        ))}
        {nextModel && (
          <Button
            variant="secondary"
            onClick={() => onChange(addLimit(draft, group.uid, 'each', nextModel.id, nextModel))}
            disabled={disabled || !group.prefix.trim()}
          >
            <IconPlus size={14} aria-hidden="true" /> {t('key_groups.add_model')}
          </Button>
        )}
      </div>
      <p className={styles.muted}>{t('key_groups.limit_hint')}</p>
      {own.some(({ limit }) => limit.models.length > 0) && (
        <p className={styles.muted}>{t('key_groups.limit_model_hint')}</p>
      )}
      {others.length > 0 && (
        <p className={styles.muted}>
          {t('key_groups.other_limits', { names: others.map((l) => l.name).join(', ') })}
        </p>
      )}
    </div>
  );
}

export function PromptEditor({ draft, group, disabled, onChange }: EditorProps) {
  const { t } = useTranslation();
  const state = promptState(draft, group);
  return (
    <div className={styles.editor}>
      <ToggleSwitch
        checked={state === 'on' || state === 'wider'}
        disabled={disabled || state === 'wider' || !group.prefix.trim()}
        label={t('key_groups.prompt_switch', { count: draft.promptLog.days })}
        onChange={(on) => onChange(setPromptLogged(draft, group, on))}
      />
      <p className={styles.muted}>{t('key_groups.prompt_hint')}</p>
      {(state === 'wider' || state === 'some') && (
        <p className={styles.muted}>{t(`key_groups.prompt_${state}`)}</p>
      )}
    </div>
  );
}
