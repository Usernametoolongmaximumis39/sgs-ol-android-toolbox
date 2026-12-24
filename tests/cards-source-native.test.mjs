import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeTags, sourceCaption, sourcePlacement } from '../shared/plugins/cards/source-native.js';

function fixture() {
  const tags=createNativeTags(), children=[], calls=[];
  const source={brief:'顺手',detail:'工具箱来源 · 顺手牵羊 · 来自2号位 刘备的手牌'};
  const native={x:0,y:163,width:48,height:22,visible:true,label:'明置'};
  const ui={
    Card:{CardId:1,CardName:'桃',TagArr1:['明置']},tempCardTag:['原有标签'],cardTagBtn:native,
    getCardTagBtn(){return {height:22,background:{},visible:true}},
    resetTagSize(button){button.width=button.label.length*button.labelSize+20},
    addDrawChild(button){calls.push('add');children.push(button)},
    removeDrawChild(button){calls.push('remove');children.splice(children.indexOf(button),1)},
    get ToolTip(){return this.toolTip},
    toolTip() {
      return { operationText:{innerHTML:''},descText:{innerHTML:'本来的说明'},hasOperation:false,adjusted:0,
        layoutUI(){this.adjusted++} };
    },
    layoutTagUI(){calls.push('layout');return 123},
    Clear(){calls.push('clear');this.Card=null;return true},
  };
  function paint(width=135){tags.update(ui,1,source,width,190,'#182625')}
  return {tags,ui,source,native,calls,children,paint};
}

test('native badges follow official labels, keep old slots intact and never own card input',()=>{
  const f=fixture(), {ui,tags,source,children,calls,native}=f;
  const ownedTip=ui.toolTip,clear=ui.Clear,layout=ui.layoutTagUI;
  for(let i=0;i<100;i++)f.paint();
  assert.deepEqual(calls,['add']);
  const [marker]=children;
  assert.equal(marker.label,'←顺手');
  assert.equal(marker.width,39);
  assert.equal(marker.height,16);
  assert.equal(marker.labelSize,11);
  assert.equal(marker.background.alpha,.8);
  assert.ok(marker.y+marker.height<native.y);
  assert.equal(marker.mouseEnabled,false);
  assert.equal(marker.enabled,false);
  assert.equal(marker.background.mouseEnabled,false);
  assert.equal(marker.background.ButtonMode,false);
  assert.ok(marker.UseColorFilter && marker.background.Gray);
  assert.equal(ui.cardTagBtn,native);
  assert.deepEqual(ui.Card.TagArr1,['明置']);
  assert.deepEqual(ui.tempCardTag,['原有标签']);
  const tip=ui.ToolTip();
  assert.equal(tip.operationText.innerHTML,source.detail);
  assert.equal(tip.descText.innerHTML,'本来的说明');
  ui.cardTagBtn2={x:0,y:141,width:65,height:22};
  ui.cardTagBtn3={x:0,y:119,width:65,height:22};
  assert.equal(ui.layoutTagUI(),123);
  assert.ok(marker.y+marker.height<119);
  f.paint(28);
  assert.equal(marker.visible,true);
  assert.equal(marker.label,'←');
  assert.ok(marker.x+marker.width<28 && marker.y+marker.height<119);
  f.paint(19);
  assert.equal(marker.visible,false);
  assert.equal(ui.ToolTip().operationText.innerHTML,source.detail,'details remain available on crowded cards');
  f.paint(135);
  assert.equal(marker.visible,true);
  assert.equal(marker.label,'←顺手');
  const last=ui.ToolTip();
  tags.prune();
  tags.prune();
  assert.equal(last.hasOperation,false);
  assert.equal(last.operationText.innerHTML,'');
  assert.equal(ui.toolTip,ownedTip);
  assert.equal(ui.layoutTagUI,layout);
  assert.equal(ui.Clear,clear);
  assert.deepEqual(calls,['add','layout','remove']);
  assert.equal(children.length,0);
});

test('a pool release restores wrappers before the same renderer can display another card',()=>{
  const f=fixture();
  f.paint();
  const wrapper=f.ui.toolTip;
  assert.equal(f.ui.Clear(),true);
  assert.deepEqual(f.calls,['add','remove','clear']);
  assert.equal(f.children.length,0);
  f.ui.Card={CardId:2,CardName:'闪'};
  assert.equal(wrapper().hasOperation,false);
  f.tags.prune();
  assert.deepEqual(f.calls,['add','remove','clear']);
});

test('rebinding a different or hidden face without Clear releases the marker and the original tooltip',()=>{
  for(const hide of [
    ui=>ui.Card={CardId:2,CardName:'闪'},
    ui=>ui.Card.IsVirtualCard=true,
    ui=>ui.Card.visible=false,
    ui=>ui.bmpFace={visible:false},
    ui=>ui.IsPokerCardFace=true,
    ui=>ui._visible=false,
  ]){
    const f=fixture();
    const original=f.ui.toolTip;
    f.ui.changeToolTip=function(){this.toolTip=original;return 12};
    const change=f.ui.changeToolTip;
    f.paint();
    const detail=f.ui.ToolTip(),callback=f.ui.ToolTip;
    assert.equal(detail.hasOperation,true);
    hide(f.ui);
    assert.equal(f.ui.changeToolTip(),12);
    assert.equal(f.ui.changeToolTip,change);
    assert.equal(f.ui.ToolTip,original);
    assert.equal(f.children.length,0);
    assert.equal(detail.hasOperation,false);
    assert.equal(callback().hasOperation,false);
    assert.deepEqual(f.calls,['add','remove']);
  }
});

test('the native operation section, effect descriptions and replacement callbacks have priority',()=>{
  for(const field of [{hasOperation:true},{rogueEquipTxt:{visible:true}},
    {operationText:{innerHTML:'游戏提示'}},{operationText:{_innerHTML:'另一个插件的提示'}},
    {operationText:{innerHTML:'',text:'原操作'}},{operationText:null},{layoutUI:undefined}]){
    const f=fixture();
    const original=Object.assign(f.ui.toolTip(),field);
    const before=JSON.stringify(original);
    f.ui.toolTip=()=>original;
    f.paint();
    assert.equal(f.ui.ToolTip(),original);
    assert.equal(JSON.stringify(original),before);
    const replacement=()=>({other:true});
    f.ui.toolTip=replacement;
    f.tags.prune();
    assert.equal(f.ui.toolTip,replacement);
    assert.equal(JSON.stringify(original),before);
  }
  const f=fixture();
  f.paint();
  const own=f.ui.ToolTip();
  own.operationText.innerHTML='游戏稍后接管';
  f.tags.prune();
  assert.equal(own.operationText.innerHTML,'游戏稍后接管');
  assert.equal(own.hasOperation,true);
});

test('write-only Laya markup is safe with untrusted display names; stale callbacks and hidden cards stay silent',()=>{
  const f=fixture();
  f.ui.toolTip=()=>({operationText:{_innerHTML:'',set innerHTML(v){this._innerHTML=v}},hasOperation:false,layoutUI(){}});
  f.source.detail='工具箱来源 · 甲<img src="example">&乙';
  f.paint();
  const tip=f.ui.ToolTip();
  assert.equal(tip.operationText._innerHTML,'工具箱来源 · 甲＜img src="example"＞＆乙');
  f.ui.Card.IsEmpty=true;
  assert.equal(f.ui.ToolTip().hasOperation,false);
  f.ui.layoutTagUI();
  assert.equal(f.children.length,0);
  assert.equal(tip.operationText._innerHTML,'');
});

test('a native factory that yields an existing status or throws cannot corrupt the hand',()=>{
  for(const broken of [false,true]){
    const f=fixture();
    f.ui.getCardTagBtn=()=>{if(broken)throw Error('transition');return f.native};
    f.paint();
    f.tags.prune();
    assert.equal(f.native.visible,true);
    assert.equal(f.native.label,'明置');
    assert.equal(f.native.y,163);
    assert.deepEqual(f.calls,[]);
  }
});

test('badge positions fit the exposed part of the card and avoid existing statuses across compressed layouts',()=>{
  let active=0,hidden=0;
  for(const width of [20,27,36,40,41,42,46,48,51,52,70,85,100,135])
  for(const height of [82,94,105,120,130,165,190,205])
  for(const name of ['桃','桃园结义','挟天子以令诸侯'])
  for(const count of [0,1,2,3,4]){
    const ui={Card:{CardName:name}},occupied=[];
    for(let i=0;i<count;i++){
      const label={x:0,y:height-5-(i+1)*21,width:60,height:21};
      ui[['cardTagBtn','cardTagBtn2','cardTagBtn3','macthCardTagTex'][i]]=label;
      occupied.push(label);
    }
    const caption=sourceCaption({brief:'顺手'},width);
    const place=caption&&sourcePlacement(ui,width,height,caption.width,21);
    if(!place){hidden++;continue}
    active++;
    assert.ok(place.x>=0 && place.x+caption.width<width && place.y>=36 && place.y+21<height);
    assert.ok(place.y>=46+17*Math.min(6,name.length)||place.x>=34);
    for(const r of occupied) assert.ok(place.y+21<r.y||place.y>r.y+r.height||place.x>r.x+r.width);
  }
  assert.ok(active>100&&hidden>100);
  assert.equal(sourceCaption({brief:'弃牌堆',compact:'弃牌'},52).label,'←弃牌');
  assert.equal(sourceCaption({brief:'很长的技能'},52),null);
  assert.equal(sourceCaption({brief:'顺手'},27),null);
  assert.equal(sourceCaption({brief:'顺手'},Number.NaN),null);
});

test('武将名在宽牌面完整显示，拥挤时回退到座次', () => {
  const source = { brief: '界诸葛亮', compact: '2位', general: true };
  assert.equal(sourceCaption(source, 100).label, '←界诸葛亮');
  assert.equal(sourceCaption(source, 42).label, '←2位');
});
