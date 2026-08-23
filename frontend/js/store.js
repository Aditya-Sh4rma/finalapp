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
    try {
      this.me = await api.get('/me');
      this.emit();
      return this.me;
    } catch (e) {
      console.warn('refreshMe failed', e);
      return null;
    }
  },

  get coins() {
    return this.me?.coins ?? 0;
  },
};
