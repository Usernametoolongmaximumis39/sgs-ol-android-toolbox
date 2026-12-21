import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ResourceScope } from '../shared/core/resources.js';

const { outputFiles: [bundle] } = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  alias: { '@toolbox/src': './shared' }, entryPoints: ['userscript/appearance-render.mjs'],
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { bindSkinVoices } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

test('本地皮肤覆盖官方混播，衍生技能沿用所属武将，恢复外观后仍用官方配置', t => {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  const general = CardId => ({ CardId, SkinId: 0, get DeadSoundUrl() { return [this.SkinId, this.jueXingState]; } });
  const main = general(7), deputy = general(8);
  let skins = { 7: { id: 82, form: 2 } };
  const seat = {
    General: main, General2: deputy, GeneralId: 7, General2Id: 8, IsSelf: true,
    GetGeneralBySkillIdOnlyId(id) { return id === 10 ? main : id === 20 ? deputy : null; },
    GetSkillFromWhichGeneral(id) { return id === 11 ? main : this.GetGeneralBySkillIdOnlyId(id); },
    PlaySkillSound(skill) {
      const url = skill.GetSoundUrl(this);
      return this.GetSkillFromWhichGeneral(skill.ID) ? 'custom' : url;
    },
    PlaySkillHurtSound(skill) { return skill.GetSoundUrl(this); },
    PlayDeadSound(g) { return this.IsSelf ? 'custom' : g.DeadSoundUrl; },
  };
  const skill = ID => ({
    ID, IsGeneral: true,
    SoundSkinID(target) { return this.cached || target.GetGeneralBySkillIdOnlyId(this.ID)?.SkinId || 0; },
    GetSoundUrl(target) {
      const g = target.GetGeneralBySkillIdOnlyId(this.ID);
      return [g?.CardId, this.SoundSkinID(target), g?.jueXingState];
    },
  });
  const derived = skill(11), direct = skill(10);
  direct.cached = 99;
  const original = direct.SoundSkinID;
  bindSkinVoices(scope, seat, () => skins);
  assert.deepEqual(seat.PlaySkillSound(derived), [7, 82, 2]);
  assert.deepEqual(seat.PlaySkillSound(direct), [7, 82, 2]);
  assert.deepEqual(seat.PlaySkillHurtSound(derived), [7, 82, 2]);
  assert.deepEqual(seat.PlayDeadSound(main), [82, 2]);
  assert.equal(seat.PlaySkillSound(skill(20)), 'custom');
  assert.equal(seat.PlayDeadSound(deputy), 'custom');
  assert.equal(seat.PlaySkillSound({ IsGeneral: false, GetSoundUrl: () => 'card' }), 'card');
  assert.throws(() => seat.PlaySkillSound({ ...derived, GetSoundUrl() { throw Error('abort'); } }), /abort/);
  assert.equal(seat.GetGeneralBySkillIdOnlyId(11), null);
  assert.equal(direct.SoundSkinID, original);
  assert.equal(main.SkinId, 0);
  assert.equal(seat.IsSelf, true);
  skins = { 8: { id: 92, form: 1 } };
  assert.deepEqual(seat.PlaySkillSound(skill(20)), [8, 92, 1]);
  assert.deepEqual(seat.PlayDeadSound(deputy), [92, 1]);
  assert.equal(seat.PlaySkillSound(derived), 'custom');
  assert.equal(seat.PlayDeadSound(main), 'custom');
});
