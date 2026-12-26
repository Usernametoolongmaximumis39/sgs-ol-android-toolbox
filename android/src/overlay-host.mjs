import { createCloudLink } from './cloud-link.mjs';

const appearances = new Set(['background', 'bubble', 'cards', 'primary', 'secondary']);
const cardTypes = new Set([2, 3]);

export function mountOverlayHost(window, settings, services, ball, updater, call) {
  let connected = false;
  let recordsVisible = false;
  let openPending = Boolean(window.__sgsol4399OpenRequested);
  let previous;
  let notice = '';
  let updateStatus = '';
  let timer;
  const send = message => call('deliverToolboxUi', JSON.stringify(message));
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
      const wallet = ledger?.summary();
      const history = matches?.view();
      const reward = rewards?.snapshot();
      const state = {
        type: 'state', notice, updateStatus: updateStatus || updater.source(),
        cloudAccount: cloud?.account(), cloudLedger: Boolean(ledger), cloudMatches: Boolean(matches),
        pokerCloud: services.pokerCloud?.snapshot(),
        settings: { ...settings.snapshot(), hide4399Orb: ball.enabled() }, ballStatus: ball.status(),
        rewards: reward && { accountReady: reward.accountReady, config: reward.config, status: reward.status, sourceError: reward.sourceError },
        legacyCards: legacyCards?.snapshot(), appearance: appearance?.snapshot(),
        ledger: wallet && { ...wallet, items: wallet.items.map(({ ID, name, count }) => ({ ID, name, count })) },
        ledgerDetails: recordsVisible ? ledger?.view() : undefined,
        matches: history && { who: history.who, error: history.error, loading: history.loading,
          contributionAvailable: matches.contributionAvailable?.() },
      };
      const key = JSON.stringify(state);
      // The match controller replaces its lists and name index when they change.
      const rows = history?.matches;
      const records = recordsVisible ? history?.records : undefined;
      const names = recordsVisible ? history?.names : undefined;
      if (previous?.key === key && previous.rows === rows && previous.records === records
          && previous.names === names && previous.recordsVisible === recordsVisible) return;
      if (state.matches) {
        state.matches.records = records ?? [];
        state.matches.names = names ?? {};
        state.matches.matches = recordsVisible ? rows : rows.map(({ result }) => ({ result }));
      }
      const snapshot = JSON.stringify(state);
      if (snapshot !== previous?.snapshot) call('deliverToolboxUi', snapshot);
      previous = { key, rows, records, names, recordsVisible, snapshot };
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
        case 'ready':
          link.reset();
          services.cloud?.update();
          connected = true;
          previous = undefined;
          recordsVisible = false;
          if (!timer) timer = window.setInterval(publish, 800);
          if (openPending) { openPending = false; open(); }
          break;
        case 'view': recordsVisible = mode === 'panel' && category === 'records'; break;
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
        case 'battleContribution': services.matches?.openContribution?.(); break;
        case 'battleLookup': services.matches?.openContributionLookup?.(); break;
        case 'chooseUpdate': updater.choose(message => { updateStatus = message; publish(); }); break;
        case 'resetUpdate': updater.reset(message => { updateStatus = message; publish(); }); break;
        case 'cloud': case 'cloudChunk': link.receive(packet); return;
        case 'cloudState': services.cloud?.update(packet.state, packet.detail); return;
        default: return;
      }
      publish();
    } catch (error) {
      notice = error?.message || '操作失败';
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
    status(message) { notice = message; publish(); },
    updateServices(next) { services = next; services.cloud?.connect(link); publish(); },
    dispose() {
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
