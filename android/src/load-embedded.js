import { createGameAdapter } from '../../shared/core/game.js';
import { readNativeAccount } from '../../shared/core/plugin-native.js';
import { publicUserCode } from '../../shared/shared/public-sync-account.js';

;(function () {
    if (conchConfig.getOS() !== 'Conch-android' ||
        !(window.__sgsol4399NativeReady || /^https:\/\/web\.sanguosha\.com\/220\/sgsolApp\//i.test(location.href))) return;
    var key = '__sgsol4399ToolboxLoaded';
    if (window.__sgsol4399FinishLoad) {
        setTimeout(window.__sgsol4399FinishLoad, 0);
        return;
    }
    // The adapter runs before the signed script installs its compatibility helpers.
    if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', { value(index) {
        const position = Math.trunc(Number(index) || 0);
        return this[position < 0 ? this.length + position : position];
    }, configurable: true, writable: true });
    const native = createGameAdapter(window, null, null, { watchScene: false });
    const game = { ...native, getClass(name) {
        if (name === 'LoginManager') {
            const login = window.Laya?.ClassUtils?._classMap?.DailySignWindow?.prototype?.loginMgr;
            if (login) return login;
        }
        return native.getClass(name);
    } };
    let connection;
    function playerCode(bridge) {
        if (!window.Laya?.stage || window.__SGS_TOOLBOX_DEMO__) return '';
        const scene = game.getRenderedScene();
        if (scene?.SceneName === 'LoginScene') {
            if (scene.initialized && bridge.call('startupUpdatePending')) bridge.call('onLoginScreenReady');
            return '';
        }
        const proxy = game.getClass('LoginManager')?.proxy || scene?.proxy || scene?.serverProxy;
        if (proxy?.ConnectedSucess1 === false) return '';
        if (proxy?.ConnId != null) {
            const changed = connection != null && connection !== proxy.ConnId;
            connection = proxy.ConnId;
            if (changed) return ''; // Force a new check even on fast reconnects with the same player.
        }
        return publicUserCode(readNativeAccount({ game }).id);
    }
    let runningCode = '';
    function stop() {
        runningCode = '';
        window[key] = 'pending';
        delete window.__sgsolActiveScriptHash;
        window.SgsRemakeToolboxTest?.dispose?.();
    }
    let bridge;
    function load() {
        if (window[key] === 'loading') return;
        if (!window[key]) window[key] = 'pending';
        try {
            if (!bridge) bridge = PlatformClass.createClass('tools.sgsol.channel4399.ToolboxBridge');
            const code = native.withSceneCycle(() => playerCode(bridge));
            if (runningCode && runningCode !== code) stop();
            var path = bridge.call('verifiedScriptPath', code);
            var match = code && typeof path === 'string' && /\/sgsol-active-([0-9a-f]{64})\.user\.js$/.exec(path);
            if (!match) {
                if (runningCode) stop();
                return;
            }
            var digest = match[1];
            if (window[key] === 'ready' && window.__sgsolActiveScriptHash === digest) return;
            var source = readFileSync(path, 'utf8');
            if (!source || !/\/\* SGS4399_TOOLBOX_END \*\/\s*$/.test(source)) throw new Error('工具箱脚本读取不完整');
            var start = new Function(source + '\n//# sourceURL=sgsol-verified.user.js');
            stop();
            window[key] = 'loading';
            window.__sgsol4399ScriptSource = 'github';
            runningCode = code;
            start();
            window.__sgsolActiveScriptHash = digest;
            window[key] = 'ready';
        } catch (error) {
            stop();
            try { if (bridge) bridge.call('verifiedScriptPath', ''); } catch (ignored) {}
            try { if (bridge) bridge.call('reportStartup', String(error)); } catch (ignored) {}
            bridge = null;
            console.log('[Toolbox] ' + String(error));
        }
    }
    window.__sgsol4399FinishLoad = load;
    setTimeout(load, 0);
    // Account switches still need a native check, but a ready session does not
    // need to walk the scene graph and cross the JS bridge three times a second.
    let delay = 300, timer;
    const arm = () => {
        if (timer) clearInterval(timer);
        timer = setInterval(() => {
            load();
            const next = window[key] === 'ready' ? 1200 : 300;
            if (next !== delay) { delay = next; arm(); }
        }, delay);
    };
    arm();
})();
