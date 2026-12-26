export const panelCss = `
  :host {
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    pointer-events: none;
    font: 14px/1.35 system-ui, -apple-system, "PingFang SC", "Roboto", "Microsoft YaHei", sans-serif;
    color: #f4ead7;
    -webkit-font-smoothing: antialiased;
    -webkit-text-size-adjust: none;
    text-size-adjust: none;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  [hidden] {
    display: none !important;
  }

  button {
    font: inherit;
    color: inherit;
    border: 0;
    background: none;
    padding: 0;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  button:focus-visible {
    outline: 2px solid #f2ca7d;
    outline-offset: 2px;
  }

  .ui-root {
    position: absolute;
    left: 0;
    top: 0;
    height: var(--visible-h);
    overflow: hidden;
    transform-origin: top left;
    pointer-events: none;
  }

  .backdrop {
    position: absolute;
    inset: 0;
    pointer-events: none;
    opacity: 0;
    background: rgba(8, 6, 4, 0.34);
    transition: opacity 220ms ease, background-color 220ms ease;
  }

  .ui-root[data-mode="petals"] .backdrop {
    pointer-events: auto;
    opacity: 1;
    background: rgba(8, 6, 4, 0.32);
  }

  .ui-root[data-mode="panel"] .backdrop {
    pointer-events: auto;
    opacity: 1;
    background: rgba(8, 6, 4, 0.44);
  }

  .safe-probe {
    position: absolute;
    inset: 0;
    visibility: hidden;
    pointer-events: none;
    padding:
      env(safe-area-inset-top, 0px)
      env(safe-area-inset-right, 0px)
      env(safe-area-inset-bottom, 0px)
      env(safe-area-inset-left, 0px);
  }

  /* Docked game overlay */
  .orb-rig {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--orb-size, 48px);
    height: var(--orb-size, 48px);
    transform: translate3d(var(--x, 0px), var(--y, 0px), 0);
    transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
    will-change: transform;
    pointer-events: none;
    z-index: 3;
  }

  .orb-rig.dragging {
    transition: none;
  }

  .ui-root[data-mode="panel"] .orb-rig {
    opacity: 0;
    pointer-events: none;
  }

  .orb {
    position: absolute;
    top: 0;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    overflow: hidden;
    pointer-events: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #f4d699;
    border: 1px solid rgba(230, 190, 114, 0.64);
    background:
      radial-gradient(circle at 30% 24%, rgba(92, 66, 36, 0.96), rgba(22, 17, 13, 0.95) 72%);
    box-shadow:
      0 8px 24px rgba(0, 0, 0, 0.58),
      inset 0 1px 0 rgba(255, 238, 198, 0.28),
      inset 0 -2px 6px rgba(0, 0, 0, 0.45),
      0 0 18px rgba(218, 168, 82, 0.18);
    backdrop-filter: blur(14px) saturate(140%);
    -webkit-backdrop-filter: blur(14px) saturate(140%);
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition:
      width 240ms ease,
      height 240ms ease,
      top 240ms ease,
      transform 260ms cubic-bezier(0.22, 1, 0.36, 1),
      border-radius 240ms ease,
      opacity 280ms ease,
      border-color 200ms ease,
      box-shadow 200ms ease;
  }

  .orb::before {
    content: "";
    position: absolute;
    inset: 3px;
    border-radius: inherit;
    border: 1px solid rgba(228, 186, 114, 0.22);
    pointer-events: none;
  }

  .ui-root[data-mode="petals"] .orb {
    border-color: rgba(248, 214, 144, 0.92);
    box-shadow:
      0 10px 28px rgba(0, 0, 0, 0.64),
      inset 0 1px 0 rgba(255, 244, 212, 0.36),
      0 0 24px rgba(226, 176, 88, 0.32);
  }

  @media (hover: hover) and (pointer: fine) {
    .orb:hover {
      border-color: rgba(248, 214, 144, 0.92);
      box-shadow:
        0 10px 28px rgba(0, 0, 0, 0.64),
        inset 0 1px 0 rgba(255, 244, 212, 0.36),
        0 0 24px rgba(226, 176, 88, 0.32);
    }
  }

  .ui-root[data-side="left"] .orb {
    left: 0;
    --idle-shift: calc(0px - var(--dock-gap));
    --idle-radius: 0 100% 100% 0 / 0 22% 22% 0;
    --idle-angle: -90deg;
    --idle-ink-offset: -.5px;
  }
  .ui-root[data-side="right"] .orb {
    right: 0;
    --idle-shift: var(--dock-gap);
    --idle-radius: 100% 0 0 100% / 22% 0 0 22%;
    --idle-angle: 90deg;
    --idle-ink-offset: .5px;
  }
  .orb.is-idle {
    width: 16px;
    height: 38px;
    top: calc(50% - 19px);
    border-radius: var(--idle-radius);
    transform: translateX(var(--idle-shift));
    background: rgba(30, 21, 12, .14);
    border-color: rgba(255, 229, 178, .30);
    opacity: .74;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .orb.is-idle::before { display: none; }
  .orb.is-idle .orb-preview {
    width: max-content;
    flex: none;
    transform: translateX(var(--idle-ink-offset)) rotate(var(--idle-angle));
  }
  .orb.is-idle .orb-preview-label { display: none; }
  .orb.is-idle .orb-preview-value {
    font-size: 9.5px;
    line-height: 1.3;
    max-width: 32px;
    text-shadow: 0 1px 1px #20170b80;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .orb.is-idle .orb-icon-main { width: 12px; height: 12px; }
  .orb.is-idle .orb-dot { width: 4px; height: 4px; top: 2px; right: 2px; box-shadow: none; }
  .ui-root[data-side="left"] .orb.is-idle .orb-dot { left: 2px; right: auto; }
  .ui-root[data-mode="collapsed"] .orb:active { transform: scale(.96); }

  .ui-root[data-mode="petals"] .orb:active {
    transform: scale(0.92);
  }

  .orb-rig.dragging .orb {
    opacity: 1;
    border-radius: 50%;
    transform: scale(1.08);
    box-shadow:
      0 14px 32px rgba(0, 0, 0, 0.66),
      inset 0 1px 0 rgba(255, 244, 212, 0.36),
      0 0 28px rgba(226, 176, 88, 0.4);
  }

  .orb-icon {
    position: absolute;
    pointer-events: none;
    width: 24px;
    height: 24px;
    transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
  }

  .orb-icon-close {
    opacity: 0;
    transform: rotate(-75deg) scale(0.65);
  }

  .ui-root[data-mode="petals"] .orb-icon-main {
    opacity: 0;
    transform: rotate(75deg) scale(0.65);
  }

  .ui-root[data-mode="petals"] .orb-icon-close {
    opacity: 1;
    transform: rotate(0deg) scale(1);
  }

  .orb-dot {
    position: absolute;
    top: 5px;
    right: 8px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #e56a4f;
    border: 1.5px solid #1b1612;
    box-shadow: 0 0 8px rgba(229, 106, 79, 0.7);
    opacity: 0;
    transform: scale(0.5);
    transition: opacity 180ms ease, transform 180ms ease;
    pointer-events: none;
  }

  .orb.has-status .orb-dot {
    opacity: 1;
    transform: scale(1);
  }

  .orb.has-preview .orb-icon-main { opacity: 0; }

  .orb-preview {
    display: grid;
    justify-items: center;
    align-content: center;
    width: 80%;
    gap: 1px;
    line-height: 1;
    white-space: nowrap;
    pointer-events: none;
  }

  .orb-preview-label { color: #e1c18a; font-size: 10px; }
  .orb-preview-value {
    color: #fff0d1;
    font-size: 12px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }

  /* Sculpted Teardrop 6-Petal Flower */
  .petal-ring {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 0;
    height: 0;
    pointer-events: none;
  }

  .petal-halo {
    position: absolute;
    left: 0;
    top: 0;
    width: calc(var(--bloom-r, 82px) * 2.55);
    height: calc(var(--bloom-r, 82px) * 2.55);
    border-radius: 50%;
    background: radial-gradient(
      circle,
      rgba(224, 174, 86, 0.17) 0%,
      rgba(192, 142, 64, 0.06) 44%,
      rgba(20, 16, 13, 0) 70%
    );
    transform: translate(-50%, -50%) scale(0.4);
    opacity: 0;
    transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease;
    pointer-events: none;
  }

  .ui-root[data-mode="petals"] .petal-halo {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }

  .petal {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--petal-size, 58px);
    height: var(--petal-size, 58px);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #f7e9cb;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transform: translate(-50%, -50%) translate3d(0px, 0px, 0) scale(0.32);
    transition:
      transform 310ms cubic-bezier(0.34, 1.46, 0.64, 1) calc(var(--i, 0) * 22ms),
      opacity 180ms ease calc(var(--i, 0) * 18ms),
      visibility 200ms ease;
  }

  .petal::before {
    content: "";
    position: absolute;
    inset: 1px;
    border-radius: 50% 50% 50% 14%;
    transform: rotate(var(--petal-rot, 45deg));
    border: 1px solid rgba(228, 186, 114, 0.54);
    background:
      radial-gradient(circle at 38% 32%, rgba(72, 54, 34, 0.94), rgba(22, 17, 13, 0.94) 76%);
    box-shadow:
      0 10px 24px rgba(0, 0, 0, 0.56),
      inset 0 1px 0 rgba(255, 236, 194, 0.22);
    backdrop-filter: blur(16px) saturate(135%);
    -webkit-backdrop-filter: blur(16px) saturate(135%);
    transition: border-color 180ms ease, box-shadow 180ms ease, background 180ms ease, transform 180ms ease;
  }

  .ui-root[data-mode="petals"] .petal {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transform: translate(-50%, -50%) translate3d(var(--px, 0px), var(--py, 0px), 0) scale(1);
  }

  @media (hover: hover) and (pointer: fine) {
    .ui-root[data-mode="petals"] .petal:hover::before {
      border-color: rgba(248, 214, 146, 0.9);
      box-shadow:
        0 12px 28px rgba(0, 0, 0, 0.62),
        0 0 18px rgba(224, 174, 86, 0.28),
        inset 0 1px 0 rgba(255, 242, 208, 0.3);
    }
  }

  .ui-root[data-mode="petals"] .petal:active {
    transform: translate(-50%, -50%) translate3d(var(--px, 0px), var(--py, 0px), 0) scale(0.9);
    transition-delay: 0ms;
  }

  .ui-root[data-mode="petals"] .petal:active::before {
    border-color: rgba(248, 214, 146, 0.95);
    background:
      radial-gradient(circle at 38% 32%, rgba(110, 80, 44, 0.96), rgba(36, 27, 19, 0.95) 78%);
  }

  .petal.is-active::before {
    border-color: rgba(246, 210, 138, 0.92);
    background:
      radial-gradient(circle at 38% 32%, rgba(98, 70, 38, 0.96), rgba(32, 24, 17, 0.95) 78%);
    box-shadow:
      0 12px 28px rgba(0, 0, 0, 0.62),
      0 0 18px rgba(228, 178, 92, 0.32),
      inset 0 1px 0 rgba(255, 242, 208, 0.3);
  }

  .petal-content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    pointer-events: none;
  }

  .petal-icon {
    width: 22px;
    height: 22px;
    flex: none;
    color: #f0cc88;
  }

  .petal-label {
    font-size: 11.5px;
    line-height: 1.05;
    font-weight: 600;
    letter-spacing: 0.3px;
    white-space: nowrap;
  }

  /* Android Game-Assistant Edge Drawer (Landscape) & Bottom Sheet (Portrait) */
  .drawer {
    position: absolute;
    z-index: 4;
    display: flex;
    overflow: hidden;
    border: 1px solid rgba(222, 180, 106, 0.4);
    background: linear-gradient(166deg, rgba(28, 22, 18, 0.94), rgba(16, 13, 10, 0.94));
    backdrop-filter: blur(22px) saturate(145%);
    -webkit-backdrop-filter: blur(22px) saturate(145%);
    box-shadow:
      0 22px 54px rgba(0, 0, 0, 0.72),
      inset 0 1px 0 rgba(255, 236, 194, 0.16);
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    will-change: transform, opacity;
    transition:
      transform 280ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 200ms ease,
      visibility 240ms ease;
    touch-action: pan-y;
  }

  .drawer.swiping {
    transition: none;
  }

  .ui-root[data-layout="landscape"] .drawer {
    top: 8px;
    bottom: 8px;
    width: var(--drawer-w, 440px);
    max-width: calc(100% - 16px);
  }

  .ui-root[data-layout="landscape"][data-side="right"] .drawer {
    right: 0;
    left: auto;
    border-right: 0;
    border-radius: 24px 0 0 24px;
    flex-direction: row-reverse;
  }

  .ui-root[data-layout="landscape"][data-side="right"]:not([data-mode="panel"]) .drawer {
    transform: translate3d(104%, 0, 0);
  }

  .ui-root[data-layout="landscape"][data-side="left"] .drawer {
    left: 0;
    right: auto;
    border-left: 0;
    border-radius: 0 24px 24px 0;
    flex-direction: row;
  }

  .ui-root[data-layout="landscape"][data-side="left"]:not([data-mode="panel"]) .drawer {
    transform: translate3d(-104%, 0, 0);
  }

  .ui-root[data-layout="portrait"] .drawer {
    left: 8px;
    right: 8px;
    bottom: 0;
    top: auto;
    width: auto;
    max-height: min(82%, 560px);
    border-bottom: 0;
    border-radius: 24px 24px 0 0;
    flex-direction: column-reverse;
  }

  .ui-root[data-layout="portrait"]:not([data-mode="panel"]) .drawer {
    transform: translate3d(0, 104%, 0);
  }

  .ui-root[data-mode="panel"] .drawer {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transform: translate3d(var(--swipe-x, 0px), var(--swipe-y, 0px), 0);
  }

  /* Thumb Rail */
  .thumb-rail {
    flex: none;
    display: flex;
    background: rgba(10, 8, 6, 0.44);
  }

  .ui-root[data-layout="landscape"] .thumb-rail {
    width: 64px;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    padding: 8px 6px;
  }

  .ui-root[data-layout="landscape"][data-side="right"] .thumb-rail {
    border-left: 1px solid rgba(216, 174, 102, 0.14);
  }

  .ui-root[data-layout="landscape"][data-side="left"] .thumb-rail {
    border-right: 1px solid rgba(216, 174, 102, 0.14);
  }

  .ui-root[data-layout="portrait"] .thumb-rail {
    width: 100%;
    flex-direction: row;
    align-items: center;
    gap: 6px;
    padding: 7px 10px calc(8px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid rgba(216, 174, 102, 0.14);
  }

  .tab-strip {
    display: flex;
    gap: 4px;
  }

  .ui-root[data-layout="landscape"] .tab-strip {
    flex: 1 1 auto;
    width: 100%;
    flex-direction: column;
    justify-content: flex-start;
  }

  .ui-root[data-layout="portrait"] .tab-strip {
    flex: 1 1 auto;
    display: grid;
    grid-template-columns: repeat(var(--tab-count, 6), minmax(0, 1fr));
  }

  .tab-btn {
    border-radius: 12px;
    border: 1px solid transparent;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: #bcae98;
    transition: background 160ms ease, border-color 160ms ease, color 160ms ease, transform 120ms ease;
  }

  .ui-root[data-layout="landscape"] .tab-btn {
    width: 100%;
    flex: 1 1 0;
    min-height: 38px;
    max-height: 50px;
    padding: 3px 2px;
  }

  .ui-root[data-layout="portrait"] .tab-btn {
    min-height: 44px;
    padding: 4px 2px;
  }

  .tab-btn:hover {
    background: rgba(216, 174, 102, 0.09);
    color: #f0dbb3;
  }

  .tab-btn:active {
    transform: scale(0.94);
  }

  .tab-btn[aria-selected="true"] {
    background: linear-gradient(155deg, rgba(216, 174, 102, 0.25), rgba(146, 104, 44, 0.16));
    border-color: rgba(238, 198, 122, 0.58);
    color: #fbe5b8;
    opacity: 1;
    box-shadow: inset 0 1px 0 rgba(255, 238, 198, 0.18);
  }

  .tab-btn-icon {
    width: 17px;
    height: 17px;
  }

  .tab-btn-text {
    font-size: 10px;
    line-height: 1;
    font-weight: 550;
    white-space: nowrap;
  }

  .rail-flower-btn {
    flex: none;
    border-radius: 12px;
    border: 1px solid rgba(216, 174, 102, 0.28);
    background: rgba(216, 174, 102, 0.08);
    color: #ebcf9b;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    transition: background 160ms ease, border-color 160ms ease, transform 120ms ease;
  }

  .ui-root[data-layout="landscape"] .rail-flower-btn {
    width: 100%;
    height: 40px;
    margin-top: 6px;
  }

  .ui-root[data-layout="portrait"] .rail-flower-btn {
    width: 48px;
    height: 44px;
  }

  .rail-flower-btn:hover {
    background: rgba(216, 174, 102, 0.16);
    border-color: rgba(238, 198, 122, 0.56);
  }

  .rail-flower-btn:active {
    transform: scale(0.94);
  }

  .rail-flower-btn svg {
    width: 16px;
    height: 16px;
  }

  .rail-flower-btn span {
    font-size: 10px;
    line-height: 1;
    font-weight: 600;
  }

  /* Drawer Main Content */
  .drawer-main {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    position: relative;
  }

  .portrait-handle {
    display: none;
    justify-content: center;
    padding: 8px 0 2px;
    flex: none;
    cursor: grab;
  }

  .ui-root[data-layout="portrait"] .portrait-handle {
    display: flex;
  }

  .portrait-handle::before {
    content: "";
    width: 38px;
    height: 4px;
    border-radius: 999px;
    background: rgba(226, 186, 114, 0.34);
  }

  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 14px 7px;
    flex: none;
  }

  .drawer-title-group {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .drawer-title {
    margin: 0;
    font-size: 15px;
    font-weight: 650;
    color: #f7e6c3;
    letter-spacing: 0.3px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .header-pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(216, 174, 102, 0.14);
    border: 1px solid rgba(216, 174, 102, 0.26);
    color: #e4be7b;
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
    flex: none;
  }

  .close-btn {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid rgba(216, 174, 102, 0.24);
    background: rgba(255, 240, 210, 0.06);
    color: #e8cfa0;
    flex: none;
    transition: background 160ms ease, border-color 160ms ease, transform 120ms ease;
  }

  .close-btn:hover {
    background: rgba(216, 174, 102, 0.16);
    border-color: rgba(238, 198, 122, 0.56);
  }

  .close-btn:active {
    transform: scale(0.92);
  }

  .close-btn svg {
    width: 15px;
    height: 15px;
  }

  .card-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    touch-action: pan-y;
    padding: 4px 14px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    scrollbar-width: thin;
    scrollbar-color: rgba(216, 174, 102, 0.32) transparent;
  }

  .card-body::-webkit-scrollbar {
    width: 4px;
  }

  .card-body::-webkit-scrollbar-thumb {
    border-radius: 4px;
    background: rgba(216, 174, 102, 0.32);
  }

  .status {
    margin: 0;
    padding: 7px 10px;
    border-radius: 12px;
    border: 1px solid rgba(229, 124, 96, 0.42);
    background: rgba(155, 55, 38, 0.24);
    color: #f8c0af;
    font-size: 12px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .pane {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  /* Borderless Surface-Layered Sections & Control-Center Tactile Tiles */
  .section-block {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .section-heading {
    margin: 0;
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.6px;
    color: #d6ad67;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .section-heading::before {
    content: "";
    width: 3px;
    height: 11px;
    border-radius: 2px;
    background: linear-gradient(180deg, #f3d28e, #b7843d);
  }

  .tile-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .reveal-options { display: grid; gap: 5px; margin-top: 3px; }
  .reveal-option {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    color: #e6d8be;
    font-size: 12px;
  }
  .reveal-levels {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: 11px;
    background: #0d090652;
  }
  .reveal-levels button {
    flex: 1 1 0;
    min-width: 0;
    min-height: 32px;
    padding: 0;
    border-radius: 8px;
    color: #d4c3ac;
    font-size: 12px;
    white-space: nowrap;
  }
  .reveal-levels button:hover { background: #efc47d16; }
  .reveal-levels button[aria-pressed="true"] {
    font-weight: 700;
    color: #ffe3ac;
    background: linear-gradient(180deg, #9d703d80, #79512970);
    box-shadow: inset 0 0 0 1px #f0c67878;
  }

  .tile-switch {
    min-height: 46px;
    padding: 7px 10px;
    border-radius: 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    text-align: left;
    background: rgba(255, 244, 222, 0.055);
    border: 1px solid rgba(216, 174, 102, 0.14);
    transition: background 180ms ease, border-color 180ms ease, box-shadow 180ms ease, transform 120ms ease;
  }

  .tile-switch:hover:not(:disabled) {
    border-color: rgba(226, 186, 114, 0.34);
    background: rgba(255, 244, 222, 0.08);
  }

  .tile-switch:active:not(:disabled) {
    transform: scale(0.96);
  }

  .tile-switch[aria-checked="true"] {
    background: linear-gradient(135deg, rgba(196, 144, 60, 0.32), rgba(122, 82, 28, 0.24));
    border-color: rgba(240, 198, 120, 0.56);
    box-shadow: inset 0 1px 0 rgba(255, 238, 198, 0.18);
  }

  .tile-switch:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .tile-master {
    width: 100%;
    min-height: 44px;
    padding: 7px 12px;
  }

  .tile-title {
    font-size: 12.5px;
    font-weight: 550;
    line-height: 1.25;
    color: #f3ead8;
    min-width: 0;
  }

  .tile-switch[aria-checked="true"] .tile-title {
    color: #fff2d4;
  }

  .track {
    flex: none;
    position: relative;
    width: 34px;
    height: 20px;
    border-radius: 999px;
    background: rgba(98, 86, 74, 0.68);
    border: 1px solid rgba(255, 240, 214, 0.14);
    transition: background 180ms ease, border-color 180ms ease;
  }

  .track::after {
    content: "";
    position: absolute;
    width: 14px;
    height: 14px;
    top: 2px;
    left: 2px;
    border-radius: 50%;
    background: #e6dac2;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1), background 180ms ease;
  }

  [aria-checked="true"] .track {
    background: linear-gradient(135deg, #d19b49, #966828);
    border-color: rgba(246, 212, 146, 0.62);
  }

  [aria-checked="true"] .track::after {
    transform: translateX(14px);
    background: #fff6dc;
  }

  /* Rewards & Codes */
  .reward-control-state {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: none;
    white-space: nowrap;
  }

  .reward-control-state small {
    color: #e4be7b;
    font-size: 11px;
    font-weight: 600;
  }

  .reward-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .ui-root[data-layout="portrait"] .reward-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .reward-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-height: 35px;
    min-width: 0;
    position: relative;
    white-space: nowrap;
    padding: 4px 8px;
    border-radius: 10px;
    border: 1px solid rgba(216, 174, 102, 0.34);
    background: rgba(66, 50, 32, 0.56);
    text-align: left;
    transition: background 160ms ease, border-color 160ms ease, opacity 160ms ease, transform 120ms ease;
  }

  .reward-card:active:not(:disabled) {
    transform: scale(0.96);
  }

  .reward-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11.5px;
    font-weight: 500;
  }

  .reward-mark {
    color: #efc074;
    flex: none;
    font-size: 10.5px;
    font-weight: 600;
  }

  .reward-card[aria-pressed="true"] {
    color: #9e8e79;
    border-color: rgba(130, 109, 88, 0.24);
    background: rgba(255, 245, 224, 0.035);
  }

  .reward-card[aria-pressed="true"] .reward-name {
    text-decoration: line-through;
  }

  .reward-card[aria-pressed="true"] .reward-mark {
    color: #8c7d6a;
  }

  .reward-codes {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 12px;
    background: rgba(255, 244, 222, 0.045);
    border: 1px solid rgba(216, 174, 102, 0.14);
    white-space: nowrap;
    font-size: 12px;
    color: #ebd09f;
  }

  .reward-code-actions {
    min-width: 0;
    display: flex;
    gap: 6px;
  }

  .reward-code-actions button {
    min-height: 30px;
    padding: 3px 12px;
    white-space: nowrap;
    border-radius: 9px;
    border: 1px solid rgba(216, 174, 102, 0.34);
    background: rgba(45, 36, 28, 0.78);
    color: #eedec1;
    font-size: 11.5px;
    font-weight: 600;
    transition: background 160ms ease, border-color 160ms ease, transform 120ms ease;
  }

  .reward-code-actions button:active:not(:disabled) {
    transform: scale(0.95);
  }

  .reward-code-actions [aria-checked="true"],
  .reward-code-actions [aria-pressed="true"] {
    border-color: #dfaa56;
    color: #ffedc4;
    background: linear-gradient(155deg, rgba(132, 92, 40, 0.9), rgba(84, 58, 26, 0.9));
  }

  .reward-grid :disabled,
  .reward-code-actions :disabled,
  [data-option="autoClaim"]:disabled {
    opacity: 0.52;
    cursor: default;
  }

  .reward-status,
  .native-status {
    margin: 2px 0 0;
    color: #c7b497;
    font-size: 11px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  /* Legacy Cards & Native Appearance Tiles */
  .poker-advisor .section-heading { display: flex; align-items: center; gap: 8px; }
  .advisor-badge {
    margin-left: auto;
    padding: 2px 8px;
    color: #e6cea4;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0;
    border: 1px solid #735938;
    border-radius: 12px;
  }
  .advisor-badge[data-live="true"] { color: #afebcc; border-color: #57876f; }
  .advisor-note, .advisor-detail { font-size: 12px; line-height: 1.55; color: #ccbea9; }
  .advisor-detail { color: #ffe0a3; overflow-wrap: anywhere; }
  .poker-advisor .legacy-actions { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .poker-advisor .advisor-primary { background: #644521; border-color: #b38a50; color: #fff1ce; }
  .poker-advisor .advisor-stop { background: #522d22; border-color: #ae6e53; color: #ffdfcb; }
  .poker-advisor .action-tile:first-child { grid-column: 1 / -1; }
  .advisor-record { font-size: 12px; line-height: 1.6; color: #b8e4c9; }
  .advisor-options { display: grid; gap: 6px; }
  .poker-advisor .advisor-wide { grid-column: 1 / -1; }
  .poker-advisor [hidden] { display: none; }

  .legacy-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .action-tile {
    min-height: 42px;
    padding: 6px 10px;
    border-radius: 12px;
    border: 1px solid rgba(216, 174, 102, 0.32);
    background: rgba(58, 45, 31, 0.58);
    color: #f4deb5;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    transition: border-color 160ms ease, background 160ms ease, transform 120ms ease;
  }

  .action-tile svg {
    width: 16px;
    height: 16px;
    color: #eab96c;
    flex: none;
  }

  .action-tile:not(:disabled):hover {
    border-color: rgba(242, 202, 128, 0.72);
    background: rgba(82, 62, 38, 0.74);
  }

  .action-tile:not(:disabled):active {
    transform: scale(0.96);
  }

  .action-tile:disabled {
    opacity: 0.48;
    cursor: default;
  }

  .appearance-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 7px;
  }

  .ui-root[data-layout="portrait"] .appearance-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .appearance-tile {
    min-height: 64px;
    padding: 8px 6px;
    border-radius: 14px;
    border: 1px solid rgba(216, 174, 102, 0.28);
    background: rgba(255, 244, 222, 0.055);
    color: #f3e2c2;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 550;
    white-space: nowrap;
    transition: border-color 160ms ease, background 160ms ease, transform 120ms ease;
  }

  .appearance-tile svg {
    width: 20px;
    height: 20px;
    color: #eec47c;
  }

  .appearance-tile:not(:disabled):hover {
    border-color: rgba(242, 202, 128, 0.7);
    background: rgba(216, 174, 102, 0.14);
  }

  .appearance-tile:not(:disabled):active {
    transform: scale(0.95);
  }

  .appearance-tile:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .appearance-tile-restore {
    border-color: rgba(216, 134, 96, 0.36);
    background: rgba(160, 68, 44, 0.14);
    color: #f6c9b2;
  }

  .appearance-tile-restore svg {
    color: #eb9d7e;
  }

  .appearance-dynamic {
    width: 100%;
    margin-top: 7px;
  }

  .native-reminder {
    min-height: 42px;
    padding: 6px 8px;
    gap: 5px;
  }

  .native-reminder .tile-title {
    font-size: 11px;
    white-space: nowrap;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 8px;
    padding: 28px 16px;
    border-radius: 16px;
    border: 1px dashed rgba(216, 174, 102, 0.26);
    background: rgba(255, 245, 224, 0.025);
  }

  .empty-title {
    margin: 0;
    font-size: 14px;
    font-weight: 650;
    color: #f2ddb6;
  }

  .empty-desc {
    margin: 0;
    font-size: 12px;
    line-height: 1.5;
    color: #baa991;
    max-width: 260px;
  }

  .records-overview, .record-section { display: grid; gap: 10px; }
  .record-section { min-width: 0; }
  .record-section .section-heading { margin: 0; }
  .record-heading, .record-pagination, .sync-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 7px 12px; }
  .record-heading, .record-pagination { justify-content: space-between; }
  .record-note { margin: 0; color: #c5b599; font-size: 11px; line-height: 1.55; overflow-wrap: anywhere; }
  .record-link { width: fit-content; min-height: 28px; color: #f1cc86; font-size: 11px; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; }
  .record-link:disabled, .record-filter:disabled, .sync-primary:disabled { opacity: .45; cursor: default; }
  .record-assets, .record-metrics { display: grid; gap: 6px; }
  .record-assets { grid-template-columns: repeat(auto-fit, minmax(min(100%, 98px), 1fr)); }
  .record-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .record-asset, .record-metric { min-width: 0; padding: 7px 8px; border-radius: 8px; background: #e4be7810; }
  .record-asset { display: flex; align-items: center; gap: 6px; }
  .record-asset > div, .record-metric { display: grid; min-width: 0; gap: 2px; }
  .record-picture { position: relative; display: grid; place-items: center; color: #d6b275; width: 23px; height: 23px; flex: none; }
  .record-picture svg { width: 17px; height: 17px; }
  .record-picture img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #282015; }
  .record-label { color: #d6c4a3; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .record-value { color: #f6dfab; font-size: 15px; line-height: 1.2; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .record-metric .record-value { font-size: 22px; }
  .record-alerts:empty { display: none; }
  .record-warning { margin: 0; padding: 5px 8px; color: #f1b3a0; background: #a04b3529; border-inline-start: 2px solid #b16b53; font-size: 11px; line-height: 1.55; }
  .record-warning + .record-warning { margin-top: 4px; }
  .record-input { width: 100%; min-width: 0; min-height: 34px; padding: 5px 8px; border: 1px solid #6d5435; border-radius: 7px; background: #15100c; color: #f4ead7; font: inherit; font-size: 12px; }
  .record-input:focus-visible { outline: 2px solid #e5bc73; outline-offset: 1px; }
  .record-filters { display: flex; flex-wrap: wrap; gap: 5px; }
  .contribution-actions { column-gap: 12px; }
  .contribution-actions .record-link { display: inline-flex; align-items: center; min-height: 32px; }
  .record-filter { min-height: 30px; padding: 4px 8px; border-radius: 6px; background: #e4be7810; color: #e6d5b7; white-space: nowrap; font-size: 11px; }
  .record-filter[aria-pressed="true"] { color: #ffe0a0; background: #d9a9572f; }
  .record-list { display: grid; min-width: 0; }
  .record-entry { display: flex; align-items: baseline; flex-wrap: wrap; column-gap: 9px; row-gap: 3px; padding: 8px 0; border-top: 1px solid #d6ad662e; font-size: 12px; overflow-wrap: anywhere; }
  .record-entry p { margin: 0; width: 100%; }

  .sync-state { color: #e8c481; font-size: 12px; }
  .sync-state.is-connected { color: #b4d5ac; }
  .sync-identity { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 9px; font-variant-numeric: tabular-nums; }
  .sync-pass { color: #f6dfab; font-size: 13px; letter-spacing: .14em; font-variant-numeric: tabular-nums; }
  .sync-primary { display: inline-flex; gap: 6px; align-items: center; min-height: 36px; padding: 5px 10px; border: 1px solid #977240; border-radius: 8px; background: #705127; color: #ffebc5; font-size: 12px; white-space: nowrap; }
  .sync-primary svg { width: 17px; height: 17px; flex: none; }
  .sync-secondary { min-height: 36px; padding: 5px 10px; border: 1px solid #6f5634; border-radius: 8px; background: #e4be7810; color: #e9d3a5; font-size: 12px; white-space: nowrap; }
  .sync-secondary[aria-expanded="true"] { border-color: #aa8650; color: #ffe4b0; }
  .sync-secondary:disabled, .manual-binding:disabled button { opacity: .45; cursor: default; }
  .sync-transfers { padding-block: 2px; gap: 6px; }
  .sync-message { margin: 0; color: #ead2a1; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
  .sync-message.is-error { color: #f3bbac; }
  .sync-join { display: grid; gap: 8px; }
  .sync-join label { display: grid; gap: 4px; max-width: 220px; }
  .manual-binding, .manual-body, .manual-form { display: grid; min-width: 0; gap: 8px; margin: 0; }
  .manual-binding { padding: 10px 0 0; border: 0; border-top: 1px solid #d6ad662e; }
  .manual-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; padding: 3px; border-radius: 8px; background: #09070550; }
  .manual-options button { background: transparent; min-width: 0; padding-inline: 3px; }
  .manual-form button { justify-self: start; }
  .manual-field { display: grid; gap: 4px; min-width: 0; color: #d6c4a3; font-size: 11px; }
  .manual-field textarea, .sync-recovery-output { resize: vertical; overflow-wrap: anywhere; }
  .manual-pin-row { display: flex; flex-wrap: wrap; align-items: end; gap: 5px 10px; }
  .manual-pin { width: 9ch; letter-spacing: .16em; font-variant-numeric: tabular-nums; }
  .manual-join { padding: 8px; background: #d6ad6613; border-inline-start: 2px solid #aa8650; }
  .manual-recovery summary { min-height: 28px; padding-block: 5px; color: #f1cc86; font-size: 11px; cursor: pointer; }
  .manual-recovery summary:focus-visible { outline: 2px solid #f2ca7d; outline-offset: 2px; }
  .manual-recovery[open] .manual-form { margin-block-start: 5px; }
  .sync-camera { display: grid; position: relative; place-items: center; border-radius: 8px; overflow: hidden; height: clamp(126px, calc(var(--visible-h) * .43), 270px); background: #090705; }
  .sync-camera video { position: absolute; width: 100%; height: 100%; object-fit: contain; }
  .sync-finder { position: relative; height: 82%; max-width: 88%; aspect-ratio: 1; border: 1px solid #fff1cfcc; border-radius: 6px; pointer-events: none; }

  /* One fixed row of phone navigation; title and content scroll together. */
  .ui-root[data-compact="true"] .drawer {
    border-radius: 12px;
    flex-direction: column;
    max-width: none;
  }
  .ui-root[data-compact="true"][data-layout="landscape"] .drawer {
    top: var(--safe-top);
    bottom: var(--safe-bottom);
    width: var(--drawer-w);
    flex-direction: column;
  }
  .ui-root[data-compact="true"][data-layout="landscape"][data-side="right"] .drawer {
    right: var(--safe-right);
    border-radius: 12px 0 0 12px;
  }
  .ui-root[data-compact="true"][data-layout="landscape"][data-side="left"] .drawer {
    left: var(--safe-left);
    border-radius: 0 12px 12px 0;
  }
  .ui-root[data-compact="true"][data-layout="portrait"] .drawer {
    left: var(--safe-left);
    right: var(--safe-right);
    bottom: var(--safe-bottom);
    max-height: min(85%, calc(100% - var(--safe-top) - var(--safe-bottom)));
    border-radius: 12px 12px 0 0;
    flex-direction: column-reverse;
  }
  .ui-root[data-compact="true"] .thumb-rail {
    width: 100%;
    flex-direction: row;
    align-items: center;
    padding: 0 2px;
    gap: 2px;
    border: 0;
    background: #201911;
  }
  .ui-root[data-compact="true"] .tab-strip {
    display: flex;
    flex-direction: row;
    min-width: 0;
    width: auto;
    gap: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .ui-root[data-compact="true"] .tab-btn {
    width: auto;
    min-width: 44px;
    min-height: 44px;
    flex: 1 0 0;
    border-radius: 6px;
  }
  .ui-root[data-compact="true"] .tab-btn-text { font-size: 11px; }
  .ui-root[data-compact="true"] .close-btn {
    width: 44px;
    height: 44px;
    border: 0;
    border-radius: 6px;
    background: transparent;
  }
  .ui-root[data-compact="true"] .portrait-handle { display: none; }
  .ui-root[data-compact="true"] .card-body { padding: 8px 10px; gap: 8px; }
  .ui-root[data-compact="true"] .drawer-header { padding: 0; }
  .ui-root[data-compact="true"] .section-block,
  .ui-root[data-compact="true"] .tile-grid { gap: 4px; }
  .ui-root[data-compact="true"] .card-body :is(button:not(.appearance-tile), input, summary) {
    min-height: 44px;
    min-width: 44px;
  }
  .ui-root[data-compact="true"] .tile-switch { padding: 5px 8px; }
  .ui-root[data-compact="true"] .native-reminder .tile-title { white-space: normal; }

  @media (prefers-reduced-motion: reduce) {
    .backdrop,
    .orb-rig,
    .orb,
    .orb-icon,
    .orb-preview,
    .petal-halo,
    .petal,
    .petal::before,
    .drawer,
    .track,
    .track::after {
      transition: none !important;
    }
  }
`;
