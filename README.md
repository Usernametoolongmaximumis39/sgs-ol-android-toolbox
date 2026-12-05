# 三国杀 OL 安卓工具箱

适用于三国杀 OL 官服、4399 安卓客户端和网页重制版。首个正式版本为 **1.0.0**。

## 安卓

1. 从 [GitHub Releases](https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/releases/latest) 下载 Windows x64 注入工具并完整解压。
2. 打开「三国杀OL-APK修改器.exe」，选择自己取得的渠道完整原包。官服用户也可点「官网下载」。从已授权设备拉取前，请按[使用说明](injector/README.md)准备 ADB。
3. 点「生成工具箱 APK」，输入新文件名。工具联网获取并验证发布的脚本，然后在电脑上生成并签名 APK。
4. 将成品复制到自己的设备安装。首次换签无法覆盖，请先备份本地数据并确认账号可找回。同签名制作的新版 APK 可覆盖相同包名的旧版。请按工具显示的时限安装，超过 24 小时后首次启用脚本需要联网验证。

目标游戏版本为官服和 4399 的 4.0.4。游戏更新后可能需要重新适配，实际登录由渠道服务决定。

## 网页重制版

将 [用户脚本](https://raw.githubusercontent.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/main/release/sgsol-toolbox.user.js)导入用户脚本管理器。曾安装重制版测试脚本的用户请先禁用旧脚本，避免重复运行。

## 安装 Codex 技能

在 Codex 中发送下面这条请求。

> 使用 $skill-installer 安装 https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/tree/v1.0.0/skills/sgsol-apk-injector

安装后用 `$sgsol-apk-injector`，附上 APK 路径和渠道。也可将 [skills/sgsol-apk-injector](skills/sgsol-apk-injector) 目录复制到工作区的 `.agents/skills/`。

## 从源码构建

Node.js 22 或更高版本。运行 `npm ci` 和 `npm run build`，脚本输出到 `dist/`。Windows 注入工具的构建参数见[使用说明](injector/README.md)。

## 数据与许可

账本与战绩默认存在本机。主动绑定云同步后，选中的设置和记录会发往你选择的服务器。主动开启战绩共享后，账号标识和对局记录会发送到战绩服务。相关选项可在工具箱面板中管理。

项目自有代码、文档和技能采用 [MIT License](LICENSE)。第三方依赖保留各自许可，见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) 和[注入工具声明](injector/NOTICE.txt)。三国杀 OL 游戏本体、渠道 SDK 及相关权利归各权利人。
