import { t } from '../core/I18n.js';

const $ = (id) => document.getElementById(id);
const focusableSelector = 'a[href], button:not([disabled]):not([hidden]), input:not([disabled]):not([hidden]), select:not([disabled]):not([hidden])';

/** Index of the nearest place in a direction, where straight ahead beats diagonal; -1 if none. */
export function nearestAhead(from, places, direction) {
  const vertical = direction === 'up' || direction === 'down';
  const sign = direction === 'up' || direction === 'left' ? -1 : 1;
  let best = -1;
  let bestScore = Infinity;
  places.forEach((to, index) => {
    const ahead = (vertical ? to.y - from.y : to.x - from.x) * sign;
    const aside = Math.abs(vertical ? to.x - from.x : to.y - from.y);
    const score = ahead + aside * 2.5;
    if (ahead > 1 && score < bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

/**
 * Both title cards fill the screen and are clipped along the diagonal, so their boxes are
 * identical. Each counts as the half it shows, leaning to the side its boi stands on.
 */
export function titleCardPlace({ left, top, width, height }, second, columns) {
  return columns
    ? { x: left + width * (second ? 0.75 : 0.25), y: top + height / 2 }
    : { x: left + width * (second ? 0.55 : 0.45), y: top + height * (second ? 0.75 : 0.25) };
}

/** Where a control counts as being, which is not always the middle of its own box. */
function placeOf(el) {
  if (el.matches('.side-card')) {
    const columns = getComputedStyle(el).getPropertyValue('--split').trim() === 'columns';
    return titleCardPlace(el.getBoundingClientRect(), el.dataset.side === 'caprichoso', columns);
  }
  const { left, top, width, height } = (el.closest('.row') || el).getBoundingClientRect();
  // A pinned button floats over content that reads before it, so it belongs past the last of it.
  const pane = el.closest('.sheet-card > .solid-btn:last-child, .res-actions')?.parentElement;
  const unread = pane ? pane.scrollHeight - pane.clientHeight - pane.scrollTop : 0;
  return { x: left + width / 2, y: top + height / 2 + unread };
}

/**
 * ============================================================================
 *  SCREEN NAVIGATION & GAMEPAD / KEYBOARD FOCUS
 * ============================================================================
 *
 *  Manages visible UI screens, directional focus movement for controllers,
 *  and keyboard/gamepad focus-ring visibility.
 */
export function createScreenNavigator({ screens, getGame, onLeaveCalibrate }) {
  function visibleScreen() {
    return screens.find((id) => !$(id).classList.contains('hidden')) || null;
  }

  function controlsFor(screenId = visibleScreen()) {
    const screen = screenId ? $(screenId) : null;
    if (!screen) return [];
    return [...screen.querySelectorAll(focusableSelector)].filter((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });
  }

  function focusFirstControl(screenId = visibleScreen()) {
    const controls = controlsFor(screenId);
    if (controls.length && !controls.includes(document.activeElement)) {
      const first = controls.find((el) => 'first' in el.dataset) || controls[0];
      first.focus({ preventScroll: true });
    }
  }

  function show(id) {
    if (id !== 'calibrate') onLeaveCalibrate?.();
    for (const s of screens) $(s).classList.toggle('hidden', s !== id);
    requestAnimationFrame(() => focusFirstControl(id));
  }

  function hideAll() {
    onLeaveCalibrate?.();
    for (const s of screens) $(s).classList.add('hidden');
  }

  function moveGamepadFocus(direction) {
    const controls = controlsFor();
    if (!controls.length) return;
    const current = controls.includes(document.activeElement) ? document.activeElement : controls[0];
    if (current !== document.activeElement) {
      current.focus({ preventScroll: true });
      return;
    }

    const from = placeOf(current);
    const step = (pool) => pool[nearestAhead(from, pool.map(placeOf), direction)];
    // The two bois, and the toadas, are finished before focus leaves them.
    const group = current.closest('.side-picker, .song-list');
    let best = (group && step(controls.filter((el) => group.contains(el)))) || step(controls);

    const sign = direction === 'up' || direction === 'left' ? -1 : 1;
    const pane = current.closest('.sheet-card, .results');
    if (!best && pane && (direction === 'up' || direction === 'down')) {
      // Nothing further to land on, but there may be more to read.
      const before = pane.scrollTop;
      pane.scrollBy(0, sign * pane.clientHeight * 0.5);
      if (pane.scrollTop !== before) return;
    }
    if (!best) {
      const index = controls.indexOf(current);
      best = controls[(index + sign + controls.length) % controls.length];
    }
    best.focus({ preventScroll: false });
  }

  function gamepadBack() {
    const screen = visibleScreen();
    const game = getGame();
    if (screen === 'songs') show('menu');
    else if (screen === 'options' || screen === 'howto' || screen === 'calibrate') {
      onLeaveCalibrate?.();
      show(game?.state === 'paused' ? 'pause' : 'menu');
    } else if (screen === 'challenge') $('btn-decline').click();
    else if (screen === 'pause') $('btn-resume').click();
    else if (screen === 'results') $('btn-menu').click();
  }

  function bindGamepad(game) {
    let connectedGamepad = null;
    const renderGamepadStatus = () => {
      const status = $('gamepad-status');
      status.textContent = connectedGamepad
        ? t('gamepad.connected', {
          name: connectedGamepad.id,
          standard: connectedGamepad.mapping === 'standard' ? t('gamepad.standard') : '',
        })
        : t('gamepad.connect');
    };
    game.gamepad.onConnectionChange = (info) => {
      connectedGamepad = info;
      renderGamepadStatus();
    };
    window.addEventListener('bm:language', renderGamepadStatus);
    game.gamepad.onMenuAction = (action) => {
      document.body.classList.add('gamepad-active');
      if (action === 'options') {
        if (game.state === 'playing') {
          game.pause();
          show('pause');
        } else if (visibleScreen() === 'pause') {
          $('btn-resume').click();
        } else if (visibleScreen() === 'options' || visibleScreen() === 'howto' || visibleScreen() === 'calibrate') {
          gamepadBack();
        }
        return;
      }
      if (action === 'back') {
        gamepadBack();
        return;
      }
      if (action === 'confirm') {
        const controls = controlsFor();
        if (!controls.includes(document.activeElement)) focusFirstControl();
        else document.activeElement.click();
        return;
      }
      moveGamepadFocus(action);
    };
  }

  const keyboardNavigationKeys = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  window.addEventListener('keydown', (event) => {
    if (keyboardNavigationKeys.has(event.key)) document.body.classList.add('keyboard-active');
  });
  window.addEventListener('pointerdown', () => {
    document.body.classList.remove('keyboard-active', 'gamepad-active');
  }, { passive: true });

  return { show, hideAll, visibleScreen, bindGamepad };
}
