import { store } from '../store.js';
import { el, icon } from '../ui.js';
import { haptic } from '../tg.js';
import { globalChat } from './globalChat.js';

export async function render(container) {
  container.classList.add('lg-page');
  let active = 'chat';

  /* ---- segmented tab bar ---- */
  const tabBar = el('div', { class: 'lg-tabs' });
  const musicTab = el('button', {
    class: 'lg-tab' + (active === 'music' ? ' active' : ''),
    'aria-label': 'Music Room',
    onclick: () => { haptic('light'); switchTab('music'); },
  }, icon('volumeOn'), el('span', { text: 'MUSIC' }));

  const chatTab = el('button', {
    class: 'lg-tab' + (active === 'chat' ? ' active' : ''),
    'aria-label': 'Global Chat',
    onclick: () => { haptic('light'); switchTab('chat'); },
  }, icon('chat'), el('span', { text: 'GLOBAL CHAT' }));

  tabBar.append(musicTab, chatTab);

  /* ---- content host ---- */
  const contentEl = el('div', { class: 'lg-content' });

  async function switchTab(tab) {
    if (tab === active) return;
    active = tab;
    musicTab.classList.toggle('active', tab === 'music');
    chatTab.classList.toggle('active', tab === 'chat');
    contentEl.innerHTML = '';

    if (tab === 'music') {
      renderMusicPlaceholder(contentEl);
    } else {
      await globalChat.render(contentEl);
    }
  }

  container.append(tabBar, contentEl);

  /* ---- initial ---- */
  await globalChat.render(contentEl);
}

function renderMusicPlaceholder(host) {
  host.append(
    el('div', { class: 'lg-placeholder' },
      el('div', { class: 'lg-ph-art' },
        el('div', { class: 'lg-disc' },
          el('div', { class: 'lg-disc-inner' },
            ...[0, 1, 2, 3, 4].map(i =>
              el('i', { style: `animation-delay:${i * 0.15}s` }))),
          el('div', { class: 'lg-disc-dot' }))),
      el('div', { class: 'lg-ph-title', text: 'MUSIC ROOM' }),
      el('div', { class: 'lg-ph-sub', text: 'Listen together in perfect sync' }),
      el('div', { class: 'lg-ph-badge' }, '🎧 COMING SOON'),
    ),
  );
}
