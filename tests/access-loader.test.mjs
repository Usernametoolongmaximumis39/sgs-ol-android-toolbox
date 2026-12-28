import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const { outputFiles: [loader] } = await build({
  entryPoints: ['android/src/load-embedded.js'], write: false,
  bundle: true, minify: true, format: 'iife', target: 'chrome74', charset: 'ascii',
});

function setup() {
  const scene = { SceneName: 'LoginScene', initialized: true };
  const loginMgr = { IsOnLine: true };
  const self = { ClientId: 19 };
  const classes = { UserData: { self }, DailySignWindow: { prototype: { loginMgr } } };
  let tick;
  const win = {
    conchConfig: { getOS: () => 'Conch-android' }, __sgsol4399NativeReady: true,
    TextDecoder: undefined, TextEncoder: undefined, AbortController: undefined,
    Laya: {
      ClassUtils: { _classMap: classes, getClass: name => classes[name] },
      stage: { _children: [{ name: 'SceneLayer', _children: [scene] }] },
    },
    PlatformClass: { createClass: () => ({
      call(method, code) {
        if (method === 'startupUpdatePending') return true;
        if (method === 'onLoginScreenReady') win.prompt = true;
        if (method === 'reportStartup') win.error = code;
        if (method === 'verifiedScriptPath') {
          win.code = code;
          if (win.disconnect) throw Error('unavailable');
          return win.grant === code ? '/data/sgsol-active-' + '1'.repeat(64) + '.user.js' : '';
        }
      },
    }) },
    starts: 0, stops: 0,
    readFileSync() {
      return 'window.starts++; window.SgsRemakeToolboxTest={ dispose(){window.stops++; delete window.SgsRemakeToolboxTest;} };/* SGS4399_TOOLBOX_END */';
    },
    setTimeout: fn => fn(),
    setInterval(fn, ms) { tick = fn; win.poll = ms; return 1; },
    clearInterval() {},
  };
  win.window = win;
  runInNewContext(loader.text, win);
  runInNewContext(loader.text, win);
  return { win, scene, self, tick, loginMgr, classes };
}

test('Login, switch, logout, reconnect and denial gate even an unchanged signed script', () => {
  const { win, scene, self, tick, loginMgr } = setup();
  assert.equal(win.error, undefined);
  assert.equal(win.prompt, true);
  assert.equal(win.code, '');
  scene.SceneName = 'HallScene';
  tick();
  assert.equal(win.code, '0000000019');
  assert.equal(win.starts, 0);
  win.grant = win.code;
  tick(); tick();
  assert.equal(win.starts, 1);
  assert.equal(win.poll, 1200);
  self.ClientId = 20;
  tick();
  assert.equal(win.stops, 1);
  assert.equal(win.starts, 1);
  win.grant = win.code;
  tick();
  assert.equal(win.starts, 2);
  loginMgr.IsOnLine = false;
  tick();
  assert.equal(win.code, '');
  assert.equal(win.stops, 2);
  loginMgr.IsOnLine = true;
  tick();
  win.grant = null;
  tick();
  assert.equal(win.stops, 3);
  assert.equal(win.error, undefined);
  win.grant = win.code;
  tick();
  win.disconnect = true;
  tick();
  assert.equal(win.stops, 4);
});

test('Never identify a spectator target, invalid ID, demo, or stale login as a player', () => {
  const { win, scene, classes, tick } = setup();
  scene.SceneName = 'GameScene';
  delete classes.UserData;
  win.GameContext = { IsViewerOrReplay: () => true, CurrentPlayer: { ClientId: 123 } };
  tick();
  assert.equal(win.code, '');
  win.GameContext.IsViewerOrReplay = () => false;
  scene.IsReplay = true;
  tick();
  assert.equal(win.code, '');
  scene.IsReplay = false;
  tick();
  assert.equal(win.code, '0000000123');
  win.GameContext.CurrentPlayer.ClientId = 4294967296;
  tick();
  assert.equal(win.code, '');
  win.__SGS_TOOLBOX_DEMO__ = { self: { ClientId: 5 } };
  tick();
  assert.equal(win.code, '');
  assert.equal(win.error, undefined);
});

test('A fast reconnect on the same account releases the previous session', () => {
  const { win, scene, loginMgr, tick } = setup();
  scene.SceneName = 'HallScene';
  loginMgr.proxy = { ConnectedSucess1: true, ConnId: 1 };
  win.grant = '0000000019';
  tick();
  assert.equal(win.starts, 1);
  loginMgr.proxy.ConnId = 2;
  tick();
  assert.equal(win.code, '');
  assert.equal(win.stops, 1);
  tick();
  assert.equal(win.starts, 2);
  loginMgr.proxy.ConnectedSucess1 = false;
  tick();
  assert.equal(win.stops, 2);
});
