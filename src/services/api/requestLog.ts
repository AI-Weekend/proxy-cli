/**
 * Request log of the key-router plugin: which account and model each request went to, how it
 * ended, and why it failed. Plugin routes exist only under /v0/management, so the URL is
 * absolute (the client's base is /v8/management).
 */
import { normalizeRequestLog, type RequestLogQuery } from '@/features/requestLog/logic';
import { normalizeApiBase } from '@/utils/connection';
import { apiClient } from './client';

const REQUEST_LOG_PATH = '/v0/management/key-router/requests';

export const requestLogApi = {
  async get(apiBase: string, query: RequestLogQuery) {
    const params = Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== '' && value !== undefined)
    );
    return normalizeRequestLog(
      await apiClient.get<unknown>(`${normalizeApiBase(apiBase)}${REQUEST_LOG_PATH}`, { params })
    );
  },
};
