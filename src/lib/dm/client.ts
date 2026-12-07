import { accessToken, retryToken } from '$lib/api/session';
import { apiUrl } from '$lib/api/server';
import functions from '$lib/api/tauri';
import { dmApi } from './api';

/** The DM API wired to this app's session, server and (in the app) native fetch. */
export const appApi = (deviceId: () => string | null | undefined) =>
  dmApi({ fetch: (...a) => functions.fetch(...a), token: accessToken, retryToken, url: apiUrl, deviceId });
