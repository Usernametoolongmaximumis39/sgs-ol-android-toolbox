import { createCloudLink } from './cloud-link.mjs';
import { winSummary } from '../../shared/plugins/appearances/battle.js';

const appearances = new Set(['background', 'bubble', 'cards', 'primary', 'secondary']);
const cardTypes = new Set([2, 3]);
const NOTICE_MS = 8000;

export function mountOverlayHost(window, settings, services, ball, updater, call) {
  let connected = false;
  let recordsVisible = false, compactReady = false, collapsed = true;
  let stopLedger, details, walletKey, summaryRows, summary;
  function resetDetails() {
    stopLedger?.();
    stopLedger = details = walletKey = undefined;
  }
  let openPending = Boolean(window.__sgsol4399OpenRequested);
  let previous;
  // A failed action is reported briefly. A module that failed to start stays reported.
  let notice = '', fault = '', noticeTimer;
  let updateStatus = '';
  let timer;
  const send = message => call('deliverToolboxUi', JSON.stringify(message));
  function clearNotice() {
    if (noticeTimer !== undefined) window.clearTimeout(noticeTimer);
    noticeTimer = undefined;
    notice = '';
  }
  function showNotice(message) {
    clearNotice();
    notice = message;
    noticeTimer = window.setTimeout(() => { clearNotice(); publish(); }, NOTICE_MS);
  }
  function recording(service, method, account) {
    if (!account || account !== services.cloud?.account().id || !services[service])
      throw new Error('当前账号已变更或记录模块尚未就绪');
    return services[service][method](account);
  }
  const link = createCloudLink(window, send, {
    uploadLedger: ([account]) => recording('ledger', 'uploadLedger', account),
    uploadMatches: ([account]) => recording('matches', 'uploadVerifiedMatches', account),
  });

  function publish() {
    if (!connected) return;
    try {
      const { rewards, legacyCards, appearance, ledger, matches, cloud } = services;
      const compact = compactReady && collapsed;
      const options = settings.snapshot();
      const preview = compact && options.orbPreview;
      const wallet = compact ? preview && ledger?.preview() : ledger?.summary({ compact: true });
      const history = !compact || preview ? matches?.view() : undefined;
      const reward = !compact && rewards?.snapshot();
      const state = {
        type: 'state', notice: notice || fault, compact, updateStatus: compact ? undefined : updateStatus || updater.source(),
        cloudAccount: cloud?.account(), cloudLedger: Boolean(ledger), cloudMatches: Boolean(matches),
        pokerCloud: compact ? undefined : services.pokerCloud?.snapshot(),
        pokerLive: compact ? services.pokerCloud?.snapshot()?.automatic === true : undefined,
        settings: { ...options, hide4399Orb: compact && previous ? previous.hidden : ball.enabled() },
        ballStatus: compact ? undefined : ball.status(),
        rewards: reward ? { accountReady: reward.accountReady, config: reward.config, status: reward.status, sourceError: reward.sourceError } : undefined,
        legacyCards: compact ? undefined : legacyCards?.snapshot(), appearance: compact ? undefined : appearance?.snapshot(),
        ledger: wallet || undefined,
        matches: history && { who: history.who, error: history.error, loading: history.loading,
          contributionAvailable: matches.contributionAvailable?.() },
      };
      // Hydration walks every ledger record. Invalidate on data notifications or a wallet change.
      if (recordsVisible && ledger) {
        stopLedger ??= ledger.subscribe(() => { details = undefined; });
        const next = JSON.stringify(wallet);
        if (!details || walletKey !== next || ledger.detailsChanged?.()) { details = ledger.view(); walletKey = next; }
      }
      const key = JSON.stringify(state);
      // The match controller replaces its lists and name index when they change.
      const rows = history?.matches;
      const records = recordsVisible ? history?.records : undefined;
      const names = recordsVisible ? history?.names : undefined;
      if (previous?.key === key && previous.rows === rows && previous.records === records
          && previous.names === names && previous.details === details && previous.recordsVisible === recordsVisible) return;
      state.ledgerDetails = details;
      if (state.matches && compactReady && !recordsVisible) {
        if (summaryRows !== rows) { summaryRows = rows; summary = winSummary(rows); }
        state.matches.summary = summary;
        state.matches.matches = [];
        state.matches.records = [];
        state.matches.names = {};
      } else if (state.matches) {
        state.matches.records = records ?? [];
        state.matches.names = names ?? {};
        state.matches.matches = recordsVisible ? rows : rows.map(({ result }) => ({ result }));
      }
      const snapshot = JSON.stringify(state);
      if (snapshot !== previous?.snapshot) call('deliverToolboxUi', snapshot);
      previous = { key, rows, records, names, details, recordsVisible, snapshot, hidden: state.settings.hide4399Orb };
    } catch (error) {
      window.console.warn('[4399 Toolbox] Cannot refresh interface', String(error));
    }
  }

  function open() {
    window.__sgsol4399OpenRequested = false;
    if (connected) send({ type: 'open' });
    else { openPending = true; call('showToolboxUi'); }
  }

  function receive(raw) {
    try {
      const packet = JSON.parse(raw);
      const { type, key, value, mode, category } = packet;
      const { rewards, legacyCards, appearance } = services;
      switch (type) {
        case 'disconnected':
          connected = recordsVisible = compactReady = false;
          previous = undefined;
          window.clearInterval(timer);
          timer = undefined;
          resetDetails();
          link.reset();
          services.cloud?.update();
          return;
        case 'ready':
          link.reset();
          services.cloud?.update();
          connected = true;
          previous = undefined;
          resetDetails();
          compactReady = key === 'preview-v1';
          collapsed = true;
          recordsVisible = false;
          if (!timer) timer = window.setInterval(publish, 800);
          if (openPending) { openPending = false; open(); }
          break;
        case 'view':
          collapsed = mode === 'collapsed';
          recordsVisible = mode === 'panel' && category === 'records';
          if (!recordsVisible) resetDetails();
          break;
        case 'setting':
          if (key !== 'hide4399Orb') settings.set(key, value);
          else if (typeof value === 'boolean') ball.set(value);
          break;
        case 'reward': if (typeof key === 'string' && typeof value === 'boolean') rewards?.setOption(key, value); break;
        case 'pokerCloud': services.pokerCloud?.action(key, value); break;
        case 'card': if (cardTypes.has(key)) legacyCards?.select(key); break;
        case 'reminder': if (cardTypes.has(key)) legacyCards?.setReminder(key); break;
        case 'appearance': if (appearances.has(key) && appearance?.open(key)) send({ type: 'close' }); break;
        case 'restoreAppearance': appearance?.restore(); break;
        case 'dynamic': appearance?.toggleDynamic(); break;
        case 'crossOpen': void appearance?.cross?.open(key, value).then(publish); break;
        case 'crossSearch': void appearance?.cross?.search(key).then(publish); break;
        case 'crossChoose': void appearance?.cross?.choose(key).then(publish); break;
        case 'crossClose': appearance?.cross?.close(); break;
        case 'battleContribution': services.matches?.openContribution?.(); break;
        case 'battleLookup': services.matches?.openContributionLookup?.(); break;
        case 'chooseUpdate': updater.choose(message => { updateStatus = message; publish(); }); break;
        case 'resetUpdate': updater.reset(message => { updateStatus = message; publish(); }); break;
        case 'cloud': case 'cloudChunk': link.receive(packet); return;
        case 'cloudState': services.cloud?.update(packet.state, packet.detail); return;
        default: return;
      }
      if (type !== 'view') clearNotice();
      publish();
    } catch (error) {
      showNotice(error?.message || '操作失败');
      publish();
    }
  }

  const stopSettings = settings.listen(publish);
  services.cloud?.connect(link);
  window.__sgsol4399UiRequest = receive;
  window.__sgsol4399OpenPanel = open;
  call('showToolboxUi');
  return {
    open,
    close() { if (connected) send({ type: 'close' }); },
    status(message) { fault = message; publish(); },
    updateServices(next) { resetDetails(); services = next; services.cloud?.connect(link); publish(); },
    dispose() {
      connected = false;
      clearNotice();
      resetDetails();
      stopSettings();
      link.reset();
      updater.dispose();
      window.clearInterval(timer);
      if (window.__sgsol4399UiRequest === receive) delete window.__sgsol4399UiRequest;
      if (window.__sgsol4399OpenPanel === open) delete window.__sgsol4399OpenPanel;
      call('closeToolboxUi');
    },
  };
}
