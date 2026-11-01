import { store } from '../store.js?v=20261101a';
import { el, icon } from '../ui.js?v=20261101a';
import { haptic } from '../tg.js?v=20261101a';
import { navigate } from '../router.js?v=20261101a';
import * as globalChat from './globalChat.js?v=20261101a';

export async function render(container) {
  container.classList.add('lg-page');
  let active = 'chat';

  const tabBar = el('div', { class: 'lg-tabs' });
  const musicTab = el('button', {
    class: 'lg-tab' + (active === 'music' ? ' active' : ''),
    'aria-label': 'Music Room',
    onclick: function() { haptic('light'); switchTab('music'); },
  }, icon('volumeOn'), el('span', { text: 'MUSIC' }));

  const chatTab = el('button', {
    class: 'lg-tab' + (active === 'chat' ? ' active' : ''),
    'aria-label': 'Global Chat',
    onclick: function() { haptic('light'); switchTab('chat'); },
  }, icon('chat'), el('span', { text: 'GLOBAL CHAT' }));

  tabBar.append(musicTab, chatTab);

  const contentEl = el('div', { class: 'lg-content' });

  function switchTab(tab) {
    if (tab === active) return;
    active = tab;
    musicTab.classList.toggle('active', tab === 'music');
    chatTab.classList.toggle('active', tab === 'chat');
    contentEl.innerHTML = '';

    if (tab === 'music') {
      navigate('/music');
    } else {
      navigate('/chat');
    }
  }

  container.append(tabBar, contentEl);

  await globalChat.render(contentEl);
}
