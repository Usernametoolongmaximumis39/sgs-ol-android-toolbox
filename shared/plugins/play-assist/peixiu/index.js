import { ResourceScope } from '../../../core/resources.js';
import { read } from '../../../shared/safe-read.js';
import { available, equip as isEquipCard } from '../strategies.js';
import {
  actionBar, caifengContext, cardAt, cardSuit, confirmButton, gameCanvas, isSelected,
  openMap, ownedCards, readBattle, routeObstacles, selectSuit, setSelection, suitGeometry,
} from './native.js';
import { createOverlay, mapBoxes } from './overlay.js';
import { isSlashCard, planRoutePicks, readCard } from './plays.js';
import { planRoutes, readBoard } from './routes.js';
import { hasTrickTarget, targetSeats } from './targets.js';

const HOLD_MS = 500;
const RELEASE_MS = 500;
const NON_DEAL_PURPOSES = new Set(['discard', 'give', 'keep', 'pindian']);
const touchAt = (touches, id) => Array.from(touches).find(touch => touch.identifier === id);

function createClassicPresentation(ctx, onSuit) {
  const overlay = createOverlay(ctx, onSuit);
  return { ...overlay, render({ state, cards, locked, map, bar, confirm, plan, cityCount, routePicks, activeFocus }) {
    const boxes = map && mapBoxes(ctx.window, map);
    const obstacles = boxes && cityCount || confirm ? routeObstacles(ctx.window, state, bar, cards) : [];
    overlay.updateSuits(confirm && suitGeometry(ctx.window, state, confirm), cards, locked, boxes, obstacles);
    overlay.updateRoutes(boxes, plan, cityCount, obstacles, routePicks, activeFocus);
    overlay.updateLocks(state.modal ? [] : cards, locked);
  } };
}

function bindBattle(ctx, battle, createPresentation) {
  const { document, scope, window } = ctx;
  const locked = new Set();
  const overlay = createPresentation(ctx, onSuit, battle);
  let previousMap, previousConfig, previousState, plan, cityCount = 0;
  const unavailableIds = new Set();
  let slashLeft = Infinity;
  let focusRefresh = null;
  let press, releaseTail, heldControl;

  function releasePress() {
    press?.cancelTimer();
    press = null;
  }
  function releaseClick() {
    releaseTail?.();
    releaseTail = null;
    heldControl = null;
  }
  function render(state) {
    if (scope.closed) return;
    const cards = ownedCards(state.hand);
    const present = new Set(cards.map(card => card.id));
    for (const id of locked) if (!present.has(id)) locked.delete(id);
    const active = !state.modal;
    const cardContext = state.hand?.SelectContext ?? state.hand?.selectCardContext ?? state.hand?.selectContext ?? null;
    const purpose = read(() => cardContext?.Purpose);
    const ownTurn = state.ownTurn || purpose === 'deal';
    if (!ownTurn) {
      unavailableIds.clear();
      slashLeft = Infinity;
    }
    const map = active && openMap({ ...state, ownTurn });
    if (map) {
      const info = map.mapState;
      const drawn = Array.isArray(info.drawnCells) ? info.drawnCells : [];
      const key = [info.mapId, info.currentPos, ...drawn].join(',');
      if (map !== previousMap || info.mapConfig !== previousConfig || key !== previousState) {
        previousMap = map; previousConfig = info.mapConfig; previousState = key;
        const board = readBoard(info);
        plan = planRoutes(board);
        cityCount = board?.count ?? 0;
      }
    } else previousMap = null;
    const picking = active && caifengContext(state.hand);
    const bar = map || picking ? actionBar(state.self) : null;
    const confirm = picking && confirmButton(bar);
    let routePicks = null;
    let activeFocus = null;
    if (map && cityCount && plan?.covered === cityCount && plan.paths.length) {
      const seatContext = read(() => state.self?.SelectSeatContext ?? state.self?.selectSeatContext) ?? null;
      const cardSkill = read(() => Number(cardContext?.Skill?.SkillId ?? cardContext?.Skill?.ID));
      const areChoosing = (state.hand?.AreChoosingCard ?? state.hand?.areChoosingCard) === true;
      const inDealRound = read(() => state.seat?.InDealRound) === true;
      const otherSelection = Boolean(picking) || cardSkill === 4023 || NON_DEAL_PURPOSES.has(purpose)
        || (purpose !== 'deal' && (cardSkill > 0 || !inDealRound));
      const liveDeal = !otherSelection && (purpose === 'deal' || (areChoosing && !seatContext));
      const handCards = cards.filter(({ inHand }) => inHand);
      // Skill prompts and transitions can temporarily change hand selectability.
      // Use the last play window's restrictions with the cards still in hand.
      const seats = liveDeal && read(() => targetSeats(state));
      if (liveDeal) unavailableIds.clear();
      const rawSlash = read(() => ctx.game?.getRemainingSlash?.());
      if (typeof rawSlash === 'number' && !Number.isNaN(rawSlash)) slashLeft = Math.max(0, rawSlash);
      else if (liveDeal) slashLeft = Infinity;
      const hand = [];
      for (const { ui, card, id } of handCards) {
        if (liveDeal && !available(ui)) unavailableIds.add(id);
        if (unavailableIds.has(id)) continue;
        const info = readCard(card);
        const { name, number } = info.name && info.number ? info
          : readCard(info, read(() => ctx.game?.getCardMeta?.(id)));
        if (seats && read(() => hasTrickTarget(card, name, seats, state.seat)) === false) {
          unavailableIds.add(id);
          continue;
        }
        const equip = read(() => isEquipCard(ui)) === true || card?.IsEquipCard === true
          || Number(read(() => card?.CardBaseType)) === 8;
        hand.push({ id, suit: cardSuit(ui), name, number, equip, slash: isSlashCard(card, name) });
      }
      routePicks = planRoutePicks(plan.paths, hand, { slashLeft });
      if (!otherSelection) {
        const selected = handCards.filter(({ ui }) => isSelected(ui));
        const hovered = ({ ui }) => available(ui)
          && (ui.RollOvered === true || ui.rollOvered === true || ui.OverState === true || ui.overState === true);
        const focused = (selected.length ? selected : handCards.filter(hovered)).filter(({ id }) => !unavailableIds.has(id));
        if (focused.length) activeFocus = {
          ids: new Set(focused.map(({ id }) => id)),
          suits: new Set(focused.map(({ ui }) => cardSuit(ui)).filter(suit => suit >= 1 && suit <= 4)),
        };
      }
    }
    overlay.render({ state, cards, locked, map, bar, confirm, plan, cityCount, routePicks, activeFocus });
  }
  function currentBattle() {
    const state = read(() => readBattle(ctx));
    return sameBattle(battle, state) && !state.modal ? state : null;
  }
  function scheduleFocusRefresh(event) {
    if (scope.closed || !previousMap || focusRefresh !== null || event.target !== gameCanvas(window)) return;
    focusRefresh = scope.timeout(() => {
      focusRefresh = null;
      const state = currentBattle();
      if (state) render(state);
    }, 16);
  }

  function onSuit(suit, inverse, event, expectedContext, expectedSelector) {
    if (scope.closed || (!inverse && heldControl === event.currentTarget && event.detail !== 0)) return false;
    const state = currentBattle();
    if (!state || !confirmButton(actionBar(state.self))) return false;
    const context = caifengContext(state.hand);
    if (!context || expectedContext !== undefined && (context !== expectedContext || context.CardSelector !== expectedSelector)) return false;
    selectSuit(state.hand, context, locked, suit, inverse, () => !scope.closed && !!currentBattle());
    const next = currentBattle();
    if (next) render(next);
    return true;
  }
  function toggleCard(hit) {
    const state = currentBattle();
    if (!state || state.hand !== hit.hand
      || !ownedCards(state.hand).some(({ ui, card }) => ui === hit.ui && card === hit.card)) return false;
    if (locked.has(hit.id)) locked.delete(hit.id);
    else {
      if (caifengContext(state.hand) && isSelected(hit.ui) && !setSelection(hit.ui, false, state.hand)) return true;
      locked.add(hit.id);
    }
    render(state);
    return true;
  }
  function locate(event, x, y) {
    const suit = overlay.suitHit(event, x, y);
    if (suit) return suit;
    const canvas = gameCanvas(window);
    if (!canvas || event.target !== canvas) return null;
    const state = currentBattle();
    if (!state) return null;
    const card = read(() => cardAt(window, state, canvas, x, y));
    if (!card) return null;
    const target = typeof state.hand.getTextureByPosition === 'function' ? state.hand : card.ui;
    return { ...card, hand: state.hand, target };
  }

  // Conch may expose a stage without a DOM. Its native controls still work.
  const onDocument = (...args) => {
    if (document?.addEventListener && document.removeEventListener) scope.listen(document, ...args);
  };
  onDocument('contextmenu', event => {
    const hit = locate(event, event.clientX, event.clientY);
    if (!hit) return;
    const touch = event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents || press || heldControl;
    if (!touch && event.button !== 2 && !event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (touch) return;
    if (hit.control) onSuit(hit.suit, true, event);
    else toggleCard(hit);
  }, true);
  onDocument('mousedown', event => {
    if (!event.sourceCapabilities?.firesTouchEvents && event.button === 0) releaseClick();
  }, true);
  onDocument('pointermove', scheduleFocusRefresh, true);
  onDocument('click', scheduleFocusRefresh, true);

  const capture = { capture: true, passive: true };
  onDocument('touchstart', event => {
    releasePress();
    releaseClick();
    if (event.touches.length !== 1) return;
    const touch = event.changedTouches[0];
    const hit = locate(event, touch.clientX, touch.clientY);
    if (!hit || (!hit.control && typeof hit.target.event !== 'function')) return;
    const context = hit.control && caifengContext(battle.hand), selector = context?.CardSelector;
    const gesture = { hit, x: touch.clientX, y: touch.clientY, id: touch.identifier, held: false };
    const timer = setTimeout(() => {
      gesture.cancelTimer();
      if (press !== gesture || scope.closed) return;
      if (hit.control) {
        if (context && overlay.canPick(hit.control)) {
          gesture.held = true;
          heldControl = hit.control;
          onSuit(hit.suit, true, event, context, selector);
        }
      } else if (!hit.hand.dragIng) gesture.held = toggleCard(hit);
    }, HOLD_MS);
    gesture.cancelTimer = scope.add(() => clearTimeout(timer));
    press = gesture;
  }, capture);
  onDocument('touchmove', event => {
    if (!press) return;
    const touch = touchAt(event.changedTouches, press.id);
    if (touch && Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > 10) press.cancelTimer();
  }, capture);
  const end = event => {
    if (!press || !touchAt(event.changedTouches, press.id)) return;
    const { hit, held, id } = press;
    releasePress();
    if (!held) return;
    if (!hit.control && !hit.target.destroyed) {
      // Laya normally translates the release into a click. Let it complete
      // mouse-up/drag cleanup while consuming just this touch's click.
      releaseTail = scope.patch(hit.target, 'event', original => function (type, data, ...args) {
        const touches = data?.nativeEvent?.changedTouches;
        if (type === 'click' && (!touches || touchAt(touches, id))) {
          releaseClick();
          return false;
        }
        return original.call(this, type, data, ...args);
      });
    }
    const tail = releaseTail, control = heldControl;
    scope.timeout(() => { if (releaseTail === tail && heldControl === control) releaseClick(); }, RELEASE_MS);
  };
  onDocument('touchend', end, capture);
  onDocument('touchcancel', end, capture);
  if (window.addEventListener && window.removeEventListener) scope.listen(window, 'blur', releasePress);
  scope.add(() => {
    unavailableIds.clear();
    focusRefresh = null;
    releasePress();
    releaseClick();
    locked.clear();
  });
  return render;
}

function sameBattle(before, next) {
  return !!next && before.scene === next.scene && before.seat === next.seat && before.hand === next.hand;
}

export function createPeixiuDisplay(ctx, createPresentation = createClassicPresentation) {
  let binding = null;
  function clear() {
    binding?.scope.dispose();
    binding = null;
  }
  ctx.scope.add(clear);
  return { clear, update(scene, enabled) {
    const state = enabled && read(() => readBattle(ctx, scene));
    if (binding && !sameBattle(binding.state, state)) clear();
    if (!state) return;
    if (!binding) {
      const scope = new ResourceScope();
      try { binding = { state, scope, render: bindBattle({ ...ctx, scope }, state, createPresentation) }; }
      catch (error) { scope.dispose(); throw error; }
    }
    binding.render(state);
  } };
}
