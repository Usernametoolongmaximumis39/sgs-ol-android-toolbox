// The native PingJianWindow has no choice list. Use its Sprite button class
// and the standard labelled-button skin beside the board, outside its cells.
export function createConflictPicker(runtime, win, { cell, options }, choose) {
  const { Sprite, Text } = runtime.window.Laya;
  if (!win.confirm_btn?.InitSkin || !win.addChild || !Sprite || !Text) return null;
  const root = new Sprite(), width = 226, height = 74 + options.length * 46;
  root.name = 'sgs-xushao-choice';
  root.size(width, height);
  root.zOrder = 10;
  root.mouseEnabled = true;
  // The crossing always has a cell, even if a corner filler was left blank.
  const anchor = win.items[cell], dx = anchor.width + 1, dy = anchor.height + 1;
  const x = anchor.x - (cell % win.row) * dx, y = anchor.y - Math.floor(cell / win.row) * dy;
  const left = x - width - 16;
  root.pos(left >= 0 ? left : x + win.row * dx + 15, Math.round(y + (win.row * dy - 1 - height) / 2));
  const release = () => { if (!root.destroyed) root.destroy(true); };
  function label(text, size, y) {
    const node = new Text();
    node.font = 'Microsoft YaHei';
    node.fontSize = size;
    node.align = 'center';
    node.valign = 'middle';
    node.mouseEnabled = false;
    node.text = text;
    node.size(width, 28);
    node.pos(0, y);
    root.addChild(node);
    return node;
  }
  try {
    win.addChild(root);
    const title = label(`共用「${win.WordsStr[cell]}」字，任选一项`, 16, 7);
    const hint = label('剩 1 秒仍未选，将随机连线', 14, height - 35);
    root.graphics.drawRect(0, 0, width, height, '#33200e', '#ffdf89', 1);
    title.color = '#ffdf89';
    hint.color = '#f3e9d1';
    for (const [i, line] of options.entries()) {
      const button = new win.confirm_btn.constructor();
      root.addChild(button);
      button.name = `sgs-xushao-pick-${line.entry.id}`;
      button.InitSkin('win_noborder_btn_normal', 'win_noborder_btn_over', 'win_noborder_btn_down',
        'win_noborder_btn_disable', 'win_noborder_btn_over');
      button.sizeGrid = '5,5,5,5';
      button.size(width - 24, 40);
      button.pos(12, 40 + i * 46);
      button.labelSize = 17;
      button.labelColors = '#f3e9d1,#fff2bc,#e4d5a0,#ab9d81,#fff2bc';
      button.label = `${line.entry.name} · ${line.entry.skill}`;
      button.ToolTip = `${line.entry.general} · ${line.entry.skill}`;
      const pick = () => {
        if (!root.destroyed && root.parent === win && !button.destroyed) choose(line.key);
      };
      button.on('click', root, pick);
    }
    return { root, release };
  } catch (error) {
    release();
    throw error;
  }
}
