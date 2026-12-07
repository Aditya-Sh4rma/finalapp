import { api } from './api.js?v=20261207a';

const CACHE_MS = 60_000;
let listCache = null;
let listAt = 0;
let homeCache = null;
let homeAt = 0;

export async function getTasks(force = false) {
  if (!force && listCache && Date.now() - listAt < CACHE_MS) return listCache;
  const data = await api.get('/tasks', undefined, { timeout: 20000 });
  listCache = data;
  listAt = Date.now();
  return data;
}

export async function getHomeTasks(force = false) {
  if (!force && homeCache && Date.now() - homeAt < CACHE_MS) return homeCache;
  const data = await api.get('/tasks/home', undefined, { timeout: 15000 });
  homeCache = data;
  homeAt = Date.now();
  return data;
}

export function patchCachedTask(task) {
  if (!task) return;
  if (listCache && Array.isArray(listCache.tasks)) {
    const index = listCache.tasks.findIndex((item) => item.id === task.id);
    if (index >= 0) listCache.tasks[index] = task;
  }
  if (homeCache && Array.isArray(homeCache.tasks)) {
    const index = homeCache.tasks.findIndex((item) => item.id === task.id);
    if (index >= 0) homeCache.tasks[index] = task;
  }
}

export function invalidateTasks() {
  listCache = null;
  listAt = 0;
  homeCache = null;
  homeAt = 0;
}
