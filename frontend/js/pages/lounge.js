import { store } from '../store.js';
import { el, icon } from '../ui.js';
import { haptic } from '../tg.js';
import * as globalChat from './globalChat.js';
import * as musicLobby from '../../music/lobby.js';

export async function render(container) {
  container.classList.add('lg-page');
  let active = 'chat';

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

  const contentEl = el('div', { class: 'lg-content' });

  async function switchTab(tab) {
    if (tab === active) return;
    active = tab;
    musicTab.classList.toggle('active', tab === 'music');
    chatTab.classList.toggle('active', tab === 'chat');
    contentEl.innerHTML = '';

    if (tab === 'music') {
      await musicLobby.render(contentEl);
    } else {
      await globalChat.render(contentEl);
    }
  }

  container.append(tabBar, contentEl);

  await globalChat.render(contentEl);
}
