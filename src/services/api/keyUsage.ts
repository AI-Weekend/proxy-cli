/**
 * Token usage, limits and prompt log of the key-router plugin. Only the `limits` and
 * `prompt-log` values are read and written, never the whole plugin instance. The live data are
 * plugin routes, which exist only under /v0/management, so those URLs are absolute.
 */
import {
  normalizeLimits,
  normalizePromptLog,
  normalizePrompts,
  normalizeUsage,
  serializeLimits,
  serializePromptLog,
  type KeyLimit,
  type PromptLogConfig,
  type PromptQuery,
} from '@/features/keyUsage/logic';
import { normalizeApiBase } from '@/utils/connection';
import { apiClient } from './client';
import { getConfigValue } from './configValue';
import { KEY_ROUTER_PLUGIN_ID } from './keyRouting';

const CONFIG_PATH = `/config/plugins/configs/${KEY_ROUTER_PLUGIN_ID}`;
const LIMITS_PATH = `${CONFIG_PATH}/limits`;
const PROMPT_LOG_PATH = `${CONFIG_PATH}/prompt-log`;
const LIVE_PATH = `/v0/management/${KEY_ROUTER_PLUGIN_ID}`;

export const keyUsageApi = {
  async getLimits(): Promise<KeyLimit[]> {
    return normalizeLimits(await getConfigValue<unknown>(LIMITS_PATH, []));
  },

  /** Callers validate first: a rejected config makes the plugin deny every key. */
  saveLimits: (limits: KeyLimit[]) => apiClient.put(LIMITS_PATH, serializeLimits(limits)),

  async getPromptLog(): Promise<PromptLogConfig> {
    return normalizePromptLog(await getConfigValue<unknown>(PROMPT_LOG_PATH, null));
  },

  /** Callers validate first, as for the limits. */
  savePromptLog: (config: PromptLogConfig) =>
    apiClient.put(PROMPT_LOG_PATH, serializePromptLog(config)),

  async getUsage(apiBase: string) {
    return normalizeUsage(
      await apiClient.get<unknown>(`${normalizeApiBase(apiBase)}${LIVE_PATH}/usage`)
    );
  },

  async getPrompts(apiBase: string, query: PromptQuery) {
    const params = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== ''));
    return normalizePrompts(
      await apiClient.get<unknown>(`${normalizeApiBase(apiBase)}${LIVE_PATH}/prompts`, { params })
    );
  },
};
