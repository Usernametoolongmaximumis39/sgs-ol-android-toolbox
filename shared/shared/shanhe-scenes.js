export const SHANHE_MAP_SCENES = new Set(['RogueLikeBigMapScene', 'RogueSmallMapScene']);
export const SHANHE_BATTLE_SCENE = 'RogueLikeGameScene';
export const SHANHE_MAP_LABEL_LAYER = 'sgs-shanhetu-labels-v2';

export function isShanheBattle(scene) {
  return (scene?.SceneName || scene?.sceneName || scene?.name) === SHANHE_BATTLE_SCENE;
}

// A native seat can receive cards, a countdown and a deal prompt before its
// general is assigned. A chapter wallpaper ID is not a seat readiness signal.
export function isShanheSeatPending(scene, ui) {
  try {
    if (!isShanheBattle(scene) || scene.IsViewer) return false;
    if (scene.destroyed || scene.initialized === false || !ui || ui.destroyed) return true;
    const seat = ui.Seat ?? ui.seat;
    if (!seat || seat.destroyed) return true;
    // Some clients only expose the hand and omit the general model entirely.
    if (!('General' in seat)) return false;
    const general = seat.General;
    if (!general || general.destroyed) return true;
    return 'seatAvatar' in ui && (!ui.seatAvatar || ui.seatAvatar.destroyed || ui.seatAvatar.generalCard !== general);
  } catch { return true; }
}

// The scene sets initialized before creating its children. Hand cards and
// seat controllers can already exist while the Rogue fight data is pending.
export function isShanheBattlePending(scene) {
  if (!isShanheBattle(scene)) return false;
  try {
    if (scene.destroyed || scene.initialized === false || scene.waitFightId === true) return true;
    const manager = scene.gameManager;
    if ('gameManager' in scene && !manager) return true;
    if ((manager?.GameStartPlay ?? manager?.gameStartPlay) === false) return true;
    const ui = scene.SelfSeatUi ?? scene.selfSeatUI;
    if (!ui) return !scene.IsViewer && ('SelfSeatUi' in scene || 'selfSeatUI' in scene || 'seatContainer' in scene);
    const seat = ui.Seat ?? ui.seat;
    return ui.destroyed === true || seat?.destroyed === true || !seat?.General ||
      ('seatAvatar' in ui && (!ui.seatAvatar || ui.seatAvatar.destroyed || ui.seatAvatar.generalCard !== seat.General));
  } catch {
    // A native getter can depend on a seat container still being built.
    return true;
  }
}
