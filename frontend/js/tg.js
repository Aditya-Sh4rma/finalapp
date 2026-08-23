const tg = window.Telegram?.WebApp;

export function isTelegram() {
  return !!(tg && tg.initData);
}

export function initData() {
  return tg ? (tg.initData || '') : '';
}

export function init() {
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    tg.setHeaderColor('#0B0A14');
    tg.setBackgroundColor('#0B0A14');
    if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
  } catch (e) {
    console.warn('Telegram init warning', e);
  }
}

export function haptic(type = 'light') {
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (['error', 'success', 'warning'].includes(type)) {
      tg.HapticFeedback.notificationOccurred(type);
    } else {
      tg.HapticFeedback.impactOccurred(type);
    }
  } catch (_) {}
}
