import { initData, isTelegram } from './tg.js';
import { currentNavSignal } from './router.js';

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

  let timeoutSignal = null;
  let timeoutId = null;
  if (opts.timeout) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      timeoutSignal = AbortSignal.timeout(opts.timeout);
    } else {
      const ctrl = new AbortController();
      timeoutId = setTimeout(() => ctrl.abort(), opts.timeout);
      timeoutSignal = ctrl.signal;
    }
  }

  const fetchOpts = {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
  if (method === 'GET') {
    fetchOpts.signal = currentNavSignal();
  } else if (timeoutSignal) {
    fetchOpts.signal = timeoutSignal;
  }

  const handleAbort = (e) => {
    if (timeoutSignal && timeoutSignal.aborted) {
      throw new ApiError(0, 'Request timed out. Try again.');
    }
    return new Promise(() => {});
  };

  let res;
  try {
    res = await fetch(url, fetchOpts);
  } catch (e) {
    if (e.name === 'AbortError' || e.name === 'TimeoutError') return handleAbort(e);
    throw new ApiError(0, 'Network error. Check your connection.');
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }

  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    if (e.name === 'AbortError' || e.name === 'TimeoutError') return handleAbort(e);
  }

  if (!res.ok) {
    throw new ApiError(res.status, data?.detail, data?.code);
  }
  return data;
}

export const api = {
  get: (path, query) => request('GET', path, undefined, { query }),
  post: (path, body, opts) => request('POST', path, body ?? {}, opts),
  del: (path, opts) => request('DELETE', path, undefined, opts),
};
