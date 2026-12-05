;(function () {
    if (conchConfig.getOS() !== 'Conch-android' ||
        !(window.__sgsol4399NativeReady || /^https:\/\/web\.sanguosha\.com\/220\/sgsolApp\//i.test(location.href))) return;
    var key = '__sgsol4399ToolboxLoaded';
    if (window.__sgsol4399FinishLoad) {
        setTimeout(window.__sgsol4399FinishLoad, 0);
        return;
    }
    function watchLogin(bridge) {
        if (!bridge.call('startupUpdatePending')) return;
        // The Laya view, rather than the Android activity, distinguishes login from the splash screen.
        var stage = window.Laya && window.Laya.stage;
        var layer = stage && stage._children && stage._children.find(function (node) {
            return node.name === 'SceneLayer' && !node.destroyed && node.visible !== false;
        });
        var scenes = layer && layer._children || [];
        for (var i = scenes.length - 1; i >= 0; i--) {
            var scene = scenes[i];
            if (!scene || scene.destroyed || scene.visible === false || !scene.SceneName) continue;
            if (scene.SceneName === 'LoginScene' && scene.initialized) {
                bridge.call('onLoginScreenReady');
                return;
            }
            break;
        }
        setTimeout(function () { watchLogin(bridge); }, 100);
    }
    var watchingLogin = false;
    function load() {
        if (window[key] === 'loading') return;
        if (!window[key]) window[key] = 'pending';
        var bridge;
        try {
            bridge = PlatformClass.createClass('tools.sgsol.channel4399.ToolboxBridge');
            var path = bridge.call('githubScriptPath');
            if (!path || typeof path !== 'string') {
                if (!watchingLogin) {
                    watchingLogin = true;
                    watchLogin(bridge);
                }
                return; // Native completion wakes this loader.
            }
            var match = /\/sgsol-active-([0-9a-f]{64})\.user\.js$/.exec(path);
            if (!match) return;
            var digest = match[1];
            if (window[key] === 'ready' && window.__sgsolActiveScriptHash === digest) return;
            var source = readFileSync(path, 'utf8');
            if (!source || !/\/\* SGS4399_TOOLBOX_END \*\/\s*$/.test(source)) throw new Error('工具箱脚本读取不完整');
            var start = new Function(source + '\n//# sourceURL=sgsol-verified.user.js');
            if (window.SgsRemakeToolboxTest && typeof window.SgsRemakeToolboxTest.dispose === 'function') window.SgsRemakeToolboxTest.dispose();
            window[key] = 'loading';
            window.__sgsol4399ScriptSource = 'github';
            start();
            window.__sgsolActiveScriptHash = digest;
            window[key] = 'ready';
        } catch (error) {
            window[key] = 'pending';
            try { if (bridge) bridge.call('reportStartup', String(error)); } catch (ignored) {}
            console.log('[Toolbox] ' + String(error));
        }
    }
    window.__sgsol4399FinishLoad = load;
    setTimeout(load, 0);
})();
