// Only render in the native table. The WebView never receives cards or decisions.
export function createHint(runtime) {
  let box, last;
  function clear() {
    if (box && !box.destroyed) box.destroy(true);
    box = last = null;
  }
  function render(hint) {
    if (!hint) return clear();
    const container = runtime.scene()?.pokerDdzContainer;
    const Laya = runtime.window.Laya;
    if (!container || container.destroyed || !Laya?.Text) return clear();
    const width = container.width || Laya.stage.width;
    const bar = container.getChildByName('sgsol-remake-poker-recorder');
    const bottom = container.dizhuCard;
    const y = Math.max(10, bar ? bar.y + bar.height * bar.scaleY + 6 : 10);
    const key = [hint.title, hint.cards, !!hint.takeover, width, y, bottom?.x, bottom?.y].join('|');
    if (last === key && box?.parent === container && !box.destroyed) return;
    clear();
    last = key;
    box = new Laya.Sprite();
    box.name = 'sgsol-cloud-advice';
    box.mouseEnabled = !!hint.takeover;
    box.mouseThrough = true;
    box.zOrder = 10;
    const text = (content, size, color) => {
      const label = new Laya.Text();
      label.mouseEnabled = false;
      label.fontSize = size;
      label.color = color;
      label.text = content;
      label.valign = 'middle';
      label.align = 'center';
      box.addChild(label);
      return label;
    };
    const title = text('玄算 · ' + hint.title, 20, '#f2ca88');
    const cards = hint.takeover ? text('手动接管', 21, '#ffebd1') : hint.cards && text(hint.cards, 23, '#fff5df');
    const tw = Math.ceil(title.textWidth) + 32;
    const cw = cards ? Math.ceil(cards.textWidth) + 30 : 0;
    const stacked = cw + tw > Math.min(width - 30, 640);
    const w = stacked ? Math.max(tw, cw) : tw + cw;
    const h = stacked ? 74 : 42;
    const scale = Math.min(1, (width - 24) / w);
    if (!(scale > 0)) return clear();
    let top = y;
    if (bottom?.visible && !bottom.destroyed && bottom.y <= y + h &&
        bottom.x + bottom.width * bottom.scaleX > (width - w * scale) / 2 && bottom.x < (width + w * scale) / 2)
      top = Math.max(top, bottom.y + bottom.height * bottom.scaleY + 6);
    box.size(w, h);
    box.pos((width - w * scale) / 2, top);
    box.scale(scale, scale);
    box.graphics.drawRect(0, 0, w, h, '#211b16', '#ad844d', 1);
    box.graphics.drawRect(0, 0, 4, h, '#edc57f');
    title.size(stacked ? w : tw, stacked ? 34 : h);
    if (cards) {
      if (!stacked) box.graphics.drawLine(tw, 9, tw, h - 9, '#795934', 1);
      cards.pos(stacked ? 0 : tw, stacked ? 32 : 0);
      cards.size(stacked ? w : cw, 42);
      if (hint.takeover) {
        box.graphics.drawRect(cards.x, cards.y, cards.width, cards.height, '#773e27', '#d59d66', 1);
        cards.mouseEnabled = true;
        cards.on(Laya.Event.CLICK, box, event => {
          event.stopPropagation?.();
          hint.takeover();
        });
      }
    }
    container.addChild(box);
  }
  runtime.cleanup(clear);
  return render;
}
