import { accessToken, retryToken } from '$lib/api/session';
import { apiUrl } from '$lib/api/host';
import { limited } from '$lib/api/shape';
import { dmApi } from './api';

/** The DM API wired to this app's session and server. */
export const appApi = (deviceId: () => string | null | undefined) =>
  dmApi({
    fetch: async (...a) => limited(await fetch(...a)),
    token: accessToken,
    retryToken,
    url: apiUrl,
    deviceId,
  });
