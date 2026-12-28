import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { quandaoCounts, createQuandaoDisplay } from '../shared/plugins/play-assist/quandao.js';
import { createWangmingshanDisplay } from '../shared/plugins/play-assist/wangmingshan.js';
import { createCailianDisplay, HUAGUANG } from '../shared/plugins/play-assist/sunhanhua.js';
import { classifyEffect } from '../shared/plugins/effects/native.js';
import { createCountdowns } from '../shared/plugins/cards/countdowns.js';
const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root, alias: { '@toolbox/src': './shared' },
  stdin: { resolveDir: root, contents: `
    export { createSettings, controls, createRuntime } from './userscript/runtime.mjs';
    export { installBattleEffects, BATTLE_EFFECT_MAP } from './userscript/effects.mjs';
    export { createRemakeNativeTheme } from './userscript/native-theme.mjs';` },
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { createSettings, controls, installBattleEffects, createRuntime, BATTLE_EFFECT_MAP, createRemakeNativeTheme } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

test('移植开关写入牌局设置，特效默认关闭，武将提示默认开启', () => {
  const window = { localStorage: { getItem: () => null, setItem() {} } };
  const settings = createSettings(window);
  const battle = new Map(controls).get('牌局').map(([key]) => key);
  for (const key of ['countdown', 'sunhanhuaAssist', 'wangmingshanAssist', 'quandaoCount', 'tianshuAssist']) {
    assert.equal(battle.includes(key), true);
    assert.equal(settings.enabled(key), true);
  }
  for (const key of ['blockBattleEffects', 'blockSkinEffects', 'blockHitEffects']) {
    assert.equal(battle.includes(key), true);
    assert.equal(settings.enabled(key), false);
    assert.equal(settings.set(key, true), true);
  }
  assert.equal(settings.set('tianshuGuide', false), true);
  assert.equal(settings.get('tianshuGuide'), false);
});

test('权道数量按杀和普通锦囊计数，缺技能信息时不改按钮', () => {
  assert.equal(quandaoCounts([
    { FirstSkillId: 1, FirstSkill: { IsJinNang: false } },
    { FirstSkillId: 8, FirstSkill: { IsJinNang: true, IsJudgeSkill: false } },
    { FirstSkillId: 15, FirstSkill: { IsJinNang: true, IsJudgeSkill: true } },
  ]), '1/1');
  assert.equal(quandaoCounts([{ FirstSkillId: 1 }]), null);

  const item = { Skill: { SkillId: 3184 }, label: '权道', adjustLabelSize() { this.sized = (this.sized || 0) + 1; } };
  const display = createQuandaoDisplay();
  display.update({ skillItems: [item], seat: { HandCards: [
    { FirstSkillId: 1, FirstSkill: {} }, { FirstSkillId: 1, FirstSkill: {} },
  ] } }, true);
  assert.equal(item.label, '2/0');
  display.update({ skillItems: [item], seat: { HandCards: [] } }, false);
  assert.equal(item.label, '权道');
});

function tanqueFace(number, x = 0) {
  return {
    Card: { CardNumber: number, IsVirtualCard: false }, x, width: 93, height: 130,
    cardTagBtn: { label: '明置', y: 102 }, children: [],
    getCardTagBtn() { return { background: {}, destroy() { this.destroyed = true; } }; },
    addDrawChild(tag) { this.children.push(tag); },
    removeDrawChild(tag) { this.children = this.children.filter(node => node !== tag); },
    Clear() { this.Card = null; return 1; },
    changeToolTip() { return this.Card; },
  };
}

test('王明山按本人弹雀记录显示点数差，关闭后清掉标签', () => {
  const record = { Value: 7 };
  const seat = { HasSkill: id => id === 3433, GetSeatState: id => id === 3433 && record };
  const hand = { cardUis: [tanqueFace(1), tanqueFace(7, 94), tanqueFace(13, 188)] };
  const self = { seat, cardContainer: hand };
  const display = createWangmingshanDisplay();
  display.update(self);
  assert.deepEqual(hand.cardUis.map(ui => ui.children.map(tag => tag.label).join('')), ['差6', '差0', '差6']);
  display.update(null);
  assert.deepEqual(hand.cardUis.map(ui => ui.children.length), [0, 0, 0]);
});

test('孙寒华华光主菜单改成形态和花色提示，关闭后还原', () => {
  const seat = { Index: 0 };
  const spell = { SkillId: HUAGUANG, Seat: seat, selectedOption: 0, onSelectMainOption() {},
    GetEquippedCaiLianData: () => ({ zone: 9 }) };
  const selector = {
    visible: true, seat, spell, txtOptMsg: {},
    set OperateMessage(value) { this.txtOptMsg._innerHTML = value; },
    btnList: [2, 0, 1].map(n => ({ label: ['取消', '置入彩莲', '修改彩莲'][n],
      Data: { thisObject: spell, callBack: spell.onSelectMainOption, callBackParams: [n] } })),
  };
  selector.OperateMessage = '原提示';
  const display = createCailianDisplay();
  display.update({ seat, spellSelector: selector });
  assert.deepEqual(selector.btnList.map(button => button.label), ['切换花色', '取消', '切换形态']);
  assert.match(selector.txtOptMsg._innerHTML, /当前形态：宝物/);
  display.clear();
  assert.deepEqual(selector.btnList.map(button => button.label), ['修改彩莲', '取消', '置入彩莲']);
  assert.equal(selector.txtOptMsg._innerHTML, '原提示');
});

test('出牌读秒把剩余秒数写到计时条上，关闭后销毁标签', () => {
  const labels = [];
  class Text {
    size() { this.width = 64; this.height = 20; }
    pos() {}
    destroy() { this.destroyed = true; }
  }
  const stage = { _children: [] };
  const timer = {
    parent: stage, width: 80, height: 16, RemainValue: 8.2, countTween: {},
    addChild(node) { labels.push(node); node.parent = this; },
  };
  stage._children.push(timer);
  const window = { Laya: { stage, Text } };
  const countdowns = createCountdowns({ window, ui: { nativeTheme: createRemakeNativeTheme() } });
  countdowns.update([{ countdownTimer: timer }], true);
  assert.equal(labels[0].text, '9');
  countdowns.update([{ countdownTimer: timer }], false);
  assert.equal(labels[0].destroyed, true);
});

test('对局特效分类覆盖杀闪锦囊，屏蔽开关映射到经典版特效键', t => {
  assert.equal(classifyEffect({ EffectPath: 'res/animate/game/neweffect/EF_Basic_Sha_fire.sk' }), 'sha');
  assert.equal(classifyEffect({ EffectPath: 'EFF_shan' }), 'shan');
  assert.equal(classifyEffect({ EffectPath: 'EFF_tao' }), 'heal');
  assert.deepEqual(BATTLE_EFFECT_MAP.blockBattleEffects.includes('sha'), true);

  const stored = { blockBattleEffects: false };
  const window = {
    Laya: { stage: { _children: [] }, ClassUtils: { _classMap: {} }, SoundManager: { playSound() {} } },
    GameContext: {}, GameEventDispatcher: { I: () => ({ on() {}, off() {} }) },
    localStorage: { getItem: () => JSON.stringify(stored), setItem() {} },
    console,
  };
  const settings = createSettings(window);
  const runtime = createRuntime(window, settings);
  const controller = installBattleEffects(runtime);
  t.after(() => { controller.dispose(); runtime.dispose(); });
  assert.equal(controller.getStatus().flags.sha, false);
  settings.set('blockBattleEffects', true);
  assert.equal(controller.getStatus().flags.sha, true);
  assert.equal(controller.getStatus().flags.skill, true);
  settings.set('blockBattleEffects', false);
  assert.equal(controller.getStatus().flags.sha, false);
});
