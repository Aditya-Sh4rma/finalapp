import * as globalChat from './globalChat.js?v=20261206fix4';

export async function render(container) {
  container.classList.add('lg-page');
  await globalChat.render(container);
}
