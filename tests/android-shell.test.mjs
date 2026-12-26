import test from 'node:test';
import assert from 'node:assert/strict';
import { mountOverlayHost } from '../android/src/overlay-host.mjs';
import { EDGE_GAP, ORB_SIZE, SHEET_MAX, SHEET_MIN, dockTop, hitRect, keyboardInset, mergeInsets, orbBounds, orbPoint,
  sheetWidth, snapOrb } from '../userscript/ui/geometry.mjs';
import { DEFAULT_PINS, MAX_PINS, normalizePins, togglePin, transition, viewCategory } from '../userscript/ui/shell-state.mjs';

const VIEWPORTS = [[568, 320], [640, 360], [800, 360], [915, 412], [932, 430]];
const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const CUTOUTS = [NONE, { ...NONE, left: 32 }, { ...NONE, right: 48, bottom: 20 }, { top: 24, right: 48, bottom: 20, left: 48 }];

function eachLayout(check) {
  for (const [vw, vh] of VIEWPORTS) for (const safe of CUTOUTS) for (const side of ['left', 'right']) check({ vw, vh, safe, side });
}

test('handle stays inside the safe area on both edges at every height', () => {
  eachLayout(({ vw, vh, safe, side }) => {
    const bounds = orbBounds({ vw, vh, safe });
    for (const ratio of [-1, 0, 0.24, 0.5, 1, 2]) {
      const { x, y } = orbPoint(bounds, side, ratio);
      assert.equal(x, side === 'left' ? safe.left : vw - safe.right - ORB_SIZE);
      assert.ok(y >= safe.top + EDGE_GAP && y + ORB_SIZE <= vh - safe.bottom - EDGE_GAP);
    }
  });
});

test('a dropped handle snaps to the nearest edge and keeps its height', () => {
  eachLayout(({ vw, vh, safe, side }) => {
    const bounds = orbBounds({ vw, vh, safe });
    const y = Math.round((bounds.minY + bounds.maxY) / 2);
    const snapped = snapOrb({ x: side === 'left' ? bounds.minX + 40 : bounds.maxX - 40, y }, vw, bounds);
    assert.equal(snapped.side, side);
    assert.equal(orbPoint(bounds, snapped.side, snapped.yRatio).y, y);
  });
  assert.equal(snapOrb({ x: 0, y: 900 }, 640, { minY: 4, maxY: 300 }).yRatio, 1);
  assert.equal(snapOrb({ x: 0, y: 4 }, 640, { minY: 4, maxY: 4 }).yRatio, 0.24);
});

test('dock centres on the handle and never leaves the safe area', () => {
  assert.equal(dockTop({ orbY: 154, dockHeight: 220, vh: 360, safe: NONE }), 70);
  eachLayout(({ vw, vh, safe }) => {
    const bounds = orbBounds({ vw, vh, safe });
    for (const orbY of [bounds.minY, bounds.maxY]) {
      const top = dockTop({ orbY, dockHeight: 220, vh, safe });
      assert.ok(top >= safe.top + EDGE_GAP && top + 220 <= vh - safe.bottom - EDGE_GAP);
    }
  });
  // Too tall to fit: keep the top reachable.
  assert.equal(dockTop({ orbY: 100, dockHeight: 500, vh: 320, safe: { ...NONE, top: 10 } }), 10 + EDGE_GAP);
});

test('sheet is clamped to its range, grows under a cutout and leaves the far cutout free', () => {
  assert.equal(sheetWidth({ vw: 568, safe: NONE, side: 'right' }), SHEET_MIN);
  assert.equal(sheetWidth({ vw: 800, safe: NONE, side: 'right' }), 400);
  assert.equal(sheetWidth({ vw: 1280, safe: NONE, side: 'left' }), SHEET_MAX);
  assert.equal(sheetWidth({ vw: 800, safe: { ...NONE, right: 48 }, side: 'right' }), 448);
  assert.equal(sheetWidth({ vw: 800, safe: { ...NONE, right: 48 }, side: 'left' }), 400);
  assert.equal(sheetWidth({ vw: 360, safe: { ...NONE, left: 40 }, side: 'right' }), 320);
});

test('native and CSS insets take the larger value and ignore bad input', () => {
  assert.deepEqual(mergeInsets({ top: 10, left: 32.4 }, { top: 4, left: 32, right: 7 }), { top: 10, right: 7, bottom: 0, left: 32 });
  assert.deepEqual(mergeInsets(undefined, { top: -5, right: NaN, bottom: 'x' }), NONE);
});

test('keyboard inset only covers what the WebView has not already removed', () => {
  assert.equal(keyboardInset({ overlap: 180, layoutHeight: 360, visualBottom: 360, vh: 360 }), 180);
  assert.equal(keyboardInset({ overlap: 180, layoutHeight: 360, visualBottom: 180, vh: 180 }), 0);
  assert.equal(keyboardInset({ overlap: 340, layoutHeight: 360, visualBottom: 360, vh: 360 }), 264);
  assert.equal(keyboardInset({ layoutHeight: 360, visualBottom: 360, vh: 360 }), 0);
});

test('native hit rectangle rounds outward to integers inside the viewport', () => {
  assert.deepEqual(hitRect({ left: 612.2, top: 80.7, right: 640.4, bottom: 132.1 }, 640, 360), [612, 80, 640, 133]);
  assert.deepEqual(hitRect({ left: -8, top: -3, right: 20.5, bottom: 400 }, 640, 360), [0, 0, 21, 360]);
});

test('shell moves between handle, dock and sheet only as designed', () => {
  assert.equal(transition('collapsed', 'tap'), 'dock');
  assert.equal(transition('collapsed', 'hold'), 'panel');
  assert.equal(transition('dock', 'all'), 'panel');
  for (const event of ['tap', 'outside', 'timeout', 'back', 'close']) assert.equal(transition('dock', event), 'collapsed');
  for (const event of ['outside', 'back', 'close']) assert.equal(transition('panel', event), 'collapsed');
  // A late dock timer or a stray tap must not close the sheet or open the dock.
  for (const event of ['tap', 'hold', 'timeout']) assert.equal(transition('panel', event), 'panel');
  for (const event of ['back', 'outside', 'timeout', 'unknown']) assert.equal(transition('collapsed', event), 'collapsed');
});

test('pages keep the category names the host understands', () => {
  assert.equal(viewCategory('mine', 'ledger'), 'records');
  assert.equal(viewCategory('mine', 'matches'), 'records');
  assert.equal(viewCategory('mine', 'sync'), 'sync');
  assert.equal(viewCategory('mine', 'settings'), 'updates');
  assert.equal(viewCategory('battle', 'heroes'), 'battle');
  assert.equal(viewCategory('poker'), 'battle');
  assert.equal(viewCategory('lobby'), 'purify');
  assert.equal(viewCategory('appearance'), 'appearance');
});

test('dock pins drop unknown and repeated keys and stop at the limit', () => {
  const allowed = [...DEFAULT_PINS, 'handGroups'];
  assert.equal(DEFAULT_PINS.length, MAX_PINS);
  assert.deepEqual(normalizePins(null, allowed), DEFAULT_PINS);
  assert.deepEqual(normalizePins([], allowed), []);
  assert.deepEqual(normalizePins(['handGroups', 'gone', 'handGroups', 'knownHands'], allowed), ['handGroups', 'knownHands']);
  assert.equal(normalizePins(allowed, allowed).length, MAX_PINS);
  assert.deepEqual(togglePin(DEFAULT_PINS, 'handGroups'), DEFAULT_PINS);
  assert.deepEqual(togglePin(['knownHands'], 'handSort'), ['knownHands', 'handSort']);
  assert.deepEqual(togglePin(['knownHands', 'handSort'], 'knownHands'), ['handSort']);
});

function startHost(services = {}) {
  const timers = new Map(), states = [];
  let nextTimer = 0, failing = true;
  const win = { console, setInterval: () => 1, clearInterval() {},
    setTimeout(fn, delay) { timers.set(++nextTimer, { fn, delay }); return nextTimer; },
    clearTimeout(id) { timers.delete(id); } };
  const settings = { snapshot: () => ({}), listen: () => () => {}, set() { if (failing) throw new Error('保存失败'); } };
  const host = mountOverlayHost(win, settings, services, { enabled: () => false, status: () => '' },
    { source: () => '', dispose() {} }, (method, raw) => { if (method === 'deliverToolboxUi') states.push(JSON.parse(raw)); });
  const send = packet => win.__sgsol4399UiRequest(JSON.stringify(packet));
  send({ type: 'ready', key: 'preview-v1' });
  return { host, send, timers, last: () => states.at(-1), recover() { failing = false; },
    expire() { for (const [id, { fn }] of [...timers]) { timers.delete(id); fn(); } } };
}

test('action errors expire, and a later success clears them at once', () => {
  const { host, send, timers, last, recover, expire } = startHost();
  send({ type: 'setting', key: 'handSort', value: true });
  assert.equal(last().notice, '保存失败');
  assert.deepEqual([...timers.values()].map(({ delay }) => delay), [8000]);
  send({ type: 'view', mode: 'panel', category: 'battle' });
  assert.equal(last().notice, '保存失败');
  expire();
  assert.equal(last().notice, '');

  send({ type: 'setting', key: 'handSort', value: true });
  send({ type: 'setting', key: 'handSort', value: true });
  assert.equal(timers.size, 1);
  recover();
  send({ type: 'setting', key: 'handSort', value: true });
  assert.equal(last().notice, '');
  assert.equal(timers.size, 0);
  host.dispose();
});

test('a start-up fault outlives action errors, and dispose leaves no timer', () => {
  const { host, send, timers, last, expire } = startHost();
  host.status('账本初始化失败');
  send({ type: 'setting', key: 'handSort', value: true });
  assert.equal(last().notice, '保存失败');
  expire();
  assert.equal(last().notice, '账本初始化失败');
  send({ type: 'setting', key: 'handSort', value: true });
  host.dispose();
  assert.equal(timers.size, 0);
});

test('the collapsed handle learns about auto-play without the full poker state', () => {
  let automatic = false;
  const { host, send, last } = startHost({ pokerCloud: { snapshot: () => ({ automatic, phase: 'playing' }) } });
  assert.equal(last().pokerLive, false);
  automatic = true;
  send({ type: 'view', mode: 'collapsed', category: 'battle' });
  assert.equal(last().pokerLive, true);
  assert.equal(last().pokerCloud, undefined);
  send({ type: 'view', mode: 'dock', category: 'battle' });
  assert.equal(last().compact, false);
  assert.equal(last().pokerCloud.automatic, true);
  assert.equal(last().pokerLive, undefined);
  host.dispose();
});
