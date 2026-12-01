import { api } from '../js/api.js?v=20261126ah';
import { store } from '../js/store.js?v=20261126ah';
import { navigate, onCleanup } from '../js/router.js?v=20261126ah';

export async function render(container) {
  const tg = window.Telegram && window.Telegram.WebApp;
  try {
    tg?.expand?.();
    tg?.disableVerticalSwipes?.();
  } catch (_) {}

  let config = { fee: 40, cost: 40, balance: 0, best_score: 0 };
  let sessionId = null;
  let starting = false;
  let finishing = false;
  let quitting = false;
  let disposed = false;
  let lastStats = null;

  function errText(error, fallback) {
    const value = error && error.message;
    if (typeof value === 'string') {
      const clean = value.trim();
      if (clean && clean !== '[object Object]' && !clean.startsWith('[object ')) {
        return clean;
      }
    }
    return fallback;
  }

  function normalizeStats(msg) {
    return {
      level: Math.max(0, Math.min(99, Number(msg.level) || 0)),
      score: Math.max(0, Number(msg.score) || 0),
      elapsed_ms: Math.max(0, Math.round(Number(msg.elapsed_ms) || 0)),
      perfect_levels: Math.max(0, Number(msg.perfect_levels) || 0),
      fruits: Math.max(0, Number(msg.fruits) || 0),
      ghost4_levels: Math.max(0, Number(msg.ghost4_levels) || 0),
    };
  }

  const configPromise = api.get('/pacman/config')
    .then((res) => {
      config = { ...config, ...res };
      return config;
    })
    .catch(() => config);

  const iframe = document.createElement('iframe');
  iframe.className = 'pacman-frame';
  iframe.title = 'Maze Chase';
  iframe.setAttribute('allow', 'autoplay; fullscreen');

  function send(type, data = {}) {
    if (disposed || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ type: `pacman:${type}`, ...data }, '*');
  }

  async function handleStart() {
    if (starting || finishing || quitting || sessionId) return;
    starting = true;
    try {
      const res = await api.post('/pacman/start', {}, { timeout: 15000 });
      if (disposed) return;
      sessionId = res.session_id;
      lastStats = {
        level: 0, score: 0, elapsed_ms: 0,
        perfect_levels: 0, fruits: 0, ghost4_levels: 0,
      };
      config.balance = res.balance;
      config.fee = res.fee;
      try { tg?.enableClosingConfirmation?.(); } catch (_) {}
      send('started', {
        session_id: res.session_id,
        seed: res.seed,
        balance: res.balance,
        fee: res.fee,
      });
      store.refreshMe();
    } catch (e) {
      if (disposed) return;
      send('startError', { message: errText(e, 'Could not start the game.') });
    } finally {
      starting = false;
    }
  }

  async function handleCheckpoint(msg) {
    if (!sessionId || finishing || quitting) return;
    const stats = normalizeStats(msg);
    lastStats = stats;
    try {
      await api.post('/pacman/checkpoint', {
        session_id: sessionId,
        ...stats,
      }, { timeout: 15000 });
    } catch (_) { /* the finish call re-sends the same stats */ }
  }

  async function handleFinish(msg) {
    if (!sessionId || finishing) return;
    const stats = normalizeStats(msg);
    lastStats = stats;
    finishing = true;
    const current = sessionId;
    try {
      const res = await api.post('/pacman/finish', {
        session_id: current,
        ...stats,
      }, { timeout: 15000 });
      if (disposed) return;
      sessionId = null;
      try { tg?.disableClosingConfirmation?.(); } catch (_) {}
      config.balance = res.balance;
      config.best_score = res.best_score;
      send('finishResult', {
        ...res,
        fee: config.fee,
        balance: res.balance,
      });
      store.refreshMe();
    } catch (e) {
      if (disposed) return;
      send('finishError', {
        message: errText(e, 'Reward could not be claimed. Try again.'),
      });
    } finally {
      finishing = false;
    }
  }

  async function handleQuit(msg) {
    if (quitting) return;
    quitting = true;
    const stats = msg && Number.isFinite(Number(msg.level))
      ? normalizeStats(msg)
      : lastStats;
    const current = sessionId;
    sessionId = null;
    if (current && stats && !finishing) {
      finishing = true;
      try {
        await api.post('/pacman/finish', {
          session_id: current,
          ...stats,
        }, { timeout: 15000 });
        store.refreshMe();
      } catch (_) { /* abandoned sessions still settle from the checkpoint */ }
      finishing = false;
    }
    try { tg?.disableClosingConfirmation?.(); } catch (_) {}
    quitting = false;
    if (!disposed) navigate('/spin');
  }

  function onMessage(event) {
    if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
    const msg = event.data || {};
    if (typeof msg.type !== 'string' || !msg.type.startsWith('pacman:')) return;

    if (msg.type === 'pacman:ready') {
      configPromise.then((cfg) => {
        if (disposed) return;
        send('init', {
          fee: cfg.fee || cfg.cost || 40,
          balance: cfg.balance,
          best_score: cfg.best_score || 0,
          level_bonuses: cfg.level_bonuses || [],
          max_reward: cfg.max_reward_per_game || 600,
          score_coin_rate: cfg.score_coin_rate || 1000,
        });
      });
      return;
    }

    if (msg.type === 'pacman:start') {
      handleStart();
      return;
    }

    if (msg.type === 'pacman:checkpoint') {
      handleCheckpoint(msg);
      return;
    }

    if (msg.type === 'pacman:finish') {
      handleFinish(msg);
      return;
    }

    if (msg.type === 'pacman:quit') {
      handleQuit(msg);
      return;
    }

    if (msg.type === 'pacman:back') {
      navigate('/spin');
    }
  }

  function onBackButton() {
    send('backPressed');
  }

  window.addEventListener('message', onMessage);
  try {
    tg?.BackButton?.show?.();
    tg?.BackButton?.onClick?.(onBackButton);
  } catch (_) {}

  container.append(iframe);
  iframe.src = '/pacman/game.html?v=20261130a';

  onCleanup(() => {
    disposed = true;
    try { tg?.disableClosingConfirmation?.(); } catch (_) {}
    try {
      tg?.BackButton?.offClick?.(onBackButton);
      tg?.BackButton?.hide?.();
    } catch (_) {}
    window.removeEventListener('message', onMessage);
    if (sessionId && lastStats && !finishing) {
      api.post('/pacman/finish', {
        session_id: sessionId,
        ...lastStats,
      }, { timeout: 15000 }).catch(() => {});
      sessionId = null;
    }
  });
}
