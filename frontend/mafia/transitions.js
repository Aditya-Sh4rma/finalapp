import { el } from '../js/ui.js?v=20261126ae';
import { playPhaseNight, playPhaseDay, playKnifeKill, playGunKill,
         playLynch, playRoleReveal, playWin, playLose,
         playInnocent, playMafiaFound } from './sounds.js?v=20261126ae';

const wait = (ms) => new Promise(r => setTimeout(r, ms));

function overlay(classList = '') {
  const ov = el('div', { class: `mf-cine ${classList}`.trim() });
  document.body.append(ov);
  return ov;
}

function skippable(ov, ms) {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    ov.addEventListener('pointerdown', finish, { once: true });
    setTimeout(finish, ms);
  });
}

function letterTitle(text, cls = '') {
  const wrap = el('div', { class: `mf-title-letters ${cls}`.trim() });
  [...text].forEach((ch, i) => {
    wrap.append(el('span', {
      class: 'mf-lt',
      style: `animation-delay:${(i * 0.09).toFixed(2)}s`,
      text: ch === ' ' ? '\u00A0' : ch,
    }));
  });
  return wrap;
}

function skyline(mode) {
  const town = el('div', { class: `mf-skyline ${mode}` });
  const heights = [44, 66, 34, 80, 52, 70, 38];
  heights.forEach((h, i) => {
    const b = el('div', { class: `mf-bk b${i}`, style: `height:${h}px` });
    const wins = Math.max(1, Math.floor(h / 16));
    for (let w = 0; w < wins; w++) {
      const lit = mode === 'night' && Math.random() < 0.3;
      b.append(el('i', {
        class: 'mf-win' + (lit ? ' lit' : ''),
        style: `animation-delay:${(Math.random() * 2.5).toFixed(1)}s`,
      }));
    }
    town.append(b);
  });
  return town;
}

function starField(count) {
  const wrap = el('div', { class: 'mf-scene-stars' });
  for (let i = 0; i < count; i++) {
    const depth = i % 3 === 0 ? 'd3' : i % 2 === 0 ? 'd2' : 'd1';
    wrap.append(el('i', {
      class: `mf-star ${depth}`,
      style: `left:${(i * 37) % 100}%;top:${(i * 53) % 55}%;animation-delay:${(i % 9) * 0.35}s;animation-duration:${(2 + (i % 3))}s`,
    }));
  }
  return wrap;
}

export async function nightFall(dayNumber) {
  playPhaseNight();
  const ov = overlay('mf-cine-scene mf-scene-night');

  const moon = el('div', { class: 'mf-scene-moon' },
    el('i', { class: 'mf-moon-halo h1' }),
    el('i', { class: 'mf-moon-halo h2' }));

  const fog = el('div', { class: 'mf-scene-fog' },
    el('i', { class: 'f1' }),
    el('i', { class: 'f2' }));

  const scene = el('div', { class: 'mf-scene' },
    starField(36), moon, fog, skyline('night'));

  const titleBox = el('div', { class: 'mf-cine-titlebox' },
    letterTitle('NIGHT FALLS'),
    el('div', { class: 'mf-cine-title-sub', style: 'animation-delay:.8s' },
      el('span', { class: 'mf-sub-line' }),
      el('span', { text: dayNumber > 1 ? `NIGHT ${dayNumber}` : 'NIGHT 1' }),
      el('span', { class: 'mf-sub-line' })),
    el('div', { class: 'mf-cine-tagline', style: 'animation-delay:1.3s',
                text: 'The town sleeps. Someone won\u2019t...' }));

  const hint = el('div', { class: 'mf-skip-hint', text: 'tap to continue' });

  ov.append(scene, titleBox, hint);
  await skippable(ov, 3600);
  ov.remove();
}

export async function dayBreak(dayNumber) {
  playPhaseDay();
  const ov = overlay('mf-cine-scene mf-scene-day');

  const sun = el('div', { class: 'mf-scene-sun' },
    el('i', { class: 'mf-sun-rays' }),
    el('i', { class: 'mf-sun-core' }),
    el('i', { class: 'mf-sun-glow' }));

  const clouds = el('div', { class: 'mf-scene-clouds' },
    el('i', { class: 'mf-cloud c1' }),
    el('i', { class: 'mf-cloud c2' }),
    el('i', { class: 'mf-cloud c3' }));

  const scene = el('div', { class: 'mf-scene' }, clouds, sun, skyline('day'));

  const titleBox = el('div', { class: 'mf-cine-titlebox' },
    letterTitle('DAY BREAKS'),
    el('div', { class: 'mf-cine-title-sub', style: 'animation-delay:.8s' },
      el('span', { class: 'mf-sub-line' }),
      el('span', { text: `DAY ${dayNumber}` }),
      el('span', { class: 'mf-sub-line' })),
    el('div', { class: 'mf-cine-tagline', style: 'animation-delay:1.3s',
                text: 'The town awakens. Find the liars.' }));

  const hint = el('div', { class: 'mf-skip-hint', text: 'tap to continue' });

  ov.append(scene, titleBox, hint);
  await skippable(ov, 3200);
  ov.remove();
}

export async function peacefulNight() {
  const ov = overlay('mf-cine-scene mf-scene-night');

  const moon = el('div', { class: 'mf-scene-moon' },
    el('i', { class: 'mf-moon-halo h1' }),
    el('i', { class: 'mf-moon-halo h2' }));

  const scene = el('div', { class: 'mf-scene' },
    starField(24), moon, skyline('night'));

  const titleBox = el('div', { class: 'mf-cine-titlebox' },
    letterTitle('PEACEFUL NIGHT'),
    el('div', { class: 'mf-cine-tagline', style: 'animation-delay:1s',
                text: 'No one was killed. The doctor smiles.' }));

  ov.append(scene, titleBox);
  await skippable(ov, 2600);
  ov.remove();
}

export async function killReveal(name, method, avatarEl) {
  const ov = overlay('mf-cine-kill');
  const vignette = el('div', { class: 'mf-cine-vignette' });
  const flash = el('div', { class: 'mf-cine-flash' });

  if (method === 'gun') {
    playGunKill();
    flash.classList.add('mf-flash-gun');
  } else {
    playKnifeKill();
    flash.classList.add('mf-flash-knife');
  }

  const victim = el('div', { class: 'mf-cine-victim' },
    avatarEl ? avatarEl.cloneNode(true) : el('span', { class: 'mf-cine-victim-emoji', text: '👤' }),
    el('span', { class: 'mf-cine-victim-name', text: name }));
  victim.classList.add(method === 'gun' ? 'mf-victim-gun' : 'mf-victim-knife');

  const label = el('div', { class: 'mf-cine-kill-label' },
    el('span', { class: 'mf-kill-line1', text: `${name} was eliminated` }),
    el('span', { class: 'mf-kill-line2', text: method === 'gun' ? 'SHOT in the night' : 'SLAIN in the night' }));

  ov.append(vignette, flash, victim, label);
  ov.classList.add('mf-shake');

  await wait(2600);
  ov.remove();
}

export async function lynchReveal(name, votes, avatarEl) {
  playLynch();
  const ov = overlay('mf-cine-kill');

  const victim = el('div', { class: 'mf-cine-victim' },
    avatarEl ? avatarEl.cloneNode(true) : el('span', { class: 'mf-cine-victim-emoji', text: '👤' }),
    el('span', { class: 'mf-cine-victim-name', text: name }));
  victim.classList.add('mf-victim-lynch');

  const label = el('div', { class: 'mf-cine-kill-label' },
    el('span', { class: 'mf-kill-line1', text: 'THE TOWN HAS DECIDED' }),
    el('span', { class: 'mf-kill-line2', text: `${name} eliminated • ${votes} votes` }));

  ov.append(victim, label);
  await wait(2400);
  ov.remove();
}

export async function roleReveal(roleInfo, isMafiaTeam) {
  playRoleReveal();
  const ov = overlay('mf-cine-role');

  const card = el('div', { class: `mf-role-card${isMafiaTeam ? ' mf-role-mafia' : ' mf-role-town'}` },
    el('div', { class: 'mf-role-shine' }),
    el('div', { class: 'mf-role-emoji', text: roleInfo.emoji || '👤' }),
    el('div', { class: 'mf-role-name', text: (roleInfo.name || '').toUpperCase() }),
    el('div', { class: 'mf-role-team', text: isMafiaTeam ? 'MAFIA TEAM' : 'TOWN TEAM' }),
    el('div', { class: 'mf-role-desc', text: roleInfo.description || '' }),
  );

  ov.append(card);
  await new Promise(resolve => {
    card.addEventListener('click', resolve, { once: true });
    setTimeout(resolve, 4500);
  });
  ov.remove();
}

export async function detectiveResult(isMafia) {
  if (isMafia) {
    playMafiaFound();
  } else {
    playInnocent();
  }
  const ov = overlay('mf-cine-day');
  const title = el('div', { class: 'mf-cine-title' },
    el('span', { class: `mf-cine-title-big ${isMafia ? 'mf-text-red' : 'mf-text-green'}`,
                 text: isMafia ? 'MAFIA!' : 'INNOCENT' }),
    el('span', { class: 'mf-cine-title-sub', text: 'Investigation result' }));
  ov.append(title);
  await wait(1600);
  ov.remove();
}

export async function winScreen(winner, youWon, reward, playerName) {
  if (youWon) {
    playWin();
  } else {
    playLose();
  }
  const ov = overlay('mf-cine-day');

  const card = el('div', { class: `mf-win-card${youWon ? ' mf-win-victory' : ' mf-win-defeat'}` },
    el('div', { class: 'mf-win-title' },
      youWon ? '🏆 VICTORY' : '💀 DEFEAT'),
    el('div', { class: 'mf-win-team', text: winner === 'mafia' ? 'MAFIA WINS' : 'TOWN WINS' }),
    youWon && reward
      ? el('div', { class: 'mf-win-reward' },
          el('span', { class: 'mf-win-coin' }),
          el('span', { text: `+${reward}` }))
      : null,
    el('div', { class: 'mf-win-sub',
                text: youWon ? 'Your team prevailed!' : 'Better luck next time...' }),
  );

  if (youWon) {
    card.append(...confetti());
  }

  ov.append(card);
  await new Promise(resolve => {
    card.addEventListener('click', resolve, { once: true });
    setTimeout(resolve, 5000);
  });
  ov.remove();
}

function confetti() {
  const colors = ['#F1C40F', '#E74C3C', '#3498DB', '#2ECC71', '#9B59B6', '#E67E22'];
  return Array.from({ length: 18 }, (_, i) =>
    el('i', {
      class: 'mf-win-confetti',
      style: `left:${5 + Math.random() * 90}%;background:${colors[i % colors.length]};animation-delay:${(Math.random() * 0.5).toFixed(2)}s;animation-duration:${(1.4 + Math.random() * 0.9).toFixed(2)}s`,
    }));
}
