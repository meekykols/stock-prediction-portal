import axios from 'axios';
import { ApiError } from '../../utils/ApiError.js';
import { getCached } from '../../utils/cache.js';

const client = axios.create({ timeout: 15_000 });

/** GET with a shared cache (Redis when configured). Exchange outages become a 503 the caller can show. */
export function getJson(url, params, ttlMs = 0) {
  return getCached(`xc:${url}?${new URLSearchParams(params)}`, ttlMs, () => fetchJson(url, params));
}

async function fetchJson(url, params) {
  try {
    const { data } = await client.get(url, { params });
    return data;
  } catch (err) {
    const status = err.response?.status;
    if (status === 451 || status === 403) {
      throw new ApiError(503, 'The exchange is refusing requests from this server location.', undefined, 'exchange_geo_blocked');
    }
    if (status === 400) throw new ApiError(422, err.response?.data?.msg || 'The exchange rejected the request', undefined, 'exchange_bad_request');
    throw new ApiError(503, 'The exchange is not responding. Please try again shortly.', undefined, 'exchange_unavailable');
  }
}
