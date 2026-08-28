import { el } from '../js/ui.js';
import { playPhaseNight, playPhaseDay, playKnifeKill, playGunKill,
         playLynch, playRoleReveal, playWin, playLose,
         playInnocent, playMafiaFound } from './sounds.js';

const wait = (ms) => new Promise(r => setTimeout(r, ms));

function overlay(classList = '') {
  const ov = el('div', { class: `mf-cine ${classList}`.trim() });
  document.body.append(ov);
  return ov;
}

export async function nightFall(dayNumber) {
  playPhaseNight();
  const ov = overlay('mf-cine-night');

  const sky = el('div', { class: 'mf-cine-sky' });
  const stars = el('div', { class: 'mf-cine-stars' },
    ...Array.from({ length: 30 }, (_, i) =>
      el('i', { style: `left:${(i * 37) % 100}%;top:${(i * 53) % 60}%;animation-delay:${(i % 7) * 0.15}s` })));
  const moon = el('div', { class: 'mf-cine-moon' });
  const title = el('div', { class: 'mf-cine-title' },
    el('span', { class: 'mf-cine-title-big', text: 'NIGHT FALLS' }),
    el('span', { class: 'mf-cine-title-sub', text: dayNumber > 1 ? `NIGHT ${dayNumber}` : 'The town sleeps' }));

  ov.append(sky, stars, moon, title);
  await wait(2400);
  ov.remove();
}

export async function dayBreak(dayNumber) {
  playPhaseDay();
  const ov = overlay('mf-cine-day');

  const sun = el('div', { class: 'mf-cine-sun' });
  const title = el('div', { class: 'mf-cine-title' },
    el('span', { class: 'mf-cine-title-big', text: 'DAY BREAKS' }),
    el('span', { class: 'mf-cine-title-sub', text: `DAY ${dayNumber}` }));

  ov.append(sun, title);
  await wait(2200);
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

export async function peacefulNight() {
  const ov = overlay('mf-cine-day');
  const title = el('div', { class: 'mf-cine-title' },
    el('span', { class: 'mf-cine-title-big', text: 'PEACEFUL NIGHT' }),
    el('span', { class: 'mf-cine-title-sub', text: 'No one was killed' }));
  ov.append(title);
  await wait(1800);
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
