/** Plain sentences about a group, shared by the list, the wizard and the map. */
import { useTranslation } from 'react-i18next';
import { visibleModels, type KeyRoute } from '@/features/keyRouting/logic';
import type { KeyLimit } from '@/features/keyUsage/logic';
import { groupProviders, hidesModels, limitUnit, otherLimits, ownLimits, type GroupDraft } from './logic';

const NAMES: Record<string, string> = {
  codex: 'Codex',
  claude: 'Claude',
  vertex: 'Vertex',
  gemini: 'Gemini',
  openai: 'OpenAI',
};
export const providerName = (provider: string) => NAMES[provider] ?? provider;

const MAX_NAMES = 4;

export function useGroupText() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const list = (items: string[]) => items.join(', ');
  const percent = (value: number) =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
      value / 100
    );
  const compact = (value: number) =>
    new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const providers = (group: KeyRoute) => list(groupProviders(group).map(providerName));
  const names = (models: string[]) =>
    models.length > MAX_NAMES
      ? t('key_groups.names_more', {
          names: models.slice(0, MAX_NAMES - 1).join(', '),
          count: models.length - MAX_NAMES + 1,
        })
      : list(models);

  const limitAmount = (limit: KeyLimit) => {
    const unit = limitUnit(limit);
    if (unit !== 'quota') {
      return t(`key_groups.amount_${unit}`, { tokens: compact(limit.tokens || 0) });
    }
    return t('key_groups.amount_quota', {
      percent: percent(limit.quotaPercent || 0),
      providers: list(limit.providers.map(providerName)),
    });
  };

  const limitLine = (limit: KeyLimit) =>
    limit.models.length > 0
      ? t(limit.scope === 'shared' ? 'key_groups.limit_model_shared' : 'key_groups.limit_model_each', {
          amount: limitAmount(limit),
          models: names(limit.models),
        })
      : t(limit.scope === 'shared' ? 'key_groups.limit_shared' : 'key_groups.limit_each', {
          amount: limitAmount(limit),
        });

  /** What the keys may use, without naming the keys. */
  const models = (group: KeyRoute) => {
    const visible = visibleModels(group);
    if (hidesModels(group)) return t('key_groups.models_hidden', { names: names(visible) });
    if ((group.access ?? 'all') === 'all') {
      return t('key_groups.models_all', { providers: providers(group) || '—' });
    }
    return visible.length === 0 ? t('key_groups.models_none') : names(visible);
  };

  /** What follows the prefix in the group's sentence. */
  const sentence = (group: KeyRoute) => {
    const visible = visibleModels(group);
    if (groupProviders(group).length === 0) return t('key_groups.say_none');
    if (hidesModels(group)) {
      return t('key_groups.say_hidden', { names: names(visible), providers: providers(group) });
    }
    if ((group.access ?? 'all') === 'all') {
      return t('key_groups.say_all', { providers: providers(group) });
    }
    return visible.length === 0
      ? t('key_groups.say_none')
      : t('key_groups.say_only', { names: names(visible) });
  };

  const limits = (draft: GroupDraft, group: KeyRoute) => {
    const own = ownLimits(draft, group).map(({ limit }) => limitLine(limit));
    const others = otherLimits(draft, group).map((limit) => limit.name);
    if (others.length > 0) own.push(t('key_groups.also_limits', { names: list(others) }));
    return own.length > 0 ? own.join(' ') : t('key_groups.no_limit');
  };

  return { t, locale, percent, compact, providers, models, sentence, limits };
}
