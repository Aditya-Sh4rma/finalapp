import {
  copiesLabel,
  lockedCopiesMessage,
  normalizeSeries,
  rarityColorFor,
} from '../js/characterDetailMeta.js';

function equal(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test('copies badge uses separators and shows one copy', () => {
  equal(copiesLabel(1), '×1', 'one copy');
  equal(copiesLabel(12), '×12', 'twelve');
  equal(copiesLabel(1200), '×1,200', 'thousands');
});

Deno.test('locked copies toast uses the server count', () => {
  equal(
    lockedCopiesMessage(3),
    'No free copy right now. 3 locked in a trade or auction.',
    'three locked',
  );
  equal(
    lockedCopiesMessage(1200),
    'No free copy right now. 1,200 locked in a trade or auction.',
    'large locked count',
  );
});

Deno.test('series keeps stored casing except the apostrophe bug', () => {
  equal(
    normalizeSeries("Shikimori'S Not Just A Cutie"),
    "Shikimori's Not Just A Cutie",
    'shikimori',
  );
  equal(
    normalizeSeries('Kaguya-sama: Love Is War'),
    'Kaguya-sama: Love Is War',
    'unchanged series',
  );
  equal(normalizeSeries("Don'T Toy With Me"), "Don't Toy With Me", 'another apostrophe');
});

Deno.test('common rarity has fixed light and dark colors', () => {
  equal(rarityColorFor(1, 'sakura', '#5B8DEF'), '#9DB4FF', 'dark common');
  equal(rarityColorFor(1, 'ivory', '#5B8DEF'), '#3B5BDB', 'light common');
  equal(rarityColorFor(5, 'sakura', '#B18CFF'), '#B18CFF', 'astral stays');
});
