import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BAD = re.compile('[\u2190-\u21ff\u25a0-\u25ff\u2600-\u27bf\U0001F000-\U0001FAFF]')


def test_pacman_sources_have_no_emoji_or_symbol_glyphs():
    files = list((ROOT / 'frontend' / 'pacman').glob('*'))
    files += list((ROOT / 'backend' / 'app' / 'pacman').glob('*.py'))
    offenders = []
    for path in files:
        if path.suffix not in ('.js', '.html', '.css', '.py'):
            continue
        text = path.read_text(encoding='utf-8')
        if BAD.search(text):
            offenders.append(str(path))
    assert offenders == []
