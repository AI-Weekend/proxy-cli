/**
 * Key routing: which upstream providers each client API key may use, and which model names
 * it sees.
 *
 * The rules belong to the backend's key-router plugin (`plugins.configs.key-router.routes`).
 * The first rule whose prefix starts the key decides; a key that matches no rule is denied.
 * A rule's models are aliases: the only model names its keys see, each running on one of its
 * targets (provider + model). These helpers mirror the plugin's own parsing
 * (deploy/cliproxy/plugins/key-router/router.go `parseConfig`/`parseModels`/`routeFor`) so the
 * page never saves rules the plugin would reject: a rejected rule set makes the plugin deny
 * every key.
 */

export interface KeyTarget {
  provider: string;
  model: string;
  /** Share of conversations; 1 when not set. */
  weight: number;
}

export interface KeyModel {
  alias: string;
  /** Answers say the alias instead of the target's model. */
  rewriteResponseModel: boolean;
  targets: KeyTarget[];
}

/**
 * Which model names the keys may use: any of the providers' (aliases only hide the others from
 * the list), the picked ones and the aliases, or the aliases only.
 */
export const KEY_ACCESS = ['all', 'selected', 'aliases'] as const;
export type KeyAccess = (typeof KEY_ACCESS)[number];

export interface AllowedModel {
  provider: string;
  model: string;
}

export interface KeyRoute {
  /** What the panel calls the keys of this rule; the plugin ignores it. */
  name?: string;
  prefix: string;
  providers: string[];
  models: KeyModel[];
  /** Missing: all. */
  access?: KeyAccess;
  /** The picked models; used and saved only with access `selected`. */
  allowed?: AllowedModel[];
}

/** A rule in the plugin's format, as it is saved. */
export interface SavedKeyRoute {
  name?: string;
  prefix: string;
  providers: string[];
  models?: {
    alias: string;
    'rewrite-response-model': boolean;
    targets: { provider: string; model: string; weight?: number }[];
  }[];
  'model-access'?: KeyAccess;
  'allowed-models'?: AllowedModel[];
}

export type KeyRouteIssueCode =
  | 'no_rules'
  | 'empty_prefix'
  | 'no_providers'
  | 'empty_provider'
  | 'empty_alias'
  | 'duplicate_alias'
  | 'no_targets'
  | 'empty_target'
  | 'target_not_allowed'
  | 'bad_weight'
  | 'no_allowed'
  | 'no_aliases'
  | 'allowed_provider';

export interface KeyRouteIssue {
  code: KeyRouteIssueCode;
  /** Rule index, absent for rule-set issues. */
  index?: number;
  /** Model (alias) index within the rule, for model issues. */
  model?: number;
  /** Provider the issue is about (`target_not_allowed`). */
  provider?: string;
}

export type KeyRouteWarningCode =
  'shadowed' | 'duplicate_provider' | 'unknown_provider' | 'several_providers';

export interface KeyRouteWarning {
  code: KeyRouteWarningCode;
  index: number;
  /** Index of the earlier rule that shadows this one (`shadowed`). */
  by?: number;
  /** Provider the warning is about (`unknown_provider`, `duplicate_provider`). */
  provider?: string;
}

export interface KeyAssignment {
  key: string;
  /** Matching rule index, or -1 when the key is denied. */
  index: number;
  providers: string[];
  /** The model names the key sees (empty: every model). */
  models: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const normalizeProvider = (value: string) => value.trim().toLowerCase();

const asString = (value: unknown) => (typeof value === 'string' ? value : String(value ?? ''));

/** The plugin's weight: missing or 0 means 1; anything else is kept for validation. */
const asWeight = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 1;
  const n = Number(value);
  return n === 0 ? 1 : n;
};

function normalizeModels(value: unknown): KeyModel[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    if (!isRecord(entry)) return { alias: '', rewriteResponseModel: false, targets: [] };
    const targets = Array.isArray(entry.targets)
      ? entry.targets.map((t) =>
          isRecord(t)
            ? { provider: asString(t.provider), model: asString(t.model), weight: asWeight(t.weight) }
            : { provider: '', model: '', weight: 1 }
        )
      : [];
    return {
      alias: asString(entry.alias),
      rewriteResponseModel: entry['rewrite-response-model'] === true,
      targets,
    };
  });
}

/** Backend value -> rules; anything that is not a rule becomes an empty one so it shows up. */
export function normalizeRoutes(value: unknown): KeyRoute[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    if (!isRecord(entry)) return { prefix: '', providers: [], models: [] };
    const providers = Array.isArray(entry.providers)
      ? entry.providers.map((p) => String(p ?? ''))
      : [];
    const route: KeyRoute = {
      prefix: asString(entry.prefix),
      providers,
      models: normalizeModels(entry.models),
    };
    const name = asString(entry.name).trim();
    if (name) route.name = name;
    const access = asString(entry['model-access']).trim().toLowerCase();
    if (access === 'selected' || access === 'aliases') route.access = access;
    if (access === 'selected' && Array.isArray(entry['allowed-models'])) {
      route.allowed = entry['allowed-models'].filter(isRecord).map((m) => ({
        provider: asString(m.provider),
        model: asString(m.model),
      }));
    }
    return route;
  });
}

/**
 * Rules as they are saved: trimmed values, lower-case providers, the plugin's format. A rule
 * without models is saved without the field, as before models existed.
 */
export function serializeRoutes(routes: KeyRoute[]): SavedKeyRoute[] {
  return routes.map((route) => {
    const out: SavedKeyRoute = {
      ...(route.name?.trim() ? { name: route.name.trim() } : {}),
      prefix: route.prefix.trim(),
      providers: route.providers.map(normalizeProvider),
    };
    if (route.models.length > 0) {
      out.models = route.models.map((m) => ({
        alias: m.alias.trim(),
        'rewrite-response-model': m.rewriteResponseModel,
        targets: m.targets.map((t) => ({
          provider: normalizeProvider(t.provider),
          model: t.model.trim(),
          ...(t.weight === 1 ? {} : { weight: t.weight }),
        })),
      }));
    }
    if (route.access && route.access !== 'all') out['model-access'] = route.access;
    if (route.access === 'selected' && route.allowed?.length) {
      out['allowed-models'] = route.allowed.map((m) => ({
        provider: normalizeProvider(m.provider),
        model: m.model.trim(),
      }));
    }
    return out;
  });
}

/** The plugin's parseModels checks for one rule. */
function modelIssues(route: KeyRoute, index: number): KeyRouteIssue[] {
  const issues: KeyRouteIssue[] = [];
  const allowed = new Set(route.providers.map(normalizeProvider).filter(Boolean));
  const seen = new Set<string>();
  route.models.forEach((m, model) => {
    const alias = m.alias.trim();
    if (!alias) issues.push({ code: 'empty_alias', index, model });
    else if (seen.has(alias.toLowerCase())) issues.push({ code: 'duplicate_alias', index, model });
    seen.add(alias.toLowerCase());
    if (m.targets.length === 0) issues.push({ code: 'no_targets', index, model });
    const reported = new Set<string>();
    m.targets.forEach((t) => {
      const provider = normalizeProvider(t.provider);
      const add = (issue: KeyRouteIssue) => {
        const id = `${issue.code}:${issue.provider ?? ''}`;
        if (!reported.has(id)) issues.push(issue);
        reported.add(id);
      };
      if (!provider || !t.model.trim()) add({ code: 'empty_target', index, model });
      else if (!allowed.has(provider)) add({ code: 'target_not_allowed', index, model, provider });
      if (!Number.isInteger(t.weight) || t.weight < 1) add({ code: 'bad_weight', index, model });
    });
  });
  return issues;
}

/** The plugin's parseAccess checks for one rule. */
function accessIssues(route: KeyRoute, index: number): KeyRouteIssue[] {
  if (route.access === 'aliases') {
    return route.models.length === 0 ? [{ code: 'no_aliases', index }] : [];
  }
  if (route.access !== 'selected') return [];
  const allowed = route.allowed ?? [];
  if (allowed.length + route.models.length === 0) return [{ code: 'no_allowed', index }];
  const providers = new Set(route.providers.map(normalizeProvider));
  return Array.from(new Set(allowed.map((m) => normalizeProvider(m.provider))))
    .filter((provider) => !providers.has(provider))
    .map((provider) => ({ code: 'allowed_provider', index, provider }));
}

/** The model names a rule's keys see (empty: every model of its providers). */
export function visibleModels(route: KeyRoute): string[] {
  const aliases = route.models.map((m) => m.alias.trim());
  const picked = route.access === 'selected' ? (route.allowed ?? []).map((m) => m.model.trim()) : [];
  return Array.from(new Set([...aliases, ...picked].filter(Boolean)));
}

/** Errors that make the plugin reject the whole rule set (it then denies every key). */
export function validateRoutes(routes: KeyRoute[]): KeyRouteIssue[] {
  const issues: KeyRouteIssue[] = [];
  if (routes.length === 0) issues.push({ code: 'no_rules' });
  routes.forEach((route, index) => {
    if (!route.prefix.trim()) issues.push({ code: 'empty_prefix', index });
    if (route.providers.length === 0) issues.push({ code: 'no_providers', index });
    else if (route.providers.some((p) => !normalizeProvider(p))) {
      issues.push({ code: 'empty_provider', index });
    }
    issues.push(...modelIssues(route, index), ...accessIssues(route, index));
  });
  return issues;
}

/** Valid but probably unintended. */
export function routeWarnings(routes: KeyRoute[], knownProviders: string[]): KeyRouteWarning[] {
  const known = new Set(knownProviders.map(normalizeProvider));
  const warnings: KeyRouteWarning[] = [];
  routes.forEach((route, index) => {
    const prefix = route.prefix.trim();
    if (prefix) {
      const by = routes.slice(0, index).findIndex((earlier) => {
        const p = earlier.prefix.trim();
        return p !== '' && prefix.startsWith(p);
      });
      if (by >= 0) warnings.push({ code: 'shadowed', index, by });
    }
    const seen = new Set<string>();
    route.providers.map(normalizeProvider).forEach((provider) => {
      if (!provider) return;
      if (seen.has(provider)) warnings.push({ code: 'duplicate_provider', index, provider });
      seen.add(provider);
      if (known.size > 0 && !known.has(provider)) {
        warnings.push({ code: 'unknown_provider', index, provider });
      }
    });
    if (seen.size > 1) warnings.push({ code: 'several_providers', index });
  });
  return warnings;
}

/** The plugin's routeFor: first rule whose (trimmed) prefix starts the key. */
export function matchRoute(routes: KeyRoute[], key: string): number {
  return routes.findIndex((route) => {
    const prefix = route.prefix.trim();
    return prefix !== '' && key.trim().startsWith(prefix);
  });
}

export function assignKeys(routes: KeyRoute[], keys: string[]): KeyAssignment[] {
  return keys.map((key) => {
    const index = matchRoute(routes, key);
    const providers = index >= 0 ? serializeRoutes([routes[index]])[0].providers : [];
    const models = index >= 0 ? visibleModels(routes[index]) : [];
    return { key, index, providers: Array.from(new Set(providers.filter(Boolean))), models };
  });
}

/** Deep copy for the page's draft. */
export const cloneRoutes = (routes: KeyRoute[]): KeyRoute[] =>
  routes.map((route) => ({
    ...route,
    providers: [...route.providers],
    models: route.models.map((m) => ({ ...m, targets: m.targets.map((t) => ({ ...t })) })),
    ...(route.allowed ? { allowed: route.allowed.map((m) => ({ ...m })) } : {}),
  }));

/** Shows enough of a key to recognise it: the label part, never the secret tail. */
export function maskKey(key: string): string {
  const trimmed = key.trim();
  const labelled = trimmed.match(/^(.*-)[0-9a-f]{12,}$/i);
  if (labelled) return `${labelled[1]}••••${trimmed.slice(-4)}`;
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
}

export const routesEqual = (a: KeyRoute[], b: KeyRoute[]) =>
  JSON.stringify(serializeRoutes(a)) === JSON.stringify(serializeRoutes(b));

/* Model picker: choosing several targets of one alias at once. */

/** Identity of a target in the picker. */
export const targetKey = (target: { provider: string; model: string }) =>
  `${normalizeProvider(target.provider)}/${target.model.trim()}`;

/** Image, video and embedding models cannot answer a chat request. */
export const isChatModel = (id: string) =>
  !/(^|[-_/])(image|imagen|imagine|banana|video|veo|embedding)([-_.]|$)/i.test(id);

export interface PickerGroup {
  provider: string;
  models: string[];
  /** The provider's list could not be read. */
  failed: boolean;
}

/**
 * The picker's list: the chat models of each of the rule's providers, plus every target the
 * alias already has (also one typed by hand), so applying never drops a target unseen.
 */
export function pickerGroups(
  providers: string[],
  catalog: Record<string, string[] | null>,
  targets: KeyTarget[]
): PickerGroup[] {
  const current = targets.filter((t) => t.provider.trim() && t.model.trim());
  const names = new Set([...providers, ...current.map((t) => t.provider)].map(normalizeProvider));
  return Array.from(names)
    .filter(Boolean)
    .map((provider) => {
      const own = current
        .filter((t) => normalizeProvider(t.provider) === provider)
        .map((t) => t.model.trim());
      const listed = (catalog[provider] ?? []).filter(isChatModel);
      return {
        provider,
        models: Array.from(new Set([...listed, ...own])).sort((a, b) =>
          b.localeCompare(a, 'en', { numeric: true })
        ),
        failed: catalog[provider] === null,
      };
    });
}

/**
 * The alias's targets after a pick: the ones still selected keep their order and weight, new
 * ones follow with weight 1. Rows without a provider or model are dropped.
 */
export function applyPick(
  targets: KeyTarget[],
  groups: PickerGroup[],
  selected: ReadonlySet<string>
): KeyTarget[] {
  const kept = targets.filter((t) => t.model.trim() && selected.has(targetKey(t)));
  const have = new Set(kept.map(targetKey));
  const added = groups.flatMap(({ provider, models }) =>
    models
      .map((model) => ({ provider, model, weight: 1 }))
      .filter((t) => selected.has(targetKey(t)) && !have.has(targetKey(t)))
  );
  return [...kept, ...added];
}

/** A target's share of the conversations (0-1), or null while a weight is invalid. */
export function targetShare(targets: KeyTarget[], at: number): number | null {
  if (targets.some((t) => !Number.isInteger(t.weight) || t.weight < 1)) return null;
  return targets[at].weight / targets.reduce((sum, t) => sum + t.weight, 0);
}
