import { api } from './api.js';

export const store = {
  me: null,
  listeners: [],

  onChange(fn) {
    this.listeners.push(fn);
  },

  emit() {
    this.listeners.forEach((fn) => fn(this.me));
  },

  async refreshMe() {
    const __t0 = performance.now();
    try {
      this.me = await api.get('/me');
      console.log(`[refreshMe] resolved in ${(performance.now()-__t0).toFixed(0)}ms`);
      this.emit();
      return this.me;
    } catch (e) {
      console.warn(`[refreshMe] FAILED after ${(performance.timeOrigin&&0)||((performance.now()-__t0).toFixed(0))}ms`, e?.status);
      return null;
    }
  },

  get coins() {
    return this.me?.coins ?? 0;
  },
};
