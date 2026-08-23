import { initData, isTelegram } from './tg.js';

const BASE = '/api/v1';

function devId() {
  const p = new URLSearchParams(location.search);
  return p.get('dev_id');
}

export class ApiError extends Error {
  constructor(status, detail, code) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

async function request(method, path, body, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (isTelegram()) {
    headers['Authorization'] = `tma ${initData()}`;
  } else {
    const dev = devId();
    if (dev) headers['X-Dev-Id'] = dev;
  }

  let url = BASE + path;
  if (opts.query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    }
    const s = qs.toString();
    if (s) url += '?' + s;
  }

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError(0, 'Network error. Check your connection.');
  }

  let data = null;
  try { data = await res.json(); } catch (_) {}

  if (!res.ok) {
    throw new ApiError(res.status, data?.detail, data?.code);
  }
  return data;
}

export const api = {
  get: (path, query) => request('GET', path, undefined, { query }),
  post: (path, body) => request('POST', path, body ?? {}),
  del: (path) => request('DELETE', path),
};
