/**
 * Key groups: one key-router rule together with the limits and the prompt log entry that belong
 * to its prefix, so one page answers "who may use what, and how much".
 *
 * Nothing new is stored: a group is a rule (plus its display name), its own limits are the ones
 * whose only key entry is the group's prefix. Every change works on a draft of the three saved
 * values; validation stays with keyRouting/logic and keyUsage/logic.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  isChatModel,
  normalizeProvider,
  matchRoute,
  targetShare,
  validateRoutes,
  visibleModels,
  type KeyRoute,
} from '@/features/keyRouting/logic';
import {
  limitModelId,
  newLimit,
  QUOTA_PROVIDERS,
  validateLimits,
  validatePromptLog,
  type KeyLimit,
  type LimitEntry,
  type LimitState,
  type PromptLogConfig,
} from '@/features/keyUsage/logic';

export interface KeyGroup extends KeyRoute {
  /** Identity on the page; never saved. */
  uid: number;
}

export interface GroupDraft {
  groups: KeyGroup[];
  limits: KeyLimit[];
  promptLog: PromptLogConfig;
}

export const groupTitle = (group: KeyRoute) => group.name?.trim() || group.prefix.trim() || '—';

export const groupProviders = (group: KeyRoute) =>
  Array.from(new Set(group.providers.map(normalizeProvider).filter(Boolean)));

const findGroup = (draft: GroupDraft, uid: number) => draft.groups.find((g) => g.uid === uid);

/** Aliases hide the other models from the list, but a name typed by hand still works. */
export const hidesModels = (group: KeyRoute) =>
  (group.access ?? 'all') === 'all' && group.models.length > 0;

export const updateGroup = (
  draft: GroupDraft,
  uid: number,
  change: (group: KeyGroup) => KeyGroup
): GroupDraft => ({
  ...draft,
  groups: draft.groups.map((g) => (g.uid === uid ? change(g) : g)),
});

/**
 * The first matching prefix wins, so a longer prefix has to stand before the shorter one that
 * would take its keys. Moves this group up when needed; the others keep their order.
 */
export function placeGroup(groups: KeyGroup[], uid: number): KeyGroup[] {
  const at = groups.findIndex((g) => g.uid === uid);
  const prefix = groups[at]?.prefix.trim();
  if (!prefix) return groups;
  const by = groups.slice(0, at).findIndex((g) => {
    const other = g.prefix.trim();
    return other !== '' && other !== prefix && prefix.startsWith(other);
  });
  if (by < 0) return groups;
  const rest = groups.filter((g) => g.uid !== uid);
  return [...rest.slice(0, by), groups[at], ...rest.slice(by)];
}

/** Another group with the very same prefix: its keys could never tell the two apart. */
export const samePrefix = (draft: GroupDraft, uid: number, prefix: string) =>
  draft.groups.find((g) => g.uid !== uid && prefix.trim() !== '' && g.prefix.trim() === prefix.trim());

const replaceEntry = (entries: string[], from: string, to: string) =>
  entries.map((entry) => (entry.trim() === from ? to : entry));

/**
 * Changes the prefix; limits and prompt log that name the old one follow. An empty prefix and
 * one that another group has are refused: the draft would merge the two groups' limits.
 */
export function setPrefix(draft: GroupDraft, uid: number, value: string): GroupDraft {
  const group = findGroup(draft, uid);
  const to = value.trim();
  if (!group || !to || samePrefix(draft, uid, to)) return draft;
  const from = group.prefix.trim();
  const next = updateGroup(draft, uid, (g) => ({ ...g, prefix: to }));
  const groups = placeGroup(next.groups, uid);
  if (!from || samePrefix(draft, uid, from)) return { ...next, groups };
  return {
    groups,
    limits: draft.limits.map((l) => ({ ...l, keys: replaceEntry(l.keys, from, to) })),
    promptLog: { ...draft.promptLog, keys: replaceEntry(draft.promptLog.keys, from, to) },
  };
}

/** Limits that cover exactly this group. The page edits these; the index is the one in the draft. */
export function ownLimits(draft: GroupDraft, group: KeyRoute): { limit: KeyLimit; index: number }[] {
  const prefix = group.prefix.trim();
  if (!prefix) return [];
  return draft.limits
    .map((limit, index) => ({ limit, index }))
    .filter(({ limit }) => limit.keys.length === 1 && limit.keys[0].trim() === prefix);
}

/** Limits that also bind keys of this group but are not its own (several groups, single keys). */
export function otherLimits(draft: GroupDraft, group: KeyRoute): KeyLimit[] {
  const prefix = group.prefix.trim();
  if (!prefix) return [];
  const own = new Set(ownLimits(draft, group).map(({ index }) => index));
  return draft.limits.filter(
    (limit, index) =>
      !own.has(index) &&
      limit.keys.some((entry) => {
        const key = entry.trim();
        return key !== '' && (key.startsWith(prefix) || prefix.startsWith(key));
      })
  );
}

export function uniqueLimitName(limits: KeyLimit[], prefix: string, suffix: string): string {
  const base = `${prefix.trim().replace(/[-_\s]+$/, '') || 'limit'}-${suffix}`;
  const taken = new Set(limits.map((l) => l.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`.toLowerCase())) n += 1;
  return `${base}-${n}`;
}

const quotaProviders = (group: KeyRoute) =>
  groupProviders(group).filter((p) => QUOTA_PROVIDERS.includes(p));

export interface LimitModel {
  provider: string;
  /** limitModelId: what a limit saves. */
  id: string;
  model: string;
  /** Names the group's users call it by, where they differ. */
  aliases: string[];
}

/**
 * The models the group's keys can end up on, which is what a limit can be about: what runs behind
 * an alias, the picked models and, without a restriction, what the accounts list.
 */
export function limitModels(
  group: KeyRoute,
  catalog: Record<string, string[] | null> | null
): LimitModel[] {
  const found = new Map<string, LimitModel>();
  const add = (provider: string, model: string, alias?: string) => {
    const id = limitModelId(model);
    if (!id) return;
    const entry = found.get(id) ?? {
      provider: normalizeProvider(provider),
      id,
      model: model.trim(),
      aliases: [],
    };
    if (alias && !same(alias, model) && !entry.aliases.includes(alias)) entry.aliases.push(alias);
    found.set(id, entry);
  };
  group.models.forEach((m) => m.targets.forEach((x) => add(x.provider, x.model, m.alias.trim())));
  if (group.access === 'selected') (group.allowed ?? []).forEach((m) => add(m.provider, m.model));
  if ((group.access ?? 'all') === 'all') {
    groupProviders(group).forEach((p) => catalog?.[p]?.filter(isChatModel).forEach((model) => add(p, model)));
  }
  return Array.from(found.values());
}

/** The first model without an own limit: what a new model limit starts with. */
export const nextLimitModel = (draft: GroupDraft, group: KeyRoute, models: LimitModel[]) => {
  const taken = new Set(
    ownLimits(draft, group).flatMap(({ limit }) => limit.models.map(limitModelId))
  );
  return models.find((m) => !taken.has(m.id));
};

/**
 * Puts a limit on these models. A quota share is about the accounts they run on, so that another
 * account is not closed along with them.
 */
export function setLimitModels(limit: KeyLimit, group: KeyRoute, chosen: LimitModel[]): KeyLimit {
  const models = chosen.map((m) => m.id);
  if (limit.kind !== 'quota-percent') return { ...limit, models };
  const on = new Set(chosen.map((m) => m.provider));
  const quota = quotaProviders(group);
  const providers = quota.filter((p) => on.has(p));
  return { ...limit, models, providers: providers.length > 0 ? providers : quota };
}

/** A share of the weekly quota where the accounts report one, tokens per day elsewhere. */
export function addLimit(
  draft: GroupDraft,
  uid: number,
  scope: 'each' | 'shared',
  suffix: string,
  model?: LimitModel
): GroupDraft {
  const group = findGroup(draft, uid);
  if (!group) return draft;
  const quota = quotaProviders(group).filter((p) => !model || p === model.provider);
  const limit: KeyLimit = {
    ...newLimit(),
    name: uniqueLimitName(draft.limits, group.prefix, suffix),
    keys: [group.prefix.trim()],
    scope,
    models: model ? [model.id] : [],
    ...(quota.length > 0
      ? { providers: quota, kind: 'quota-percent' as const }
      : { kind: 'tokens' as const, window: 'daily' }),
  };
  return { ...draft, limits: [...draft.limits, limit] };
}

export type LimitUnit = 'quota' | 'daily' | 'weekly';

export const limitUnit = (limit: KeyLimit): LimitUnit => {
  if (limit.kind === 'quota-percent') return 'quota';
  return limit.window === 'daily' ? 'daily' : 'weekly';
};

/** The units a group's limit can have: a quota share only where an account reports a quota. */
export const limitUnits = (group: KeyRoute, limit: KeyLimit): LimitUnit[] =>
  quotaProviders(group).length > 0 || limit.kind === 'quota-percent'
    ? ['quota', 'daily', 'weekly']
    : ['daily', 'weekly'];

export function setLimitUnit(limit: KeyLimit, group: KeyRoute, unit: LimitUnit): KeyLimit {
  if (unit === limitUnit(limit)) return limit;
  if (unit === 'quota') {
    return {
      ...limit,
      kind: 'quota-percent',
      tokens: 0,
      window: 'weekly',
      providers: quotaProviders(group),
    };
  }
  return {
    ...limit,
    kind: 'tokens',
    quotaPercent: 0,
    window: unit,
    // A quota share names its accounts; tokens count everywhere unless they already did not.
    providers: limit.kind === 'quota-percent' ? [] : limit.providers,
  };
}

/**
 * Changes the group's providers. Models on a provider that is gone would make the plugin reject
 * the whole rule set, and a limit on it would never fill: both follow.
 */
export function setProviders(draft: GroupDraft, uid: number, providers: string[]): GroupDraft {
  const group = findGroup(draft, uid);
  if (!group) return draft;
  const allowed = new Set(providers.map(normalizeProvider));
  const keep = (x: { provider: string }) => allowed.has(normalizeProvider(x.provider));
  const changed: KeyGroup = {
    ...group,
    providers,
    models: group.models.map((m) => ({ ...m, targets: m.targets.filter(keep) })),
    ...(group.allowed ? { allowed: group.allowed.filter(keep) } : {}),
  };
  const own = new Set(ownLimits(draft, group).map(({ index }) => index));
  return {
    ...updateGroup(draft, uid, () => changed),
    limits: draft.limits.map((limit, index) => {
      if (!own.has(index)) return limit;
      if (limit.providers.length === 0 && limit.kind === 'tokens') return limit;
      const left = limit.providers.filter((p) => allowed.has(normalizeProvider(p)));
      return {
        ...limit,
        providers:
          left.length === 0 && limit.kind === 'quota-percent' ? quotaProviders(changed) : left,
      };
    }),
  };
}

/** Removes the group, its own limits and its entries in shared limits and the prompt log. */
export function removeGroup(draft: GroupDraft, uid: number): GroupDraft {
  const group = findGroup(draft, uid);
  if (!group) return draft;
  const groups = draft.groups.filter((g) => g.uid !== uid);
  const prefix = group.prefix.trim();
  if (!prefix || samePrefix(draft, uid, prefix)) return { ...draft, groups };
  const others = (entries: string[]) => entries.filter((entry) => entry.trim() !== prefix);
  return {
    groups,
    limits: draft.limits
      .map((l) => ({ ...l, keys: others(l.keys) }))
      .filter((l, i) => l.keys.length > 0 || draft.limits[i].keys.length === 0),
    promptLog: { ...draft.promptLog, keys: others(draft.promptLog.keys) },
  };
}

/**
 * on: the group's own entry stores its prompts. wider: a shorter prefix elsewhere does, so it
 * cannot be turned off here. some: only single keys of the group. off: nothing is stored.
 */
export type PromptState = 'on' | 'wider' | 'some' | 'off';

export function promptState(draft: GroupDraft, group: KeyRoute): PromptState {
  const prefix = group.prefix.trim();
  const entries = draft.promptLog.keys.map((k) => k.trim()).filter(Boolean);
  if (!prefix) return 'off';
  if (entries.includes(prefix)) return 'on';
  if (entries.some((entry) => prefix.startsWith(entry))) return 'wider';
  return entries.some((entry) => entry.startsWith(prefix)) ? 'some' : 'off';
}

export function setPromptLogged(draft: GroupDraft, group: KeyRoute, on: boolean): GroupDraft {
  const prefix = group.prefix.trim();
  if (!prefix) return draft;
  const rest = draft.promptLog.keys.filter((k) => k.trim() !== prefix);
  return { ...draft, promptLog: { ...draft.promptLog, keys: on ? [...rest, prefix] : rest } };
}

export const draftIssues = (draft: GroupDraft) => ({
  routes: validateRoutes(draft.groups),
  limits: validateLimits(draft.limits),
  promptLog: validatePromptLog(draft.promptLog),
});

/** Groups with something to fix, by uid. A limit of no single group is not counted. */
export function brokenGroups(draft: GroupDraft): Set<number> {
  const { routes, limits } = draftIssues(draft);
  const bad = new Set<number>();
  routes.forEach((issue) => {
    if (issue.index !== undefined) bad.add(draft.groups[issue.index].uid);
  });
  draft.groups.forEach((group) => {
    if (samePrefix(draft, group.uid, group.prefix)) bad.add(group.uid);
    const own = new Set(ownLimits(draft, group).map(({ index }) => index));
    if (limits.some((issue) => own.has(issue.index))) bad.add(group.uid);
  });
  return bad;
}

/** Keys the draft sends to this group (the first matching rule decides). */
export const groupKeys = (groups: KeyGroup[], uid: number, keys: string[]) =>
  keys.filter((key) => groups[matchRoute(groups, key)]?.uid === uid);

/* What happens to a model name: the plugin's aliasFor and providersFor (access.go). */

const plainModel = (name: string) => {
  const plain = name.trim().replace(/^models\//, '');
  const open = plain.lastIndexOf('(');
  return open > 0 && plain.endsWith(')') ? plain.slice(0, open) : plain;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type ModelCheck =
  | { kind: 'alias'; targets: { model: string; share: number | null }[] }
  | { kind: 'works'; hidden: boolean }
  /** Not refused here, but no account lists it (or the lists could not be read). */
  | { kind: 'unlisted' }
  | { kind: 'denied'; names: string[] };

export function checkModel(
  group: KeyRoute,
  asked: string,
  catalog: Record<string, string[] | null> | null
): ModelCheck | null {
  if (!asked.trim()) return null;
  const alias = group.models.find((m) => same(m.alias, asked));
  if (alias) {
    return {
      kind: 'alias',
      targets: alias.targets.map((t, i) => ({
        model: t.model,
        share: targetShare(alias.targets, i),
      })),
    };
  }
  const name = plainModel(asked);
  if ((group.access ?? 'all') === 'all') {
    const listed = groupProviders(group).some((p) => catalog?.[p]?.some((m) => same(m, name)));
    return listed ? { kind: 'works', hidden: group.models.length > 0 } : { kind: 'unlisted' };
  }
  if (group.access === 'selected' && (group.allowed ?? []).some((m) => same(m.model, name))) {
    return { kind: 'works', hidden: false };
  }
  return { kind: 'denied', names: visibleModels(group) };
}

/* Keys */

/** The plugin's keyID: joins a key with its usage without showing the key anywhere. */
export const keyUsageId = (key: string) =>
  bytesToHex(sha256(utf8ToBytes(`cli-proxy-api:caller-scope:v1\0${key.trim()}`))).slice(0, 16);

/** A new key of the group, in the format of gen-keys.sh: the prefix and 128 random bits. */
export const newKey = (prefix: string) =>
  `${prefix.trim()}${bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(16)))}`;

/** The fullest budget of one key: what will stop it first. */
export function tightestLimit(
  states: LimitState[],
  id: string
): { state: LimitState; entry: LimitEntry } | null {
  let best: { state: LimitState; entry: LimitEntry } | null = null;
  states.forEach((state) => {
    if (!state.measured || state.scope === 'shared') return;
    const entry = state.entries.find((e) => e.id === id);
    if (entry && (!best || entry.percent > best.entry.percent)) best = { state, entry };
  });
  return best;
}

/* The map: groups -> models -> accounts. */

export type MapKind = 'group' | 'model' | 'provider';

export interface MapNode {
  id: string;
  kind: MapKind;
  /** Models: the provider it runs on; providers: the name. */
  provider: string;
  /** Empty for "every model of the provider". */
  model: string;
  /** Names the users see for this model, where they differ from it. */
  aliases: string[];
  uid?: number;
}

export interface KeyMap {
  groups: MapNode[];
  models: MapNode[];
  providers: MapNode[];
  /** Group -> model, with the group's id and the model's. */
  uses: { from: string; to: string }[];
}

export function buildMap(groups: KeyGroup[], knownProviders: string[]): KeyMap {
  const models = new Map<string, MapNode>();
  const uses = new Map<string, { from: string; to: string }>();
  const link = (from: string, provider: string, model: string, alias?: string) => {
    if (!provider) return;
    const id = `model:${provider}/${model}`;
    const node = models.get(id) ?? { id, kind: 'model' as const, provider, model, aliases: [] };
    if (alias && !same(alias, model) && !node.aliases.includes(alias)) node.aliases.push(alias);
    models.set(id, node);
    uses.set(`${from}>${id}`, { from, to: id });
  };
  const providers: string[] = [];
  const nodes = groups.map((group): MapNode => {
    const id = `group:${group.uid}`;
    group.models.forEach((m) =>
      m.targets.forEach((t) => {
        if (t.model.trim()) link(id, normalizeProvider(t.provider), t.model.trim(), m.alias.trim());
      })
    );
    if (group.access === 'selected') {
      (group.allowed ?? []).forEach((m) => link(id, normalizeProvider(m.provider), m.model.trim()));
    }
    if ((group.access ?? 'all') === 'all') {
      groupProviders(group).forEach((p) => link(id, p, ''));
    }
    providers.push(...groupProviders(group));
    return { id, kind: 'group', provider: '', model: '', aliases: [], uid: group.uid };
  });
  const order = Array.from(new Set([...providers, ...knownProviders.map(normalizeProvider)]));
  return {
    groups: nodes,
    // By account, so the lines on the right never cross.
    models: Array.from(models.values()).sort(
      (a, b) => order.indexOf(a.provider) - order.indexOf(b.provider)
    ),
    providers: order.map((provider) => ({
      id: `provider:${provider}`,
      kind: 'provider',
      provider,
      model: '',
      aliases: [],
    })),
    uses: Array.from(uses.values()),
  };
}

/** Everything on a line through the chosen node, the node included. */
export function connected(map: KeyMap, id: string): Set<string> {
  const on = new Set<string>([id]);
  const providerOf = new Map(map.models.map((m) => [m.id, `provider:${m.provider}`]));
  if (id.startsWith('group:')) {
    map.uses.filter((u) => u.from === id).forEach((u) => {
      on.add(u.to);
      on.add(providerOf.get(u.to)!);
    });
  } else {
    const models = map.models.filter((m) => m.id === id || providerOf.get(m.id) === id);
    models.forEach((m) => {
      on.add(m.id);
      on.add(providerOf.get(m.id)!);
      map.uses.filter((u) => u.to === m.id).forEach((u) => on.add(u.from));
    });
  }
  return on;
}
