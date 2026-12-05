import { orderRoutes } from '@toolbox/src/plugins/play-assist/peixiu/plays.js';
import { height, width } from './layout.mjs';

function label(laya, owner, text, color, bold) {
  const node = new laya.Text();
  Object.assign(node, { text, color, bold, font: 'Microsoft YaHei', align: 'left', valign: 'middle',
    stroke: 2, strokeColor: '#f4dfad', mouseEnabled: false });
  owner.addChild(node);
  return node;
}

function fitColumn(rows, areas, baseFont, center, side) {
  if (!rows.length) return true;
  for (const row of rows) row.root.visible = false;
  for (const font of new Set([baseFont, Math.round(baseFont * .85), Math.round(baseFont * .72)])) {
    const line = Math.ceil(font * 1.28), space = Math.ceil(font * .35);
    for (const row of rows) {
      row.heading.fontSize = font;
      for (const node of row.steps) node.fontSize = font;
    }
    let best;
    for (const area of areas) {
      const limit = width(area) - 4, positions = [];
      let y = 0, used = 0;
      for (const row of rows) {
        positions.push({ row, y });
        used = Math.max(used, row.heading.textWidth);
        y += line;
        let x = 0;
        for (const node of row.steps) {
          const w = Math.ceil(node.textWidth);
          if (x && x + w > limit) { x = 0; y += line; }
          positions.push({ node, x, y });
          used = Math.max(used, x + w);
          x += w + space;
        }
        y += line + space * 2;
      }
      const h = y - space * 2;
      if (used > limit || h > height(area) - 2) continue;
      const top = Math.max(area.top + 1, Math.min(center - h / 2, area.bottom - h - 1));
      const x = (area.left + area.right - used) / 2;
      const score = Math.abs(top + h / 2 - center) + h * .45 + (side === 'left' ? -x : x) * .04;
      if (!best || score < best.score) best = { x, top, positions, score };
    }
    if (!best) continue;
    let rowTop = 0;
    for (const entry of best.positions) {
      if (entry.row) {
        rowTop = entry.y;
        entry.row.root.pos(Math.round(best.x), Math.round(best.top + rowTop));
        entry.row.root.visible = true;
      } else entry.node.pos(entry.x, entry.y - rowTop);
    }
    return true;
  }
  return false;
}

export function createRouteLabels(laya, layer, accessibleList) {
  let contentKey = '', layoutKey = '', rows = [];
  return function update(layout, plan, picks, focus) {
    layer.visible = Boolean(layout && picks?.length);
    if (accessibleList) accessibleList.hidden = !layer.visible;
    if (!layer.visible) return;
    const sorted = orderRoutes(plan.paths, picks).picks;
    const hits = sorted.map(([first]) => Boolean(first && !first.missing &&
      (focus?.ids.has(first.id) || focus?.suits.has(first.suit))));
    const content = JSON.stringify(sorted.map((route, i) => [hits[i], ...route.map(p => p.aria)]));
    if (content !== contentKey) {
      for (const row of rows) row.root.destroy(true);
      accessibleList?.replaceChildren();
      contentKey = content;
      layoutKey = '';
      rows = sorted.map((route, index) => {
        const root = layer.addChild(new laya.Sprite());
        root.name = 'sgs-remake-peixiu-route-' + (index + 1);
        root.mouseEnabled = false;
        const missing = route.filter(p => p.missing).length;
        const heading = label(laya, root, '走法' + '一二三'[index] + ' · ' + (missing ? '缺' + missing : '可走'),
          hits[index] ? '#80340f' : '#503819', true);
        const steps = route.map((pick, step) => {
          const node = label(laya, root, (step ? '› ' : '') + pick.label,
            pick.suit <= 2 ? '#962b24' : '#29231d', !step);
          if (!step && hits[index]) node.underline = true;
          return node;
        });
        const description = accessibleList?.ownerDocument.createElement('li');
        if (description) {
          description.textContent = heading.text + '，' + route.map(pick => pick.aria).join('、');
          accessibleList.append(description);
        }
        return { root, heading, steps, description };
      });
    }
    const key = JSON.stringify(layout);
    if (layoutKey === key) return;
    layoutKey = key;
    fitColumn(rows.slice(0, 1), layout.left, layout.font, layout.center, 'left');
    if (!fitColumn(rows.slice(1), layout.right, layout.font, layout.center, 'right') && rows.length === 3) {
      // A portrait or city banner can leave different widths above and below the midpoint.
      const upper = layout.right.map(r => ({ ...r, bottom: Math.min(r.bottom, layout.center - 2) }));
      const lower = layout.right.map(r => ({ ...r, top: Math.max(r.top, layout.center + 2) }));
      fitColumn([rows[1]], upper, layout.font, layout.center, 'right');
      fitColumn([rows[2]], lower, layout.font, layout.center, 'right');
    }
    for (const row of rows) if (row.description) row.description.hidden = !row.root.visible;
  };
}
