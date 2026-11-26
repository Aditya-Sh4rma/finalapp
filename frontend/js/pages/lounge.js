import * as globalChat from './globalChat.js?v=20261126k';

export async function render(container) {
  container.classList.add('lg-page');
  await globalChat.render(container);
}
