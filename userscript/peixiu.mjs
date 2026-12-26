import { createGameAdapter } from '@toolbox/src/core/game.js';
import { createPeixiuDisplay } from '@toolbox/src/plugins/play-assist/peixiu/index.js';
import { isNativePokerTable } from '@toolbox/src/shared/poker-table-mode.js';
import { createRemakePeixiuView } from './peixiu/view.mjs';

export function installPeixiu(runtime, cards) {
  const { window, scope } = runtime;
  const classic = createGameAdapter(window, scope, null, { watchScene: false });
  const display = createPeixiuDisplay({
    window, document: window.document, scope,
    game: {
      ...classic, getScene: runtime.scene,
      getRemainingSlash: cards?.getRemainingSlash ?? classic.getRemainingSlash,
      getClass: name => name === 'GameContext' ? runtime.game : classic.getClass(name),
    },
  }, createRemakePeixiuView);
  let lastError = '';
  function update() {
    if (scope.closed) return;
    const scene = runtime.scene();
    try {
      display.update(scene, runtime.enabled('peixiuAssist') && !isNativePokerTable(scene));
      lastError = '';
    } catch (error) {
      display.clear();
      const message = String(error?.message ?? error);
      if (message !== lastError) window.console.error('[工具箱重制版] 裴秀辅助刷新失败', error);
      lastError = message;
    }
  }
  runtime.onSettings(key => { if (key === 'peixiuAssist') update(); });
  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', () => window.queueMicrotask(update));
  runtime.on(window.Laya?.stage, window.Laya?.Event?.RESIZE ?? 'resize', update);
  scope.interval(update, 150);
  update();
}
