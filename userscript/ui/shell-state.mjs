// collapsed: edge handle. dock: quick toggles over a live game. panel: modal side sheet.
// The Android host reads "collapsed" and "panel" by name. Do not rename them.
const TRANSITIONS = {
  collapsed: { tap: 'dock', hold: 'panel', open: 'panel' },
  dock: { tap: 'collapsed', all: 'panel', open: 'panel', outside: 'collapsed', timeout: 'collapsed', back: 'collapsed', close: 'collapsed' },
  panel: { outside: 'collapsed', back: 'collapsed', close: 'collapsed' },
};

export const transition = (mode, event) => TRANSITIONS[mode]?.[event] ?? mode;

// "records" makes the host hydrate ledger and match details, so it must stay exact.
const TAB_CATEGORIES = { ledger: 'records', matches: 'records', sync: 'sync', settings: 'updates' };
const PAGE_CATEGORIES = { battle: 'battle', poker: 'battle', lobby: 'purify', appearance: 'appearance' };

export const viewCategory = (page, tab) => page === 'mine' ? TAB_CATEGORIES[tab] : PAGE_CATEGORIES[page];

export const MAX_PINS = 6;
export const DEFAULT_PINS = ['knownHands', 'handSort', 'deckHistory', 'skillCounts', 'cardSources', 'shanheNodes'];

export function normalizePins(saved, allowed) {
  const source = Array.isArray(saved) ? saved : DEFAULT_PINS;
  return [...new Set(source)].filter(key => allowed.includes(key)).slice(0, MAX_PINS);
}

export function togglePin(pins, key) {
  if (pins.includes(key)) return pins.filter(pin => pin !== key);
  return pins.length < MAX_PINS ? [...pins, key] : pins;
}
