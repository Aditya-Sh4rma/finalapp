import * as globalChat from './globalChat.js?v=20261125g';

export async function render(container) {
  container.classList.add('lg-page');
  await globalChat.render(container);
}
