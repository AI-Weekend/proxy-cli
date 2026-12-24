/**
 * Key routing rules of the key-router plugin (providers and model aliases per key prefix).
 * Only the `routes` value is read and written, never the whole plugin instance: `enabled` and
 * `priority` stay as deployed.
 */
import { normalizeRoutes, serializeRoutes, type KeyRoute } from '@/features/keyRouting/logic';
import { apiClient } from './client';
import { authFilesApi } from './authFiles';
import { getConfigValue, guardConfigConnection } from './configValue';
import { pluginsApi } from './plugins';

export const KEY_ROUTER_PLUGIN_ID = 'key-router';
const ROUTES_PATH = `/config/plugins/configs/${KEY_ROUTER_PLUGIN_ID}/routes`;

export type KeyRouterStatus = 'active' | 'disabled' | 'missing' | 'unknown';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const keyRoutingApi = {
  async getRoutes(): Promise<KeyRoute[]> {
    return normalizeRoutes(await getConfigValue<unknown>(ROUTES_PATH, []));
  },

  /** Callers validate first: the plugin rejects an empty or malformed list as a whole. */
  async saveRoutes(routes: KeyRoute[]) {
    const assertConnection = guardConfigConnection();
    const body = serializeRoutes(routes);
    assertConnection();
    return apiClient.put(ROUTES_PATH, body);
  },

  async getStatus(): Promise<KeyRouterStatus> {
    try {
      const list = await pluginsApi.list();
      const entry = list.plugins.find((plugin) => plugin.id === KEY_ROUTER_PLUGIN_ID);
      if (!entry || !entry.registered) return 'missing';
      return list.pluginsEnabled && entry.effectiveEnabled ? 'active' : 'disabled';
    } catch {
      return 'unknown';
    }
  },

  /** Providers that have credentials on this proxy: API-key groups and credential files. */
  async getKnownProviders(): Promise<string[]> {
    const providers = new Set<string>();
    const groups = await getConfigValue<unknown>('/config/api-keys', {});
    if (isRecord(groups)) {
      Object.entries(groups).forEach(([provider, entries]) => {
        if (Array.isArray(entries) && entries.length > 0) providers.add(provider.toLowerCase());
      });
    }
    try {
      const { files } = await authFilesApi.list();
      files.forEach((file) => {
        const provider = String(file.provider || file.type || '')
          .trim()
          .toLowerCase();
        if (provider) providers.add(provider);
      });
    } catch {
      // Credential files are optional for the suggestions.
    }
    return Array.from(providers).sort();
  },

  /**
   * Model ids per provider: what its enabled accounts on this proxy offer, else the built-in
   * catalog. null: the list could not be read.
   */
  async getModels(providers: string[]): Promise<Record<string, string[] | null>> {
    const { files } = await authFilesApi.list();
    const entries = await Promise.all(
      providers.map(async (provider): Promise<[string, string[] | null]> => {
        const names = files
          .filter(
            (file) =>
              !file.disabled &&
              String(file.provider || file.type || '')
                .trim()
                .toLowerCase() === provider
          )
          .map((file) => file.name);
        const lists = await Promise.all(
          names.map((name) => authFilesApi.getModelsForAuthFile(name).catch(() => []))
        );
        let models = lists.flat();
        if (models.length === 0) {
          try {
            models = await authFilesApi.getModelDefinitions(provider);
          } catch {
            return [provider, null];
          }
        }
        return [provider, Array.from(new Set(models.map((m) => m.id).filter(Boolean)))];
      })
    );
    return Object.fromEntries(entries);
  },
};
