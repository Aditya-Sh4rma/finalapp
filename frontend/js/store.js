import { api } from './api.js?v=20261126af';

export const store = {
  me: null,
  listeners: [],
  _inflight: null,
  lastRefresh: 0,

  onChange(fn) {
    this.listeners.push(fn);
  },

  emit() {
    this.listeners.forEach((fn) => fn(this.me));
  },

  async refreshMe() {
    if (this._inflight) return this._inflight;
    this._inflight = (async () => {
      try {
        this.me = await api.get('/me', undefined, {
          noNavSignal: true,
          timeout: 15000,
        });
        this.lastRefresh = Date.now();
        this.emit();
        return this.me;
      } catch (_) {
        return null;
      } finally {
        this._inflight = null;
      }
    })();
    return this._inflight;
  },

  get coins() {
    return this.me?.coins ?? 0;
  },
};
