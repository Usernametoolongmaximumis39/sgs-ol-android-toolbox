import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createFormState } from '../userscript/skin-forms.mjs';

const { outputFiles: [bundle] } = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  alias: { '@toolbox/src': './shared' }, entryPoints: ['userscript/appearance-render.mjs'],
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { installAppearanceRenderer } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

function table(t) {
  const vo = (skinID, FormCount = 1, ConMessage = '') => ({
    skinID, FormCount, ConMessage, IsNewSkinSystem: true, SeatAnimateUrl: 'idle',
    ShowFormDynamic: form => form <= FormCount,
    DynamicSkinBigSkeletonUrlNew(form) { return this.skinID + '_' + form + '/{0}/{0}.skel'; },
  });
  const catalogue = { 7: vo(7), 8: vo(8), 82: vo(82, 2, '发动驱虎转换形态'), 92: vo(92, 3, '制衡为1形态 救援为3形态') };
  const general = CardId => ({
    CardId, skinId: CardId, IsDynamic: false, jueXingState: 1,
    get SkinId() { return this.skinId; },
    get JuexingNum() { return catalogue[this.skinId].FormCount > 1 ? this.jueXingState : 0; },
    get DeadSoundUrl() { return [this.SkinId, this.JuexingNum]; },
  });
  const main = general(7), deputy = general(8);
  const listeners = new Map();
  const seat = {
    General: main, GeneralId: 7, General2: deputy, General2Id: 8,
    SkinID: 7, SkinItemID: 7, Skin2ID: 8, SkinItem2ID: 8, DySkinType: 1, IsSelf: true,
    on(name, caller, fn) { listeners.set(name, fn); },
    off(name, caller, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
    GetGeneralBySkillId(id) { return id === 10 ? main : id === 20 ? deputy : null; },
    GetGeneralBySkillIdOnlyId(id) { return this.GetGeneralBySkillId(id); },
    GetSkillFromWhichGeneral(id) { return this.GetGeneralBySkillId(id); },
    PlaySkillSound(skill) {
      const owner = this.GetGeneralBySkillIdOnlyId(skill.ID);
      return this.GetSkillFromWhichGeneral(skill.ID) ? 'mixed'
        : [skill.SoundSkinID(this), owner.JuexingNum, owner === deputy ? this.Skin2ID : this.SkinID];
    },
    PlayDeadSound(owner) { return this.IsSelf ? 'mixed' : owner.DeadSoundUrl; },
  };
  class Sprite {
    pos(x, y) { Object.assign(this, { x, y }); }
    scale(x, y) { this.scaleX = x; this.scaleY = y; }
    addChild(child) { this.child = child; child.parent = this; }
    destroy() { this.destroyed = true; }
  }
  class Rectangle {
    constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); }
  }
  const avatar = owner => Object.assign(new Sprite(), {
    scrollRect: new Rectangle(owner === main ? 0 : 47, 0, owner === main ? 146 : 73, 225),
    generalCard: owner,
    GeneralCard: owner, skinBaseVO: catalogue[owner.CardId],
    canShowDyNamic() { return this.generalCard.IsDynamic; },
    canShowDynamic() { return this.generalCard.IsDynamic; },
    loadSkinComplete() { return this.isSkipChangeEffect ? 'idle' : 'flash'; },
    SetSkin(id, x, offset, zoom, form, wait, entry) {
      if (wait && this.skinBigSps && this.skinBigSps.JuexingState !== form) {
        this.skinBigSps.onEventChangeState = () => this.SetSkin(id, x, offset, zoom, form, false, false);
        ui.onPlayNewSpEffect(4);
        return;
      }
      this.skinBaseVO = catalogue[id];
      this.generalCard.JueXingState = form;
      this.drawn = [id, form, entry];
      this.skinBigSps = null;
      if (entry) this.pendingDySkinArgs = [x, offset, zoom, form, entry, this.skinBaseVO];
      else if (this.generalCard.IsDynamic) this.createSpine(form);
    },
    createSpine(form) {
      this.skinBigSps = { JuexingState: form, SpineRole: { visible: true }, onEventChangeState() {} };
    },
    onOpeningEndCreateDySkin() {
      if (this.pendingDySkinArgs && this.generalCard.IsDynamic) this.started = this.pendingDySkinArgs[3];
      if (this.started) this.createSpine(this.started);
      this.pendingDySkinArgs = null;
    },
  });
  const primary = avatar(main), secondary = avatar(deputy);
  const ui = {
    Seat: seat, SeatAvatar: primary, seatAvatarFu: secondary,
    doPlaySkinRoundEffect() { return seat.SkinID; },
    skinHasXDJXSkill(skill) { return seat.GetGeneralBySkillId(skill.ID).SkinId; },
    playUseCardTypeAni() { return this.onPlayNewSpEffect(3); },
    playGeneralSpEffect(event, skill) {
      if (!primary.canShowDyNamic()) return false;
      return this.onPlayNewSpEffect(2, event, skill);
    },
    onPlayNewSpEffect(type) {
      if (!seat.General.IsDynamic || this.noEffects) return false;
      this.playingNewSpEffect = new Sprite();
      this.playingNewSpEffect.scale(-2, 2);
      this.playingSkinVo = catalogue[seat.SkinItemID];
      return [type, seat.SkinItemID, seat.DySkinType];
    },
    aniEventNew(variant, url, label) {
      if (label.name === 'Skill') return catalogue[seat.SkinItemID].DynamicSkinBigSkeletonUrlNew(1);
      return 'broadcast';
    },
    onLoadSpineComplete() { return seat.DySkinType; },
    aniNewcallBack() { this.playingNewSpEffect = null; return seat.DySkinType; },
    interruptPlayingNewSpEffect() { this.playingNewSpEffect = null; },
  };
  const choices = { unlockDynamic: true, skins: {
    7: { id: 82, form: 1, dynamic: true }, 8: { id: 92, form: 3, dynamic: true },
  } };
  let dispose;
  const runtime = {
    window: { Laya: { Sprite, Rectangle } },
    game: { SelfSeat: seat, IsViewerOrReplay: () => false },
    scene: () => ({ SelfSeatUi: ui }), cleanup(fn) { dispose = fn; },
  };
  const refresh = installAppearanceRenderer(runtime, {}, () => choices);
  t.after(() => dispose());
  refresh();
  const skill = { ID: 10, IsGeneral: true, SkillName: '驱虎', SoundSkinID: () => 99 };
  return { runtime, seat, ui, main, deputy, primary, secondary, choices, skill, refresh, listeners };
}

test('开局延迟、出牌、限定技、技能追击及语音使用当前形态，原模型不变', t => {
  const { seat, ui, main, primary, listeners, refresh, skill } = table(t);
  assert.deepEqual(primary.drawn, [82, 1, true]);
  primary.onOpeningEndCreateDySkin();
  assert.equal(primary.started, 1);
  assert.equal(primary.child, undefined);
  listeners.get('USE_SKILL')({ Skill: { ...skill, SkillName: '节命' } });
  refresh();
  assert.equal(ui.playingNewSpEffect, undefined);
  assert.equal(ui.doPlaySkinRoundEffect(), 82);
  assert.equal(ui.skinHasXDJXSkill(skill), 82);
  assert.deepEqual(ui.playUseCardTypeAni(), [3, 82, 1]);
  ui.aniNewcallBack();
  listeners.get('USE_SKILL')({ Skill: skill });
  refresh();
  assert.deepEqual(primary.drawn, [82, 1, true]);
  const layer = primary.child, effect = ui.playingNewSpEffect;
  assert.equal(effect.parent, layer);
  assert.deepEqual(layer.scrollRect, primary.scrollRect);
  assert.deepEqual([effect.x, effect.y, effect.scaleX, effect.scaleY], [73, 112.5, -1, 1]);
  assert.equal(ui.aniEventNew(0, '', { name: 'Ahide' }), undefined);
  assert.equal(primary.skinBigSps.SpineRole.visible, false);
  assert.equal(ui.aniEventNew(0, '', { name: 'Bshow' }), undefined);
  assert.deepEqual(primary.drawn, [82, 2, false]);
  assert.equal(primary.loadSkinComplete(), 'idle');
  assert.equal(primary.isSkipChangeEffect, undefined);
  ui.aniNewcallBack();
  assert.equal(layer.destroyed, true);
  assert.deepEqual(ui.playGeneralSpEffect({}, skill), [2, 82, 2]);
  assert.equal(ui.onLoadSpineComplete(), 2);
  assert.equal(ui.aniEventNew(0, '', { name: 'Skill' }), '82_2/{0}/{0}.skel');
  assert.equal(ui.playingSkinVo.DynamicSkinBigSkeletonUrlNew(1), '82_1/{0}/{0}.skel');
  assert.equal(ui.aniNewcallBack(), 2);
  assert.deepEqual(seat.PlaySkillSound(skill), [82, 2, 82]);
  assert.deepEqual(seat.PlayDeadSound(main), [82, 2]);
  assert.deepEqual([seat.SkinID, seat.SkinItemID, seat.DySkinType, main.IsDynamic, main.SkinId, main.jueXingState], [7, 7, 1, false, 7, 1]);
  assert.equal(primary.generalCard, main);
});

test('副将独立切换，动态开关、恢复和观战不残留本地效果', t => {
  const { runtime, seat, ui, deputy, primary, secondary, choices, skill, refresh, listeners } = table(t);
  const second = { ...skill, ID: 20, SkillName: '制衡' };
  secondary.onOpeningEndCreateDySkin();
  assert.deepEqual(ui.playGeneralSpEffect({}, second), [2, 92, 3]);
  listeners.get('USE_SKILL')({ Skill: second });
  refresh();
  assert.deepEqual(secondary.drawn, [92, 3, true]);
  ui.aniNewcallBack();
  refresh();
  assert.equal(ui.playingSkinVo.skinID, 92);
  assert.equal(secondary.child.x, 47);
  assert.equal(secondary.child.scrollRect.width, 73);
  ui.aniNewcallBack(); // missing Bshow
  assert.deepEqual(secondary.drawn, [92, 1, false]);
  assert.deepEqual(primary.drawn, [82, 1, true]);
  assert.deepEqual(seat.PlaySkillSound(second), [92, 1, 92]);
  assert.deepEqual(seat.PlayDeadSound(deputy), [92, 1]);
  choices.unlockDynamic = false;
  refresh();
  assert.equal(primary.pendingDySkinArgs, null);
  primary.onOpeningEndCreateDySkin();
  assert.equal(primary.started, undefined);
  assert.equal(ui.playGeneralSpEffect({}, skill), false);
  assert.equal(ui.playUseCardTypeAni(), false);
  delete choices.skins;
  refresh();
  assert.equal(ui.doPlaySkinRoundEffect(), 7);
  assert.equal(seat.PlaySkillSound(second), 'mixed');
  assert.equal(primary.child, undefined);
  assert.equal(secondary.child.destroyed, true);
  runtime.game.IsViewerOrReplay = () => true;
  refresh();
  assert.equal(listeners.size, 0);
});

test('跟随原画的有效形态变化，普通重绘不会重置自动切换的形态', t => {
  const { seat, primary, refresh, main, skill, listeners, ui } = table(t);
  primary.SetSkin(0, 0, '', 0, 1);
  primary.SetSkin(0, 0, '', 0, 2);
  refresh();
  assert.deepEqual(seat.PlayDeadSound(main), [82, 2]);
  const first = ui.playingNewSpEffect;
  ui.aniEventNew(0, '', { name: 'Ahide' });
  listeners.get('USE_SKILL')({ Skill: skill });
  refresh();
  assert.equal(ui.playingNewSpEffect, first);
  ui.aniEventNew(0, '', { name: 'Bshow' });
  ui.aniNewcallBack();
  refresh();
  assert.ok(ui.playingNewSpEffect && ui.playingNewSpEffect !== first);
  primary.SetSkin(0, 0, '', 0, 2);
  ui.aniEventNew(0, '', { name: 'Bshow' });
  ui.aniNewcallBack();
  assert.deepEqual(seat.PlayDeadSound(main), [82, 1]);
  assert.deepEqual(primary.drawn, [82, 1, false]);
});

test('动画资源一直未返回时结束等待，不留遮罩', t => {
  const { ui, primary, refresh, skill, listeners } = table(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  primary.onOpeningEndCreateDySkin();
  listeners.get('USE_SKILL')({ Skill: skill });
  refresh();
  ui.aniEventNew(0, '', { name: 'Ahide' });
  t.mock.timers.tick(6000);
  assert.deepEqual(primary.drawn, [82, 2, false]);
  assert.equal(primary.child.destroyed, true);
  assert.equal(ui.playingNewSpEffect, null);
});

test('禁用特效、转场中断与退出本地换肤均能正常收尾', t => {
  const { ui, primary, refresh, skill, listeners, choices } = table(t);
  primary.onOpeningEndCreateDySkin();
  const use = () => { listeners.get('USE_SKILL')({ Skill: skill }); refresh(); };
  ui.noEffects = true;
  use();
  assert.deepEqual(primary.drawn, [82, 2, false]);
  ui.noEffects = false;
  use();
  ui.interruptPlayingNewSpEffect();
  assert.deepEqual(primary.drawn, [82, 1, false]);
  use();
  ui.aniEventNew(0, '', { name: 'Ahide' });
  delete choices.skins;
  refresh();
  assert.equal(primary.child.destroyed, true);
  assert.equal(ui.playingNewSpEffect, null);
  assert.deepEqual(primary.drawn, [7, 1, false]);
  assert.equal(primary.loadSkinComplete(), 'flash');
});

test('依据明确体力、次数和多形态条件切换，模糊条件不猜次数', () => {
  const forms = (ConMessage, FormCount = 2) => createFormState({ FormCount, ConMessage }, 1);
  const hp = forms('低于三血时切换到第二形态');
  hp.hp(2);
  assert.equal(hp.form, 2);
  hp.hp(3);
  assert.equal(hp.form, 1);
  const steps = forms('发动制衡切形态二；发动救援切形态三', 3);
  steps.use({ SkillName: '制衡' });
  assert.equal(steps.form, 2);
  steps.use({ SkillName: '救援' });
  assert.equal(steps.form, 3);
  const twice = forms('每两次发动制衡切换形态'), unknown = forms('多次发动制衡切换形态');
  for (const expected of [1, 2, 2, 1]) {
    twice.use({ Name: '制衡' });
    unknown.use({ Name: '制衡' });
    assert.equal(twice.form, expected);
    assert.equal(unknown.form, 1);
  }
});
