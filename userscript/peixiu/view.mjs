import { caifengContext, cardSuit, gameCanvas, isSelectable, isSelected } from '@toolbox/src/plugins/play-assist/peixiu/native.js';
import { DIRECTIONS } from '@toolbox/src/plugins/play-assist/peixiu/routes.js';
import { canvasTurn } from '@toolbox/src/shared/card-reveals.js';
import { battleObstacles, boundsIn, height, mapLayout, placeSuits } from './layout.mjs';
import { createRouteLabels } from './routes.mjs';

const SUITS = [3, 1, 4, 2].map(id => DIRECTIONS[id - 1]);
const NORMAL = 'seatui_btns_cancel', ACTIVE = 'seatui_btns_confirm', DISABLED = 'seatui_btns_cancel_gray';

// The game paints the controls. Expose the same actions to the browser's
// keyboard and accessibility tree without intercepting a canvas tap.
function accessibility({ window, document, scope }) {
  if (window.conch || !document?.body?.attachShadow) return null;
  const host = document.createElement('div'), routes = document.createElement('ol');
  const group = document.createElement('div');
  routes.setAttribute('aria-label', '地图走法');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', '采风花色快捷选牌');
  host.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);pointer-events:none';
  host.append(routes, group);
  document.body.append(host);
  scope.add(() => host.remove());
  return { group, routes };
}

export function createRemakePeixiuView(ctx, onSuit, battle) {
  const { window, document, scope } = ctx, laya = window.Laya, owner = battle.scene;
  const bounds = (node, rect) => boundsIn(laya, owner, node, rect);
  const root = owner.addChild(new laya.Sprite());
  root.name = 'sgs-remake-peixiu';
  root.zOrder = 10000;
  root.mouseEnabled = root.mouseThrough = true;
  scope.add(() => { if (!root.destroyed) root.destroy(true); });
  const routes = root.addChild(new laya.Sprite()), locks = root.addChild(new laya.Sprite());
  routes.mouseEnabled = locks.mouseEnabled = false;
  const accessible = accessibility(ctx);
  const updateRoutes = createRouteLabels(laya, routes, accessible?.routes);
  const suits = root.addChild(new laya.Sprite());
  suits.name = 'sgs-remake-peixiu-suits';
  suits.mouseEnabled = suits.mouseThrough = true;
  suits.visible = false;
  const group = accessible?.group, buttons = [], badges = new Map();
  let fit = null, size = 0;

  function createButtons() {
    const classes = laya.ClassUtils?._classMap;
    const NativeButton = classes?.SgsAppTabSquareButton ?? classes?.SgsAppTabButton;
    if (!NativeButton) return;
    for (const { suit, symbol, name } of SUITS) {
      const button = new NativeButton();
      suits.addChild(button);
      button.init(NORMAL, NORMAL, ACTIVE, DISABLED, ACTIVE, DISABLED, ACTIVE);
      button.Anchors?.(0, 0);
      button.name = 'sgs-remake-peixiu-suit-' + suit;
      button.labelPadding = '0,0,0,0';
      button.label = symbol;
      button.labelFont = 'Segoe UI Symbol, Microsoft YaHei, sans-serif';
      const ink = suit <= 2 ? '#9e2925' : '#2e241b';
      button.labelColors = [ink, ink, ink, '#90877a', ink].join(',');
      button.labelStroke = 2;
      button.strokeColors = '#f5dfb0,#f5dfb0,#fff0bd,#c0b9ab,#fff0bd';
      button.selectedEnabled = true;
      button.ToolTip = '点选' + name + '，右键或长按选其余花色';
      const click = (inverse, detail = 1, context, selector) => onSuit(suit, inverse, { currentTarget: button, detail }, context, selector);
      let held = false, context, selector;
      button.on(laya.Event.CLICK, button, () => {
        if (!held && canPick(button)) click(false, 1, context, selector);
        held = false;
        context = selector = undefined;
      });
      const item = { suit, symbol, button, pressed: '' };
      buttons.push(item);
      if (group) {
        const proxy = item.proxy = document.createElement('button');
        proxy.type = 'button';
        proxy.setAttribute('aria-label', '选中或取消' + name + '，Shift+Enter 选其余花色');
        group.append(proxy);
        scope.listen(proxy, 'click', () => click(false, 0));
        scope.listen(proxy, 'keydown', event => {
          if (event.shiftKey && event.key === 'Enter' && !event.repeat) { event.preventDefault(); click(true, 0); }
        });
        const markFocus = () => { if (button.textField) button.textField.underline = document.activeElement === proxy; };
        scope.listen(proxy, 'focus', markFocus);
        scope.listen(proxy, 'blur', markFocus);
      }
      // Conch delivers touch gestures to Laya without a browser canvas event path.
      if (window.conch || !document?.addEventListener) {
        let timer;
        const cancel = () => { window.clearTimeout(timer); timer = undefined; };
        button.on(laya.Event.MOUSE_DOWN, button, () => {
          cancel();
          held = false;
          context = caifengContext(battle.hand);
          selector = context?.CardSelector;
          timer = window.setTimeout(() => {
            // Swallow the release click even if the prompt changed during the hold.
            held = true;
            if (context && canPick(button)) click(true, 1, context, selector);
          }, 500);
        });
        button.on(laya.Event.MOUSE_OUT, button, cancel);
        button.on(laya.Event.MOUSE_UP, button, cancel);
        scope.add(cancel);
      }
    }
  }

  function updateSuits(next, cards, locked) {
    fit = next;
    if (fit && !buttons.length) createButtons();
    suits.visible = Boolean(fit && buttons.length);
    if (group) group.hidden = !suits.visible;
    if (!suits.visible) return;
    suits.pos(fit.left, fit.top);
    suits.size(fit.right - fit.left, fit.size);
    const eligible = cards.filter(({ ui, id }) => !locked.has(id) && isSelectable(ui, battle.hand));
    buttons.forEach((item, index) => {
      const { button, proxy, suit, symbol } = item;
      button.pos(index * (fit.size + fit.gap), 0);
      if (size !== fit.size) {
        button.size(fit.size, fit.size);
        button.labelSize = Math.round(fit.size * .62);
      }
      const matching = eligible.filter(({ ui }) => cardSuit(ui) === suit);
      const selected = matching.filter(({ ui }) => isSelected(ui)).length;
      const pressed = selected === 0 ? 'false' : selected === matching.length ? 'true' : 'mixed';
      if (item.pressed !== pressed) {
        item.pressed = pressed;
        button.selected = selected > 0;
        button.label = pressed === 'mixed' ? symbol + '·' : symbol;
        proxy?.setAttribute('aria-pressed', pressed);
      }
      if (button.enabled !== Boolean(eligible.length)) button.enabled = Boolean(eligible.length);
      if (proxy) proxy.disabled = !eligible.length;
    });
    size = fit.size;
  }

  function updateLocks(cards, locked) {
    const seen = new Set();
    for (const { id, ui, inHand } of cards) {
      if (!locked.has(id)) continue;
      const box = bounds(ui.bmpFace) ?? bounds(ui);
      if (!box) continue;
      seen.add(id);
      let badge = badges.get(id);
      if (!badge) {
        badge = locks.addChild(new laya.Text());
        Object.assign(badge, { text: '锁', color: '#f6dda0', stroke: 3, strokeColor: '#46321c', bold: true, mouseEnabled: false });
        badges.set(id, badge);
      }
      badge.fontSize = Math.max(12, Math.min(24, Math.round(height(box) * .16)));
      badge.pos(inHand ? box.left + 3 : box.right - badge.fontSize - 3,
        inHand ? box.bottom - badge.fontSize - 4 : (box.top + box.bottom - badge.fontSize) / 2);
    }
    for (const [id, badge] of badges) if (!seen.has(id)) { badge.destroy(); badges.delete(id); }
  }

  function canPick(control) {
    return !scope.closed && suits.visible && !control.destroyed && control.enabled && buttons.some(item => item.button === control);
  }
  function suitHit(event, x, y) {
    if (!fit || !suits.visible || window.conch) return null;
    const canvas = gameCanvas(window);
    if (!canvas || event.target !== canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    let u = (x - rect.left) / rect.width, v = (y - rect.top) / rect.height;
    const turn = canvasTurn(window);
    if (turn === 90) [u, v] = [v, 1 - u];
    else if (turn === 270) [u, v] = [1 - v, u];
    else if (turn === 180) [u, v] = [1 - u, 1 - v];
    const local = suits.globalToLocal(new laya.Point(u * laya.stage.width, v * laya.stage.height));
    const item = buttons.find(({ button }) => local.x >= button.x && local.x < button.x + fit.size);
    return item && local.y >= 0 && local.y < fit.size && canPick(item.button) ? { control: item.button, suit: item.suit } : null;
  }
  return { canPick, suitHit, render({ state, cards, locked, map, bar, confirm, plan, routePicks, activeFocus }) {
    const table = (map || confirm) && bounds(laya.stage);
    const obstacles = table ? battleObstacles(bounds, state, bar, cards) : [];
    updateSuits(confirm && placeSuits(bounds(confirm.button), table, obstacles), cards, locked);
    const layout = routePicks?.length && mapLayout(bounds, map, table, fit ? [...obstacles, fit] : obstacles);
    updateRoutes(layout, plan, routePicks, activeFocus);
    updateLocks(state.modal ? [] : cards, locked);
  } };
}
