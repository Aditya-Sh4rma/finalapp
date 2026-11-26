import { api } from '../js/api.js?v=20261126ag';
import { store } from '../js/store.js?v=20261126ag';
import { navigate, onCleanup } from '../js/router.js?v=20261126ag';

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
  let disposed = false;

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

  const configPromise = api.get('/pacman/config')
    .then((res) => {
      config = { ...config, ...res };
      return config;
    })
    .catch(() => config);

  const iframe = document.createElement('iframe');
  iframe.className = 'pacman-frame';
  iframe.title = 'Pac-Man';
  iframe.src = '/pacman/game.html?v=20261126ag';
  iframe.setAttribute('allow', 'autoplay; fullscreen');
  container.append(iframe);

  function send(type, data = {}) {
    if (disposed || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ type: `pacman:${type}`, ...data }, '*');
  }

  async function onMessage(event) {
    if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
    const msg = event.data || {};
    if (typeof msg.type !== 'string' || !msg.type.startsWith('pacman:')) return;

    if (msg.type === 'pacman:ready') {
      const cfg = await configPromise;
      if (disposed) return;
      send('init', {
        fee: cfg.fee || cfg.cost || 40,
        balance: cfg.balance,
        best_score: cfg.best_score || 0,
        level_bonuses: cfg.level_bonuses || [],
        max_reward: cfg.max_reward_per_game || 600,
        score_coin_rate: cfg.score_coin_rate || 1000,
      });
      return;
    }

    if (msg.type === 'pacman:start') {
      if (starting || finishing) return;
      starting = true;
      try {
        const res = await api.post('/pacman/start', {}, { timeout: 15000 });
        if (disposed) return;
        sessionId = res.session_id;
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
        send('startError', { message: errText(e, 'Could not start the game.') });
      } finally {
        starting = false;
      }
      return;
    }

    if (msg.type === 'pacman:checkpoint') {
      if (!sessionId) return;
      try {
        await api.post('/pacman/checkpoint', {
          session_id: sessionId,
          level: Number(msg.level) || 0,
          score: Number(msg.score) || 0,
          elapsed_ms: Math.round(Number(msg.elapsed_ms) || 0),
          perfect_levels: Number(msg.perfect_levels) || 0,
          fruits: Number(msg.fruits) || 0,
          ghost4_levels: Number(msg.ghost4_levels) || 0,
        }, { timeout: 15000 });
      } catch (_) { /* the finish call re-sends the same stats */ }
      return;
    }

    if (msg.type === 'pacman:finish') {
      if (!sessionId || finishing) return;
      finishing = true;
      const current = sessionId;
      try {
        const res = await api.post('/pacman/finish', {
          session_id: current,
          level: Number(msg.level) || 0,
          score: Number(msg.score) || 0,
          elapsed_ms: Math.round(Number(msg.elapsed_ms) || 0),
          perfect_levels: Number(msg.perfect_levels) || 0,
          fruits: Number(msg.fruits) || 0,
          ghost4_levels: Number(msg.ghost4_levels) || 0,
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
        send('finishError', { message: errText(e, 'Reward could not be claimed. Try again.') });
      } finally {
        finishing = false;
      }
      return;
    }

    if (msg.type === 'pacman:back') {
      navigate('/spin');
    }
  }

  window.addEventListener('message', onMessage);
  onCleanup(() => {
    disposed = true;
    try { tg?.disableClosingConfirmation?.(); } catch (_) {}
    window.removeEventListener('message', onMessage);
  });
}
