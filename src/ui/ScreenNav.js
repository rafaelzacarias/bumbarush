import { t } from '../core/I18n.js';

const $ = (id) => document.getElementById(id);
const focusableSelector = 'button:not([disabled]):not([hidden]), input:not([disabled]):not([hidden]), select:not([disabled]):not([hidden])';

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

    const from = current.getBoundingClientRect();
    const fx = from.left + from.width / 2;
    const fy = from.top + from.height / 2;
    const vertical = direction === 'up' || direction === 'down';
    const sign = direction === 'up' || direction === 'left' ? -1 : 1;
    let best = null;
    let bestScore = Infinity;
    for (const candidate of controls) {
      if (candidate === current) continue;
      const rect = candidate.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - fx;
      const dy = rect.top + rect.height / 2 - fy;
      const primary = vertical ? dy : dx;
      if (primary * sign <= 1) continue;
      const cross = vertical ? dx : dy;
      const score = Math.abs(primary) + Math.abs(cross) * 2.5;
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best && vertical) {
      // Nothing further to land on, but there may be more to read.
      const pane = current.closest('.sheet-card') || $(visibleScreen());
      const from = pane.scrollTop;
      pane.scrollBy(0, sign * pane.clientHeight * 0.5);
      if (pane.scrollTop !== from) return;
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
    } else if (screen === 'pause') $('btn-resume').click();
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
