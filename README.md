# 三国杀 OL 安卓工具箱

适用于三国杀 OL 官服及渠道服安卓客户端和网页重制版。

## 安卓

1. 从 [GitHub Releases](https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/releases/latest) 下载 Windows x64 注入工具并完整解压。打开后可在右上角检查程序更新。
2. 打开「三国杀OL-APK修改器.exe」，选择自己取得的渠道完整原包。官服用户也可点「官网下载」。从已授权设备拉取前，请按[使用说明](injector/README.md)准备 ADB。
3. 点「生成工具箱 APK」，输入新文件名。工具联网获取并验证发布的脚本，然后在电脑上生成并签名 APK。
4. 将成品复制到自己的设备安装。首次换签无法覆盖，请先备份本地数据并确认账号可找回。同签名制作的新版 APK 可覆盖相同包名的旧版。请按工具显示的时限安装，超过 24 小时后首次启用脚本需要联网验证。

目标游戏版本为 4.0.4。官服、4399、小米、九游、vivo 和 OPPO 已通过原包识别。欢迎华为、荣耀等渠道用户[反馈测试结果](https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/issues/new)，请注明渠道、游戏版本、设备、安卓版本和各步骤结果，注意遮挡个人信息。游戏更新后可能需要重新适配，实际登录由渠道服务决定。

## 网页重制版

将 [用户脚本](https://raw.githubusercontent.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/main/release/sgsol-toolbox.user.js)导入用户脚本管理器。曾安装重制版测试脚本的用户请先禁用旧脚本，避免重复运行。

## 牌堆与明牌

网页重制版和安卓共用同一份脚本。在「牌局」中打开「牌堆与弃牌」，点牌桌上的剩余牌数即可查看牌堆顶、牌堆底和本回合弃牌。最顶的牌在左，最底的牌在右。易城交换中的牌单独列为「待结算」，放回后再按已确认的顺序显示。无法确定牌序时会保留未知位置。

打开「明牌」后，可在其他玩家头像旁查看已公开的手牌。带问号的灰牌表示曾公开过，但目前归属不确定。牌多时可左右滑动。「明牌显示」可调每行 4 到 8 张和 60%、80%、100% 三档不透明度，默认每行 5 张、完全不透明。旧版安卓客户端更新脚本后可继续使用原有开关。如需新的显示设置和下载线路，请用新版注入工具重新制作并安装 APK。

## 武将辅助

- **裴秀**　在绘图时按手牌和可用的杀推荐走法。能确认锦囊没有合法目标时，不会用它补齐路线。每一步按当前局面判断。采风时点花色可叠加选牌，长按花色可改选其他花色，最后由你确认。
- **许劭**　在自己的评鉴字盘上用箭头标出可连的战功，稍后尝试连线。手动拖选时会暂停，连成后等待游戏确认再继续。想自己连线可在「牌局」关闭「许劭辅助」。
- **济宇**　在角色头像旁显示记录，保留技能按钮原名。

## 安装 Codex 技能

在 Codex 中发送下面这条请求。

> 使用 $skill-installer 安装 https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/tree/main/skills/sgsol-apk-injector

安装后用 `$sgsol-apk-injector`，附上 APK 路径和渠道。也可将 [skills/sgsol-apk-injector](skills/sgsol-apk-injector) 目录复制到工作区的 `.agents/skills/`。

## 从源码构建

Node.js 22 或更高版本。运行 `npm ci` 和 `npm run build`，脚本输出到 `dist/`。Windows 注入工具的构建参数见[使用说明](injector/README.md)。

## 数据与许可

账本与战绩默认存在本机。主动绑定云同步后，选中的设置和记录会发往你选择的服务器。主动开启战绩共享后，账号标识和对局记录会发送到战绩服务。相关选项可在工具箱面板中管理。

项目自有代码、文档和技能采用 [MIT License](LICENSE)。第三方依赖保留各自许可，见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) 和[注入工具声明](injector/NOTICE.txt)。三国杀 OL 游戏本体、渠道 SDK 及相关权利归各权利人。
