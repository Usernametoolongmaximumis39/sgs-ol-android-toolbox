const labels = {
  loading: '等待游戏', unsupported: '需要新版 APK', off: '未连接', pairing: '配对中',
  checking: '核对中', idle: '已连接', armed: '等待开局', playing: '本局已启用', settling: '结算中',
  reserving: '等待名额', matching: '匹配中', cancelling: '正在停止', returning: '返回大厅',
};

const signed = beans => (beans > 0 ? '+' : '') + beans;

// One line for the quick dock. It must never carry cards or advice.
export function seriesSummary({ series }) {
  if (!series) return '自动连打中';
  const { games = 0, limit, beans = 0 } = series;
  return '连打 ' + (limit ? Math.min(games + 1, limit) + '/' + limit : games + 1) + ' 局 · 豆 ' + signed(beans);
}

// extra sits between the scrolling details and the pinned action bar.
export function mountPokerCloud(element, pane, service, extra) {
  const section = element('section', 'section-block poker-advisor');
  const heading = element('h2', 'section-heading', '三国斗地主 · 云端玄算');
  const badge = element('span', 'advisor-badge');
  heading.append(badge);
  const card = element('div', 'advisor-card');
  const balance = element('strong', 'advisor-quota');
  const info = element('p', 'advisor-note', '连接会核对用户码、替换原会话并补交待核验录像。连接后可选择单局建议或自动连打。');
  const terms = element('p', 'advisor-note', '启用后会向玄算发送三席用户码、积分、本人手牌、公开操作、欢乐豆余额、结算及完整录像。推理消耗云端额度，实战有欢乐豆输赢。');
  const detail = element('p', 'advisor-detail');
  detail.setAttribute('role', 'status');
  const replay = element('p', 'advisor-note');
  const record = element('p', 'advisor-record');
  card.append(balance, detail, record, replay);
  const options = element('div', 'advisor-options');
  const selections = { limit:3, scheme:'B' };
  let editing = false;
  for (const [key, name, choices] of [['limit','局数',[1,3,5,10,0]],['scheme','方案',['A','B','C']]]) {
    const row = element('div', 'reveal-option');
    const group = element('div', 'segments');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','连打' + name);
    for (const value of choices) {
      const button = element('button','',value === 0 ? '持续' : String(value));
      button.type = 'button';
      button.setAttribute('aria-pressed', String(selections[key] === value));
      button.addEventListener('click', () => {
        selections[key] = value;
        for (const item of group.children) item.setAttribute('aria-pressed',String(button === item));
        render();
      });
      group.append(button);
    }
    row.append(element('span', '', name), group);
    options.append(row);
  }
  options.append(element('p','advisor-note','请先进入三国斗地主大厅。连打会自动匹配、选将、叫抢、处理技能和出牌，逐局消耗额度，可能损失欢乐豆。持续模式会打到手动停止或条件不满足。'));
  const actions = element('div', 'action-bar');
  function action(label, key, onClick) {
    const button = element('button', 'action-tile', label);
    button.type = 'button';
    button.addEventListener('click', onClick || (() => service.action(key)));
    actions.append(button);
    return button;
  }
  const connect = action('同意并连接', 'connect');
  const enable = action('启用下一局建议', 'arm');
  const setup = action('设置自动连打', null, () => { editing = true; render(); });
  const back = action('返回', null, () => { editing = false; render(); });
  const start = action('开始连打', null, () => {
    if (!editing) return;
    editing = false;
    render();
    service.action('series', { ...selections });
  });
  const after = action('本局后停', 'afterThis');
  const manual = action('立即接管', 'stopSeries');
  for (const button of [connect, start, setup]) button.classList.add('is-primary');
  manual.classList.add('is-danger');
  const cancel = action('取消下一局', 'cancel');
  const refresh = action('刷新额度与录像', 'refresh');
  const stop = action('断开连接', 'disconnect');
  section.append(heading, card, info, terms, options);
  pane.append(section);
  if (extra) pane.append(extra);
  pane.append(actions);

  function render() {
    const { phase = 'loading', status, film, quota, credit, supportsSeries, automatic, series, stopAfter } = service.snapshot();
    const idle = phase === 'idle';
    if (!idle || !supportsSeries) editing = false;
    badge.textContent = phase === 'playing' && automatic ? '自动连打中' : labels[phase] || '';
    badge.dataset.live = String(!!automatic || ['armed', 'playing'].includes(phase));
    balance.textContent = Number.isSafeInteger(quota) ? '剩余额度 ' + quota : '';
    balance.hidden = !balance.textContent;
    detail.textContent = editing ? '选择连打局数和模型方案。' : status || '请先登录游戏，在匹配前连接。';
    replay.textContent = film || '';
    replay.hidden = !film;
    info.hidden = phase !== 'off';
    terms.hidden = editing || !['off', 'idle', 'armed'].includes(phase);
    record.hidden = editing || !series || !automatic && !series.games;
    if (!record.hidden) {
      const { games, wins, beans, limit, scheme } = series;
      record.textContent = '方案 ' + scheme + '  ·  ' + games + (limit ? '/' + limit : '') + ' 局  ·  ' +
        wins + ' 胜 ' + (games - wins) + ' 负  ·  欢乐豆 ' + signed(beans);
    }
    options.hidden = !editing;
    setup.hidden = !idle || !supportsSeries || editing;
    start.hidden = back.hidden = !editing;
    start.textContent = selections.limit ? '开始连打 ' + selections.limit + ' 局' : '开始持续连打';
    after.hidden = !automatic || !['playing','settling'].includes(phase);
    after.disabled = !!stopAfter;
    after.textContent = stopAfter ? '本局后将停止' : '本局后停';
    manual.hidden = !automatic;
    manual.disabled = phase === 'cancelling';
    manual.textContent = phase === 'playing' ? '立即手动接管' : '停止连打';
    connect.hidden = phase !== 'off';
    enable.textContent = credit ? '先用后付并启用' : '启用下一局建议';
    enable.hidden = refresh.hidden = !idle || editing;
    cancel.hidden = phase !== 'armed';
    stop.hidden = editing || automatic || ['off', 'loading', 'unsupported'].includes(phase);
    stop.textContent = phase === 'pairing' ? '取消配对' : '断开连接';
    actions.hidden = [...actions.children].every(button => button.hidden);
  }
  render();
  return service.subscribe(render);
}
