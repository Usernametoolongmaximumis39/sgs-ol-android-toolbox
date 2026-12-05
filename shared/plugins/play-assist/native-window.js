import { findNativeListenerOwner } from '../../shared/native-manager.js';
import { read } from '../../shared/safe-read.js';

export function shownBattleWindow(ctx, stage, scene, name) {
  const dispatcher = scene.ged || read(() => ctx.game.getDispatcher());
  const manager = findNativeListenerOwner(dispatcher, ['OPEN_WINDOW'], caller => !!caller?.gamePopUpWindowDict);
  const windows = manager?.gamePopUpWindowDict;
  const layer = stage?.getChildByName?.('WindowLayer');
  const win = windows?.getStringKey?.(name) || windows?.get?.(name)
    || layer?.getChildByName?.(name) || stage?.getChildByName?.(name);
  if (!win?.parent || win.isClosing || win.closeing || win.loading || win.IsLoading) return null;
  for (let node = win; node; node = node.parent) if (node.destroyed || node.visible === false) return null;
  return win;
}
