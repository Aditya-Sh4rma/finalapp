import { initData, isTelegram } from './tg.js?v=20261126ad';
import { currentNavSignal } from './router.js?v=20261126ad';

const BASE = '/api/v1';

export function devAuth() {
  const read = (s) => {
    const q = s.split('?')[1];
    if (!q) return null;
    const p = new URLSearchParams(q);
    const id = p.get('dev_id');
    const key = p.get('dev_key');
    return id ? { id, key } : null;
  };
  const fromUrl = read(location.search) || read(location.hash || '');
  if (fromUrl?.key) {
    try { sessionStorage.setItem('wr_dev', JSON.stringify(fromUrl)); } catch (_) {}
    return fromUrl;
  }
  if (fromUrl?.id) return fromUrl;
  try { return JSON.parse(sessionStorage.getItem('wr_dev') || 'null'); } catch (_) { return null; }
}

export function authHeaders(extra = {}) {
  const headers = { ...extra };
  if (isTelegram()) {
    headers['Authorization'] = `tma ${initData()}`;
  } else {
    const dev = devAuth();
    if (dev?.id && dev?.key) {
      headers['X-Dev-Id'] = dev.id;
      headers['X-Dev-Key'] = dev.key;
    }
  }
  return headers;
}

export class ApiError extends Error {
  constructor(status, detail, code) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

function combineSignals(signals) {
  const active = signals.filter(Boolean);
  if (!active.length) return null;
  if (active.length === 1) return active[0];
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any(active);
  }
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  active.forEach((signal) => {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
  return ctrl.signal;
}

async function request(method, path, body, opts = {}) {
  const headers = authHeaders({ 'Content-Type': 'application/json' });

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
  const navSignal = method === 'GET' && !opts.noNavSignal
    ? currentNavSignal()
    : null;
  const signal = combineSignals([navSignal, timeoutSignal]);
  if (signal) fetchOpts.signal = signal;

  const handleAbort = (e) => {
    if (timeoutSignal && timeoutSignal.aborted) {
      throw new ApiError(0, 'Request timed out. Try again.', 'TIMEOUT');
    }
    // Navigation cancelled this GET; leave it pending so the removed page
    // cannot continue rendering. Store refreshes opt out of this signal.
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

async function upload(path, file, opts = {}) {
  const form = new FormData();
  form.append(opts.field || 'file', file, file.name || 'upload');
  const fetchOpts = {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  };
  if (opts.timeout) {
    fetchOpts.signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout
      ? AbortSignal.timeout(opts.timeout)
      : undefined;
  }

  let res;
  try {
    res = await fetch(BASE + path, fetchOpts);
  } catch (e) {
    if (e.name === 'AbortError' || e.name === 'TimeoutError') {
      throw new ApiError(0, 'Upload timed out. Try again.');
    }
    throw new ApiError(0, 'Network error. Check your connection.');
  }

  let data = null;
  try { data = await res.json(); } catch (_) { /* noop */ }
  if (!res.ok) throw new ApiError(res.status, data?.detail, data?.code);
  return data;
}

export const api = {
  get: (path, query, opts = {}) => request('GET', path, undefined, { ...opts, query }),
  post: (path, body, opts) => request('POST', path, body ?? {}, opts),
  put: (path, body, opts) => request('PUT', path, body ?? {}, opts),
  del: (path, opts) => request('DELETE', path, undefined, opts),
  upload,
};
