import { el, icon, openSheet } from './ui.js?v=20261126aa';

/* Shared bottom-sheet picker for filters and sorting.
   Native list rows, hairline separators, one quiet check mark. */
export function openOptionSheet({
  title,
  subtitle = '',
  options = [],
  value = null,
  onSelect,
  clearLabel = '',
  sheetClass = '',
}) {
  const list = el('div', { class: 'opt-list' });

  options.forEach((opt) => {
    const selected = opt.value === value;
    list.append(el('button', {
      class: 'opt-row' + (selected ? ' is-selected' : ''),
      type: 'button',
      'aria-pressed': String(selected),
      onclick: () => {
        ov.close();
        onSelect(opt.value);
      },
    },
      opt.color
        ? el('span', { class: 'opt-dot', style: `--oc:${opt.color}` })
        : opt.icon
          ? el('span', { class: 'opt-ic' }, icon(opt.icon, '', 1.9))
          : null,
      el('span', { class: 'opt-copy' },
        el('span', { class: 'opt-label', text: opt.label }),
        opt.sub ? el('span', { class: 'opt-sub', text: opt.sub }) : null),
      el('span', { class: 'opt-check' }, selected ? icon('check', '', 2.2) : null),
    ));
  });

  const content = el('div', { class: 'opt-sheet' },
    el('div', { class: 'opt-head' },
      el('h2', { class: 'opt-title', text: title }),
      subtitle ? el('p', { class: 'opt-sub', text: subtitle }) : null),
    list,
    clearLabel
      ? el('button', {
          class: 'opt-clear',
          type: 'button',
          text: clearLabel,
          onclick: () => { ov.close(); onSelect(null); },
        })
      : null,
  );

  const ov = openSheet(content, {
    sheetClass: 'opt-sheet-wrap' + (sheetClass ? ' ' + sheetClass : ''),
    snap: false,
  });
  return ov;
}
