// Black lacquer and gold. The overlay runs over a live game, so surfaces are flat:
// no blur, no stacked shadows. Must stay valid in Chrome 90 (no :has, @container or dvh).
export const panelCss = `
  :host {
    --surface: #17120E;
    --raised: #2A2018;
    --text: #F3E6C8;
    --muted: #B9A88A;
    --gold: #E2B45C;
    --danger: #E2725B;
    --live: #7FC8A0;
    --line: rgba(226, 180, 92, .22);
    --line-strong: rgba(226, 180, 92, .6);
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    pointer-events: none;
    font: 14px/1.35 system-ui, -apple-system, "PingFang SC", "Roboto", "Microsoft YaHei", sans-serif;
    color: var(--text);
    -webkit-text-size-adjust: none;
    text-size-adjust: none;
  }

  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  h2, p { margin: 0; }

  button {
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }
  button:disabled { cursor: default; }
  button:focus-visible, summary:focus-visible, input:focus-visible, textarea:focus-visible, a:focus-visible {
    outline: 2px solid var(--gold);
    outline-offset: -2px;
  }
  svg { width: 20px; height: 20px; flex: none; }

  .ui-root {
    position: absolute;
    left: 0;
    top: 0;
    height: var(--visible-h);
    overflow: hidden;
    transform-origin: top left;
    pointer-events: none;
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

  .backdrop {
    position: absolute;
    inset: 0;
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
    background: rgba(8, 6, 4, .4);
    transition: opacity 180ms ease, visibility 180ms;
  }
  .ui-root[data-mode="panel"] .backdrop { visibility: visible; opacity: 1; pointer-events: auto; }

  /* Edge handle: .orb is the touch target, .orb-face is what the player sees. */
  .orb-rig {
    position: absolute;
    left: 0;
    top: 0;
    width: 52px;
    height: 52px;
    z-index: 2;
    pointer-events: none;
    transform: translate3d(var(--x, 0px), var(--y, 0px), 0);
    transition: transform 240ms cubic-bezier(.22, 1, .36, 1);
  }
  .orb-rig.dragging { transition: none; }
  .ui-root:not([data-mode="collapsed"]) .orb-rig { visibility: hidden; }

  .orb {
    position: absolute;
    top: 0;
    width: 52px;
    height: 52px;
    display: flex;
    align-items: center;
    pointer-events: auto;
    touch-action: none;
  }
  .ui-root:not([data-mode="collapsed"]) .orb { pointer-events: none; }
  .ui-root[data-side="left"] .orb { left: 0; justify-content: flex-start; }
  .ui-root[data-side="right"] .orb { right: 0; justify-content: flex-end; }
  .orb.is-idle { width: 28px; }

  .orb-face {
    position: relative;
    width: 48px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border: 1px solid var(--line-strong);
    border-radius: 14px;
    background: var(--surface);
    color: var(--gold);
  }
  .orb:active .orb-face, .dragging .orb-face { border-color: var(--gold); background: var(--raised); }
  .orb.is-idle .orb-face { width: 14px; height: 44px; opacity: .82; }
  .ui-root[data-side="left"] .orb.is-idle .orb-face { border-left: 0; border-radius: 0 8px 8px 0; }
  .ui-root[data-side="right"] .orb.is-idle .orb-face { border-right: 0; border-radius: 8px 0 0 8px; }
  .orb-icon { width: 24px; height: 24px; }
  .orb.has-preview .orb-icon, .orb.is-idle .orb-icon, .orb.is-idle .orb-preview { display: none; }

  .orb-dot {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--muted);
    visibility: hidden;
  }
  .orb.is-idle .orb-dot { position: static; visibility: visible; }
  .orb.is-live .orb-dot { visibility: visible; background: var(--live); }
  .orb.has-status .orb-dot { visibility: visible; background: var(--danger); }

  .orb-preview { display: grid; justify-items: center; gap: 2px; line-height: 1; white-space: nowrap; }
  .orb-preview-label { color: var(--muted); font-size: 12px; }
  .orb-preview-value { max-width: 46px; overflow: hidden; text-overflow: ellipsis; color: var(--text); font-size: 12px; font-variant-numeric: tabular-nums; }

  /* Quick dock: the game stays playable around it. Size and position must not animate,
     because the native touch filter uses this rectangle. */
  .dock {
    position: absolute;
    top: var(--dock-y, 0px);
    z-index: 3;
    width: 146px;
    max-height: calc(100% - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 8px);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
    display: grid;
    gap: 4px;
    padding: 5px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    pointer-events: auto;
  }
  .dock::-webkit-scrollbar { display: none; }
  .ui-root[data-side="left"] .dock { left: var(--safe-left, 0px); border-left: 0; border-radius: 0 12px 12px 0; }
  .ui-root[data-side="right"] .dock { right: var(--safe-right, 0px); border-right: 0; border-radius: 12px 0 0 12px; }
  .dock-grid, .dock-live { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
  .dock-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 52px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--raised);
    color: var(--muted);
    line-height: 1.1;
  }
  .dock-cell[aria-checked="true"] { border-color: var(--line-strong); color: var(--text); }
  .dock-live { padding-top: 4px; border-top: 1px solid var(--line); }
  .dock-summary { grid-column: 1 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; color: var(--live); font-size: 12px; }
  .dock-action, .dock-all { min-height: 44px; border: 1px solid var(--line); border-radius: 8px; background: var(--raised); white-space: nowrap; }
  .dock-action.dock-stop { border-color: var(--danger); color: var(--danger); }
  .dock-action.is-wide { grid-column: 1 / -1; }
  .dock-action:disabled { opacity: .5; }
  .dock-all { min-height: 48px; color: var(--gold); font-weight: 600; }

  /* Filled with a tick when on, hollow when off. */
  .state-mark {
    position: relative;
    flex: none;
    width: 16px;
    height: 16px;
    border: 1.5px solid var(--muted);
    border-radius: 50%;
  }
  [aria-checked="true"] > .state-mark, [aria-pressed="true"] > .state-mark { border-color: var(--gold); background: var(--gold); }
  [aria-checked="true"] > .state-mark::after, [aria-pressed="true"] > .state-mark::after {
    content: "";
    position: absolute;
    left: 4px;
    top: 1px;
    width: 5px;
    height: 8px;
    border: solid var(--surface);
    border-width: 0 2px 2px 0;
    transform: rotate(45deg);
  }

  /* Side sheet */
  .drawer {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 4;
    width: var(--sheet-w, 340px);
    display: flex;
    overflow: hidden;
    visibility: hidden;
    pointer-events: none;
    background: var(--surface);
    touch-action: pan-y;
    transition: transform 220ms cubic-bezier(.22, 1, .36, 1), visibility 220ms;
  }
  .drawer.swiping { transition: none; }
  .ui-root[data-side="left"] .drawer { left: 0; flex-direction: row; border-right: 1px solid var(--line-strong); transform: translate3d(-102%, 0, 0); }
  .ui-root[data-side="right"] .drawer { right: 0; flex-direction: row-reverse; border-left: 1px solid var(--line-strong); transform: translate3d(102%, 0, 0); }
  .ui-root[data-mode="panel"][data-side] .drawer { visibility: visible; pointer-events: auto; transform: translate3d(var(--swipe-x, 0px), 0, 0); }

  /* 5 x 52 + 48 = 308px, so the rail fits a 320px-high screen without scrolling. */
  .thumb-rail {
    flex: none;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding-top: var(--safe-top, 0px);
    padding-bottom: var(--safe-bottom, 0px);
    overflow-y: auto;
    scrollbar-width: none;
    background: #0F0B08;
  }
  .thumb-rail::-webkit-scrollbar { display: none; }
  .ui-root[data-side="left"] .thumb-rail { width: calc(56px + var(--safe-left, 0px)); padding-left: var(--safe-left, 0px); }
  .ui-root[data-side="right"] .thumb-rail { width: calc(56px + var(--safe-right, 0px)); padding-right: var(--safe-right, 0px); }
  .tab-strip { display: flex; flex-direction: column; }
  .tab-btn {
    position: relative;
    flex: none;
    width: 56px;
    height: 52px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    color: var(--muted);
    font-size: 14px;
    line-height: 1.1;
  }
  .tab-btn[aria-selected="true"] { background: var(--raised); color: var(--gold); font-weight: 600; }
  .tab-btn[aria-selected="true"]::before { content: ""; position: absolute; top: 12px; bottom: 12px; width: 3px; border-radius: 2px; background: var(--gold); }
  .ui-root[data-side="left"] .tab-btn::before { left: 0; }
  .ui-root[data-side="right"] .tab-btn::before { right: 0; }
  .close-btn { flex: none; width: 56px; height: 48px; display: flex; align-items: center; justify-content: center; color: var(--muted); }
  .tab-btn:active, .close-btn:active { background: var(--raised); }

  .drawer-main {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding-top: var(--safe-top, 0px);
    padding-bottom: max(var(--safe-bottom, 0px), var(--keyboard, 0px));
  }
  .card-body {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 0 12px;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
  }
  .card-body::-webkit-scrollbar { width: 3px; }
  .card-body::-webkit-scrollbar-thumb { background: var(--line-strong); }
  .card-body button, .card-body input, .card-body summary { min-height: 44px; }

  .status {
    flex: none;
    margin-top: 8px;
    padding: 8px 10px;
    border: 1px solid var(--danger);
    border-radius: 8px;
    color: var(--danger);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  /* Panes grow to fill the sheet so a pinned action bar always reaches the bottom. */
  .pane { flex: 1 0 auto; display: flex; flex-direction: column; gap: 12px; padding: 10px 0; min-width: 0; }
  .sub-pane { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  .sub-pane:empty { display: none; }
  .section-block { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .section-heading { display: flex; align-items: center; gap: 8px; color: var(--gold); font-size: 14px; font-weight: 600; }

  .segments { display: flex; gap: 2px; min-width: 0; padding: 2px; border: 1px solid var(--line); border-radius: 10px; background: #0F0B08; }
  .segments button { flex: 1 1 0; min-width: 0; padding: 0 2px; border-radius: 8px; color: var(--muted); white-space: nowrap; }
  .segments button[aria-pressed="true"] { background: var(--gold); color: var(--surface); font-weight: 600; }
  .page-tabs { position: sticky; top: 0; z-index: 2; flex: none; }
  .ui-root[data-keyboard="true"] .page-tabs, .ui-root[data-camera="true"] .page-tabs { display: none; }

  /* Tiles */
  .tile-grid, .legacy-actions, .appearance-grid, .pin-grid, .reward-grid { display: grid; gap: 6px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .appearance-grid { grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); }
  .tile-switch, .action-tile, .appearance-tile, .reward-card, .record-filter {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 4px 10px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--raised);
    text-align: left;
    line-height: 1.25;
  }
  .tile-switch { color: var(--muted); }
  .tile-switch[aria-checked="true"] { border-color: var(--line-strong); color: var(--text); }
  .tile-text { display: grid; min-width: 0; gap: 2px; }
  .tile-detail { color: var(--muted); font-size: 12px; font-weight: 400; }
  .tile-switch:active:not(:disabled), .action-tile:active:not(:disabled), .appearance-tile:active:not(:disabled),
  .reward-card:active:not(:disabled), .record-filter:active:not(:disabled), .dock button:active:not(:disabled) { border-color: var(--gold); }
  .action-tile { justify-content: center; text-align: center; font-weight: 600; }
  .action-tile svg, .appearance-tile svg { color: var(--gold); }
  .action-tile.is-primary { border-color: var(--gold); background: var(--gold); color: var(--surface); }
  .action-tile.is-danger, .is-danger { border-color: var(--danger); color: var(--danger); }
  .tile-switch:disabled, .action-tile:disabled, .reward-card:disabled, .record-filter:disabled,
  .record-link:disabled, .reward-code-actions button:disabled { opacity: .5; }
  /* Keep the reason readable: fade the picture and name, not the note. */
  .appearance-tile { min-height: 52px; }
  .appearance-tile:disabled { border-style: dashed; background: none; color: var(--muted); }
  .appearance-tile:disabled svg { opacity: .5; }
  .appearance-restore { width: 100%; border-color: var(--danger); color: var(--danger); }
  .appearance-restore svg { color: currentColor; }
  .native-status { color: var(--muted); font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
  .cross-picker { display: grid; gap: 8px; min-width: 0; }
  .cross-search { width: 100%; min-height: 36px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--raised); color: var(--text); }
  .cross-list { display: grid; gap: 6px; max-height: 240px; overflow: auto; }
  .cross-row { display: grid; gap: 2px; width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--raised); text-align: left; }
  .cross-name { font-weight: 600; }
  .cross-actions { display: flex; justify-content: flex-end; }

  .reveal-options { display: grid; gap: 6px; }
  .reveal-option { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: center; gap: 10px; }

  .reward-card { justify-content: space-between; }
  .reward-mark { flex: none; color: var(--gold); font-size: 12px; }
  .reward-card[aria-pressed="true"] { border-style: dashed; background: none; color: var(--muted); }
  .reward-card[aria-pressed="true"] .reward-name { text-decoration: line-through; }
  .reward-card[aria-pressed="true"] .reward-mark { color: var(--muted); }
  .reward-codes { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .reward-code-actions { display: flex; gap: 6px; }
  .reward-code-actions button { display: flex; align-items: center; gap: 6px; padding: 0 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--raised); white-space: nowrap; }

  /* Poker cloud. The action bar is sticky; consent text always sits above it. */
  .advisor-badge { margin-left: auto; padding: 2px 8px; border: 1px solid var(--line); border-radius: 10px; color: var(--muted); font-size: 12px; font-weight: 400; white-space: nowrap; }
  .advisor-badge[data-live="true"] { border-color: var(--live); color: var(--live); }
  .advisor-card { display: grid; gap: 4px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--raised); }
  .advisor-quota { color: var(--gold); font-size: 16px; font-variant-numeric: tabular-nums; }
  .advisor-detail { overflow-wrap: anywhere; }
  .advisor-note { color: var(--muted); font-size: 13px; line-height: 1.5; }
  .advisor-record { color: var(--live); font-size: 13px; }
  .advisor-options { display: grid; gap: 8px; }
  .action-bar {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: auto;
    margin-bottom: -10px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }
  .action-bar .action-tile { flex: 1 1 calc(50% - 3px); }

  /* Records */
  .records-overview, .record-section { display: grid; gap: 10px; min-width: 0; }
  .record-heading, .record-pagination, .sync-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
  .record-heading, .record-pagination { justify-content: space-between; }
  .record-note { color: var(--muted); font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
  .record-link { display: inline-flex; align-items: center; min-height: 44px; padding: 0 4px; color: var(--gold); text-decoration: none; white-space: nowrap; }
  .record-toolbar { display: flex; align-items: center; gap: 6px; }
  .record-toolbar > .segments, .record-toolbar > .section-heading, .record-toolbar > .record-input { flex: 1 1 0; }
  .icon-button { flex: none; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; border-radius: 10px; color: var(--gold); }
  .icon-button:active { background: var(--raised); }
  .record-filters { display: flex; flex-wrap: wrap; gap: 6px; }
  .record-chips { display: flex; gap: 6px; overflow-x: auto; overscroll-behavior: contain; touch-action: pan-x; scrollbar-width: none; }
  .record-chips::-webkit-scrollbar { display: none; }
  .record-chips .record-filter { flex: none; }
  .record-filter { justify-content: center; color: var(--muted); }
  .record-filter[aria-pressed="true"] { border-color: var(--gold); color: var(--gold); font-weight: 600; }
  .record-assets { display: grid; gap: 6px; grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); }
  .record-metrics { display: grid; gap: 6px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .record-asset, .record-metric { min-width: 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--raised); }
  .record-asset { display: flex; align-items: center; gap: 8px; }
  .record-asset > div, .record-metric { display: grid; gap: 2px; min-width: 0; }
  .record-picture { position: relative; flex: none; display: grid; place-items: center; width: 24px; height: 24px; color: var(--gold); }
  .record-picture img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: var(--raised); }
  .record-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 13px; }
  .record-value { color: var(--text); font-size: 16px; line-height: 1.2; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .record-metric .record-value { font-size: 20px; }
  .record-alerts { display: grid; gap: 4px; }
  .record-alerts:empty { display: none; }
  .record-warning { padding: 6px 10px; border-left: 2px solid var(--danger); color: var(--danger); font-size: 13px; }
  .record-list { display: grid; min-width: 0; }
  .record-entry { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 10px; padding: 8px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
  .record-entry p { width: 100%; }

  /* 16px inputs stop WebView from zooming on focus. */
  .record-input { width: 100%; min-width: 0; padding: 8px 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: #0F0B08; color: var(--text); font: inherit; font-size: 16px; }
  .card-body input, .card-body textarea, .card-body form { scroll-margin: 8px; }

  /* Cloud sync */
  .sync-state { color: var(--gold); }
  .sync-state.is-connected { color: var(--live); }
  .sync-identity { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 10px; font-variant-numeric: tabular-nums; }
  .sync-pass { color: var(--text); font-size: 16px; letter-spacing: .14em; font-variant-numeric: tabular-nums; }
  .sync-primary, .sync-secondary { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0 14px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--raised); white-space: nowrap; }
  .sync-primary { border-color: var(--gold); background: var(--gold); color: var(--surface); font-weight: 600; }
  .sync-secondary.is-danger { border-color: var(--danger); }
  .sync-primary:disabled, .sync-secondary:disabled, .manual-binding:disabled button { opacity: .5; }
  .sync-message { color: var(--text); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
  .sync-message.is-error { color: var(--danger); }
  .sync-confirm { display: grid; gap: 8px; padding: 10px; border: 1px solid var(--danger); border-radius: 10px; }
  .sync-join, .manual-binding, .manual-body, .manual-form { display: grid; gap: 8px; min-width: 0; margin: 0; }
  .sync-join label, .manual-field { display: grid; gap: 4px; min-width: 0; color: var(--muted); font-size: 13px; }
  .manual-binding { padding: 0; border: 0; }
  .manual-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .manual-form button { justify-self: start; }
  .manual-field textarea, .sync-recovery-output { resize: vertical; overflow-wrap: anywhere; }
  .manual-pin-row { display: flex; flex-wrap: wrap; align-items: end; gap: 6px 10px; }
  .manual-pin { width: 9ch; letter-spacing: .16em; font-variant-numeric: tabular-nums; }
  .manual-join { padding: 8px 10px; border-left: 2px solid var(--gold); background: var(--raised); }
  .manual-recovery summary { display: flex; align-items: center; color: var(--gold); cursor: pointer; }
  .sync-camera { position: relative; display: grid; place-items: center; overflow: hidden; border-radius: 10px; background: #090705; height: max(150px, calc(var(--visible-h) - 116px)); }
  .sync-camera video { position: absolute; width: 100%; height: 100%; object-fit: contain; }
  .sync-finder { position: relative; height: 82%; max-width: 88%; aspect-ratio: 1; border: 1px solid var(--gold); border-radius: 6px; pointer-events: none; }
  /* While scanning, the camera comes first and its buttons follow. */
  .sync-section[data-stage="camera"] .sync-camera { order: -1; }

  @media (prefers-reduced-motion: reduce) {
    .backdrop, .orb-rig, .drawer { transition: none !important; }
  }
`;
