import { api } from '../js/api.js?v=20261126u';
import { store } from '../js/store.js?v=20261126u';
import { navigate, onCleanup } from '../js/router.js?v=20261126u';

export async function render(container) {
  let config = { cost: 40, balance: 0, best_score: 0 };
  let token = null;
  let starting = false;
  let disposed = false;

  const configPromise = api.get('/pacman/config')
    .then((res) => {
      config = { ...config, ...res };
      return config;
    })
    .catch(() => config);

  const iframe = document.createElement('iframe');
  iframe.className = 'pacman-frame';
  iframe.title = 'Pac-Man';
  iframe.src = '/pacman/game.html?v=20261126u';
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
        cost: cfg.cost,
        balance: cfg.balance,
        best_score: cfg.best_score || 0,
      });
      return;
    }

    if (msg.type === 'pacman:start') {
      if (starting) return;
      starting = true;
      try {
        const res = await api.post('/pacman/start', {}, { timeout: 15000 });
        if (disposed) return;
        token = res.token;
        config.balance = res.balance;
        send('started', { token: res.token, balance: res.balance });
        store.refreshMe();
      } catch (e) {
        send('startError', { message: e.message || 'Could not start the game.' });
      } finally {
        starting = false;
      }
      return;
    }

    if (msg.type === 'pacman:result') {
      if (!token) {
        send('rewardError', { message: 'Game session is missing.' });
        return;
      }
      const session = token;
      token = null;
      try {
        const res = await api.post('/pacman/result', {
          token: session,
          score: Number(msg.score) || 0,
          level: Number(msg.level) || 1,
        }, { timeout: 15000 });
        if (disposed) return;
        config.balance = res.balance_after;
        config.best_score = res.best_score;
        send('reward', res);
        store.refreshMe();
      } catch (e) {
        send('rewardError', { message: e.message || 'Reward could not be claimed.' });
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
    window.removeEventListener('message', onMessage);
  });
}
