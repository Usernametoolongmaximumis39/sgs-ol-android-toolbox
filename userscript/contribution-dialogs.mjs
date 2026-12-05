const title = '战绩贡献';
const rosterInfo = '阵容完整时会上传各座位的出战武将、位置或身份和胜负。<br/>阵容不全时只报本人。候选武将、同桌昵称和游戏 ID 均不上传。';

export function createContributionDialogs(runtime, readAccount, contribution, inLobby, beforeDialog) {
  let current;
  const notify = text => runtime.dispatcher?.ShowTextPrompt?.(text);
  const ready = () => inLobby() && typeof runtime.dispatcher?.ShowConfirmBtnLabel === 'function';

  function open(invitation = false) {
    if (runtime.scope.signal.aborted) return;
    const { id } = readAccount();
    if (!id) { notify('请登录游戏后设置战绩贡献'); return; }
    if (!ready()) { notify('请回到游戏大厅设置战绩贡献'); return; }
    if (invitation && current?.id === id) return;

    current?.unlisten?.();
    const restorePanel = beforeDialog?.(invitation);
    const session = current = { id };
    const valid = () => current === session && !runtime.scope.signal.aborted && ready() && readAccount().id === id;
    function finish(restore = false) {
      current = undefined;
      if (restore) restorePanel?.();
    }
    const cancel = () => finish(true);

    function dialog(message, [acceptLabel, accept], [cancelLabel, decline] = ['取消', cancel], other) {
      if (!valid()) return;
      let handled = false;
      const run = action => () => {
        if (handled || !valid()) return;
        handled = true;
        session.unlisten?.();
        // Wait for the native window to close before opening another window or restoring the panel.
        runtime.scope.timeout(() => {
          if (valid()) action();
          else if (current === session) finish();
        }, 0);
      };
      const dispatcher = runtime.dispatcher;
      if (other && typeof dispatcher.CreateConfirmData === 'function') {
        dispatcher.CreateConfirmData().SetTitle(title).SetContent(message, 'left').SetWindowSizeStyle(2)
          .SetCloseWhitoutCancel(false).SetCancelBtnToHead()
          .AddButton(button => button.SetLabel(cancelLabel).SetStyle(6).SetAsCancel(session, run(decline)))
          .AddButton(button => button.SetLabel(other[0]).SetStyle(6).SetAsConfirm(session, run(other[1])))
          .AddButton(button => button.SetLabel(acceptLabel).SetAsConfirm(session, run(accept)))
          .ShowConfirmWindow();
      } else {
        // Older clients can show two action buttons and a native close button.
        const [negativeLabel, negativeAction] = other ?? [cancelLabel, decline];
        dispatcher.ShowConfirmBtnLabel(acceptLabel, message, session, run(accept), negativeLabel, '', run(negativeAction),
          'left', false, Boolean(other), title, 0, true, null, null, 0, false, false, true, false, Boolean(other));
      }
      session.unlisten = runtime.on(dispatcher, 'CONFIRMWINDOW_CLOSE', () => {
        session.unlisten();
        if (valid()) run(cancel)();
        else if (current === session) finish();
      });
    }

    const status = contribution.settings();
    const choose = (choice, message) => () => {
      const saved = contribution.choose(choice);
      finish();
      notify(saved ? message : '战绩贡献设置未能保存，请重试');
    };
    const stats = choose('stats', '已开启匿名战绩统计');
    const skip = () => { contribution.dismissInvite(); finish(); };
    const neverInvite = () => {
      const saved = contribution.dismissInvite(true);
      finish();
      notify(saved ? '以后仍可在「账本与战绩」中开启' : '提示设置未能保存，请重试');
    };
    const stop = () => dialog(status.choice === 'public'
      ? '停止后将暂停上传对局，并在联网时撤回当前设备的公开授权。' : '停止后将暂停上传对局。',
    ['确认停止参与', choose('off', '已保存停止参与设置')]);
    const publish = () => dialog('授权后，知道你游戏 ID 的人可查询个人战绩汇总。你可随时关闭，已被他人保存的结果仍可能流传。',
      [status.renewal ? '确认续期' : '确认授权', choose('public', '已保存个人战绩公开授权')]);
    const unpublish = () => dialog('联网后撤回个人战绩公开授权。对局仍会用于匿名统计。',
      ['确认停止公开', choose('stats', '已保存停止公开设置，继续参与匿名统计')]);

    const join = `近 30 天及今后经官服核实的本人战绩用于统计武将胜率。匿名参与时，你的游戏 ID 留在本机。<br/>${rosterInfo}`;
    const later = ['暂不加入', skip];
    const publicOption = ['公开个人战绩', publish];
    const never = ['不再提示', neverInvite];
    if (status.choice === 'off') {
      let options = status.canPublish ? publicOption : undefined;
      if (invitation) options = status.canPublish
        ? ['更多选项', () => dialog('你可授权个人战绩公开，或关闭赛后加入提示。', publicOption, later, never)] : never;
      dialog(join, ['仅参与匿名统计', stats], invitation ? later : undefined, options);
    } else if (status.choice === 'stats') {
      const description = `当前仅参与匿名统计。<br/>${rosterInfo}`;
      const stopOption = ['停止参与', stop];
      if (status.canPublish) dialog(description, publicOption, undefined, stopOption);
      else dialog(description, stopOption);
    } else {
      const description = status.renewal ? '公开授权已到期。当前继续参与匿名统计。' : '当前已授权公开个人战绩，可随时撤回。';
      const manage = () => dialog(`${description}<br/>${rosterInfo}`, ['停止公开', unpublish], undefined, ['停止参与', stop]);
      if (status.renewal) dialog('个人战绩公开授权已到期。续期前仍参与匿名统计。',
        ['继续授权', publish], undefined, ['更改设置', manage]);
      else manage();
    }
  }
  return { ready, open };
}
