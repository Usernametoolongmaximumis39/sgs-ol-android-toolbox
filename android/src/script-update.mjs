export function createScriptUpdate(window, call) {
  let cancel;
  return {
    choose(status) {
      if (cancel) { status('请先完成当前文件选择'); return; }
      const original = window.PluginCenterCallBack;
      if (typeof original !== 'function') { status('游戏文件选择器尚未就绪'); return; }
      const finish = () => {
        window.clearTimeout(timeout);
        if (window.PluginCenterCallBack === callback) window.PluginCenterCallBack = original;
        cancel = undefined;
      };
      function callback(message) {
        let response;
        try { response = typeof message === 'string' ? JSON.parse(message) : message; } catch { /* handled by the game */ }
        if (response?.module !== 'gametools' || response.func !== 'selectFiles') return original.apply(this, arguments);
        finish();
        try {
          const result = typeof response.result === 'string' ? JSON.parse(response.result) : response.result;
          const path = result?.data?.filePath;
          if (!path) { status(result?.msg || '未选中文件'); return; }
          status(call('importScriptUpdate', path) === true ? '已导入，重启游戏后生效' : '脚本包读取或签名校验失败');
        } catch (error) {
          status('无法导入工具箱脚本');
          window.console.warn('[4399 Toolbox] Script import failed', error);
        }
      }
      const timeout = window.setTimeout(finish, 180000);
      cancel = finish;
      window.PluginCenterCallBack = callback;
      if (call('selectScriptUpdate') !== true) { finish(); status('无法打开游戏文件选择器'); }
    },
    reset(status) {
      status(call('resetScriptUpdate') === true ? (window.__sgsol4399ScriptSource === 'github' ? '已清除手动更新，重启后使用 GitHub 版本' : '已恢复内置脚本，重启后生效') : '清除手动更新失败');
    },
    source: () => window.__sgsol4399ScriptSource === 'github' ? call('githubUpdateStatus') : window.__sgsol4399ScriptSource === 'update' ? '当前运行已导入脚本' : '当前运行内置脚本',
    dispose: () => cancel?.(),
  };
}
