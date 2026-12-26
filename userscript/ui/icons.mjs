const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_SHAPES = {
  orb: [
    ['circle', { cx: 12, cy: 12, r: 9, 'stroke-opacity': '0.42' }],
    ['path', { d: 'M12 3.5L14.5 9.5L20.5 12L14.5 14.5L12 20.5L9.5 14.5L3.5 12L9.5 9.5Z' }],
    ['circle', { cx: 12, cy: 12, r: 1.6, fill: 'currentColor', stroke: 'none' }],
  ],
  close: [
    ['path', { d: 'M17.5 6.5L6.5 17.5' }],
    ['path', { d: 'M6.5 6.5L17.5 17.5' }],
  ],
  back: [['path', { d: 'M14.5 5.5L8 12L14.5 18.5' }]],
  search: [
    ['circle', { cx: 10.5, cy: 10.5, r: 5.5 }],
    ['path', { d: 'M14.8 14.8L19.5 19.5' }],
  ],
  lobby: [
    ['path', { d: 'M3.5 10L12 4L20.5 10' }],
    ['path', { d: 'M6 10V19.5M18 10V19.5M4 19.5H20' }],
    ['path', { d: 'M10 19.5V14H14V19.5' }],
  ],
  user: [
    ['circle', { cx: 12, cy: 8.2, r: 3.7 }],
    ['path', { d: 'M4.8 20C5.4 16 8.2 14.4 12 14.4C15.8 14.4 18.6 16 19.2 20' }],
  ],
  battle: [
    ['path', { d: 'M5.5 18.5L18.5 5.5' }],
    ['path', { d: 'M14.5 5.5H18.5V9.5' }],
    ['path', { d: 'M6.5 14.5L9.5 17.5' }],
    ['path', { d: 'M18.5 18.5L5.5 5.5' }],
    ['path', { d: 'M9.5 5.5H5.5V9.5' }],
    ['path', { d: 'M17.5 14.5L14.5 17.5' }],
  ],
  purify: [
    ['path', { d: 'M12 3.5L19 6.3V11.6C19 15.9 16 19.3 12 20.7C8 19.3 5 15.9 5 11.6V6.3L12 3.5Z' }],
    ['path', { d: 'M12 8.2L13.1 10.9L15.8 12L13.1 13.1L12 15.8L10.9 13.1L8.2 12L10.9 10.9Z' }],
  ],
  welfare: [
    ['rect', { x: 4, y: 9.5, width: 16, height: 10.5, rx: 2 }],
    ['path', { d: 'M3.5 9.5H20.5V7A1.5 1.5 0 0 0 19 5.5H5A1.5 1.5 0 0 0 3.5 7Z' }],
    ['path', { d: 'M12 5.5V20' }],
    ['path', { d: 'M12 5.5C12 3.8 9.2 3 8.2 4.3C7.4 5.3 9.4 5.5 12 5.5Z' }],
    ['path', { d: 'M12 5.5C12 3.8 14.8 3 15.8 4.3C16.6 5.3 14.6 5.5 12 5.5Z' }],
  ],
  appearance: [
    ['path', { d: 'M12 18.5L4.2 10.7A11 11 0 0 1 19.8 10.7Z' }],
    ['path', { d: 'M12 18.5V7.5' }],
    ['path', { d: 'M12 18.5L8.2 8.4' }],
    ['path', { d: 'M12 18.5L15.8 8.4' }],
    ['circle', { cx: 12, cy: 19.3, r: 1, fill: 'currentColor', stroke: 'none' }],
  ],
  records: [
    ['path', { d: 'M6 3.5H17.5A1.5 1.5 0 0 1 19 5V20.5H6A2 2 0 0 1 4 18.5V5.5A2 2 0 0 1 6 3.5Z M4 17.5H19' }],
    ['path', { d: 'M8 7.5H15 M8 11.5H15' }],
  ],
  sync: [
    ['path', { d: 'M4.5 15.5A4 4 0 0 1 6.8 8.3A5.5 5.5 0 0 1 17.2 9A3.4 3.4 0 0 1 19.5 15.5' }],
    ['path', { d: 'M8.5 15L12 11.5L15.5 15M12 11.5V20' }],
  ],
  scan: [
    ['path', { d: 'M8 4H4V8M16 4H20V8M20 16V20H16M8 20H4V16M7 12H17' }],
  ],
  ingot: [['path', { d: 'M3.5 8.5C6 9 7.5 10 8.5 11.5H15.5C16.5 10 18 9 20.5 8.5L19 16.5Q12 20 5 16.5Z M6 14Q12 16 18 14' }]],
  seal: [['path', { d: 'M6 12H18L19.5 17.5H4.5Z M10 12V7A2 2 0 0 1 14 7V12 M4.5 17.5V20H19.5V17.5' }]],
  shard: [['path', { d: 'M13.5 3.5L19 8L16 19.5L7 20L5.5 12Z M13.5 3.5L12 13L16 19.5M5.5 12L12 13L19 8' }]],
  brush: [['path', { d: 'M10 13L17.5 4A1.7 1.7 0 0 1 20 6L12.5 15M12.5 15C12.5 20 8 20 4 20C6 18.5 5.5 15 8 14C9 13.5 11 14 12.5 15Z' }]],
  key: [['circle', { cx: 8, cy: 8, r: 3.8 }], ['path', { d: 'M10.8 10.8L19.5 19.5M15.4 15.4L18.2 12.6M17.4 17.4L20 14.8' }]],
  lamp: [['path', { d: 'M12 3V6M8 6H16M8 17H16M12 17V21 M10 6C4 6 4 17 10 17M14 6C20 6 20 17 14 17 M12 6V17' }]],
  knot: [['path', { d: 'M12 5L19 12L12 19L5 12Z M12 8L16 12L12 16L8 12Z M12 19V22' }]],
  bg: [
    ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5 }],
    ['path', { d: 'M3.8 16L8.5 11.2L12.2 14.8L15.4 11.8L20.2 16.2' }],
    ['circle', { cx: 8.8, cy: 8.8, r: 1.3 }],
  ],
  bubble: [
    ['path', { d: 'M5.5 5.5H18.5A2 2 0 0 1 20.5 7.5V14.2A2 2 0 0 1 18.5 16.2H9.6L5.5 19.3V16.2A2 2 0 0 1 3.5 14.2V7.5A2 2 0 0 1 5.5 5.5Z' }],
    ['path', { d: 'M8 10H16' }],
    ['path', { d: 'M8 13H13' }],
  ],
  cards: [
    ['rect', { x: 4.2, y: 6.2, width: 10.2, height: 13.6, rx: 2 }],
    ['path', { d: 'M10 4.2H17.4A2 2 0 0 1 19.4 6.2V16.2' }],
    ['path', { d: 'M9.3 11L10.8 13L9.3 15L7.8 13Z' }],
  ],
  primarySkin: [
    ['path', { d: 'M4.2 17L5.6 7.5L9.6 11.5L12 6.2L14.4 11.5L18.4 7.5L19.8 17Z' }],
    ['path', { d: 'M4.8 19.8H19.2' }],
  ],
  secondarySkin: [
    ['path', { d: 'M11.5 4.8L13.8 9.7L18.7 12L13.8 14.3L11.5 19.2L9.2 14.3L4.3 12L9.2 9.7Z' }],
    ['path', { d: 'M18.5 4.5V8.1' }],
    ['path', { d: 'M16.7 6.3H20.3' }],
  ],
  restore: [
    ['path', { d: 'M4.5 9.8H9.5V4.8' }],
    ['path', { d: 'M5.2 9.4A7.5 7.5 0 1 1 6.3 16.8' }],
  ],
  cardVip: [
    ['rect', { x: 3.5, y: 5.5, width: 17, height: 13, rx: 2.5 }],
    ['path', { d: 'M3.5 10H20.5' }],
    ['path', { d: 'M7.5 14.5H12' }],
  ],
};

export function createIcon(document, name, className = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  const shapes = ICON_SHAPES[name] ?? ICON_SHAPES.orb;
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, String(value));
    }
    svg.append(node);
  }
  return svg;
}
