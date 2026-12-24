import { nativeBox } from './card-reveals.js';

// Classic assigns the same target context to the seat layer and the self
// controller in succession. During that handoff a lit OK may be stale.
export function targetContexts(scene, self) {
  const seats = scene?.seatContainer;
  const refs = [seats?.SelectContext, seats?.selectContext, self?.SelectSeatContext, self?.selectSeatContext];
  const targets = refs.find(Boolean);
  return { targets, mismatch: refs.some(ref => ref && ref !== targets) };
}

// Hand and equipment faces can be flat textures rather than display nodes.
export function visibleCardBox(window, ui) {
  if (!ui || ui.drawed === false || ui.destroyed || ui.Visible === false || ui.visible === false) return null;
  const face = ui.isFlat && ui.bmpFace;
  if (face?.renderVisible === false) return null;
  if (face?.render && face.renderWidth > 0 && face.renderHeight > 0) {
    const x = face.renderX - (face.AnchorsX || 0) * face.renderWidth;
    const y = face.renderY - (face.AnchorsY || 0) * face.renderHeight;
    return nativeBox(window, face.render, x, y, face.renderWidth, face.renderHeight);
  }
  if (typeof ui.render?.localToGlobal !== 'function') return nativeBox(window, ui);
  return nativeBox(window, ui.render, ui.renderX, ui.renderY,
    ui.width * (ui.renderScaleX ?? 1), ui.height * (ui.renderScaleY ?? 1));
}

export function visiblePortraitBox(window, ui) {
  if (!ui || ui.destroyed || ui.visible === false || ui._visible === false) return null;
  const avatar = ui.seatAvatar ?? ui.SeatAvatar;
  if (!avatar || avatar.parent === null || avatar.displayedInStage === false || avatar.alpha === 0) return null;
  const clip = avatar.scrollRect;
  return nativeBox(window, avatar, clip?.x, clip?.y, clip?.width, clip?.height);
}

export function visibleButtonBox(window, bar, button) {
  if (!button || button.destroyed || button.visible === false || button._visible === false || button.renderVisible === false) return null;
  if (button.render && [button.renderX, button.renderY, button.renderWidth, button.renderHeight].every(Number.isFinite)) {
    return nativeBox(window, button.render, button.renderX, button.renderY, button.renderWidth, button.renderHeight);
  }
  return nativeBox(window, button) ?? (bar && [button.x, button.y, button.width, button.height].every(Number.isFinite)
    ? nativeBox(window, bar, button.x, button.y, button.width, button.height) : null);
}
