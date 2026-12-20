# 三国杀 OL APK 注入工具

在 Windows 10 或 11 x64 上完整解压工具包，打开「三国杀OL-APK修改器.exe」。运行需要 .NET Framework 4.8，制作时需要联网。输出盘至少需预留两份原包大小再加 64 MB。

## 选择原包

- **已有原包**　拖入窗口或点击「选择 APK」。工具会显示渠道、包名和版本。
- **官服**　可点击「官网下载」，工具会检查包名和发行签名。
- **4399、小米、九游、华为、荣耀、vivo、OPPO、应用宝**　使用自己从渠道取得的完整原包，或从已授权且安装原版游戏的设备拉取。
- **其他渠道（实验性）**　无需预先登记包名。设备扫描通过 unzip 筛选含游戏启动脚本和 JSBridge 的第三方应用，拉取后检查 DEX 入口和 APK 签名。设备缺少 unzip 时可以直接选择完整 APK。未收录的发行证书无法自动确认来源，请与可信渠道原包核对指纹后再确认本次制作。已收录渠道仍强制匹配原发行证书。
- **隐藏渠道悬浮球**　在「净化」中开启。通用规则只处理名称符合悬浮球特征的屏幕边缘小控件。混淆控件、独立进程、系统浮窗及 Android 10 之前的额外窗口可能无法识别。误隐藏时请关闭此项。
- **从设备拉取**　从 [Android 官方 Platform-Tools](https://developer.android.com/tools/releases/platform-tools) 下载 Windows 版，将整个 `platform-tools` 文件夹放到 EXE 同级目录。开启 USB 或无线调试后，选择对应设备和渠道。拆分安装包不能单独使用。

## 制作与安装

点击「生成工具箱 APK」并选择新文件名。工具会获取已发布脚本并验证来源，再用本机个人签名生成 APK。首次换签时，Android 可能要求卸载旧版。请先备份本地数据并确认账号可找回。

各渠道共用个人签名。覆盖升级需要相同包名、相同签名及相同或更高游戏版本。可在工具内备份或恢复有密码的 PFX。

生成后 24 小时内安装，首次启动可使用内置的已验证脚本。超过时限且没有验证缓存时，先联网更新。登录界面提供重试或在本次会话禁用脚本的选项。

## 下载线路

注入器和新生成的安卓客户端会自动尝试 GitHub API、GitHub 原址、两条 jsDelivr 线路、ghfast.top 和 gh-proxy.com。脚本、签名和清单可以分别走不同线路，慢连接或校验失败会触发换线。支持分段的大文件从 512 KiB 起可尝试四段并行，分段不完整会改用整份文件。

检测到代理或 VPN 后，公开下载仍可使用加速节点，也会尝试对单次请求跳过应用层代理。不会修改系统设置，直连仍受系统路由和 VPN 约束。官服游戏原包只向游戏官网请求，失败后可尝试直连原址。

公共节点只能收到公开文件的请求。脚本必须通过发布者签名校验。Windows 程序的更新清单只从 GitHub 官方地址读取，下载包可通过公共节点获取，安装前会核对长度和 SHA-256。已安装的安卓客户端需要用新版注入器重新生成并安装 APK，才能使用新的下载线路。

## 更新 Windows 程序

锻造台启动时会在后台检查 GitHub 更新清单，也可点「检查程序更新」。发现新版后，点「更新至 v…」确认下载。程序会核对发布清单中的 SHA-256，解压到当前 Windows 用户的 `%LOCALAPPDATA%\SgsOlToolbox\ApkModifier\versions` 下，并启动新版。可从那里打开新版或更新原来的桌面快捷方式。个人签名继续使用同一份，已配置的 ADB 文件会带入新版。

## 命令行

在 PowerShell 中用 `Start-Process -Wait -PassThru` 等待程序完成。输出文件必须是新路径。

```text
--inspect 原包.apk
--build 原包.apk 输出.apk [--profile 个人签名目录]
--official 官服原包.apk
--adb-list [本机端口]
--adb-pull 设备序列号 official 官服原包.apk
--adb-pull 设备序列号 4399 渠道原包.apk
--adb-pull 设备序列号 xiaomi 小米原包.apk
--adb-pull 设备序列号 uc 九游原包.apk
--adb-pull 设备序列号 完整渠道包名 其他渠道原包.apk
--build 其他渠道原包.apk 输出.apk --trust-sha256 已核实的64位证书指纹
--download-script 最新版.user.js
```

## 构建

准备 Node.js 22+、PowerShell 7、Windows x64 Temurin JDK 21、[Android SDK](https://developer.android.com/tools) API 35 和 Build Tools 35，以及可运行的 [baksmali 3.x fat JAR](https://github.com/baksmali/smali/releases)。在仓库根目录运行 `npm ci`，然后执行下面的构建命令。

```powershell
./injector/build.ps1 -Jdk 'C:\path\to\jdk-21' -AndroidJar 'C:\path\to\android-35\android.jar' -BuildTools 'C:\path\to\build-tools\35.0.0' -DexTools 'C:\path\to\baksmali.jar'
```

默认构建将本次编译的脚本作为允许联网获取的最低版本。如果脚本还在本地测试，可加 `-UsePublishedScript`，改用仓库 `release/` 中与清单一致的正式脚本作为基准。两种构建在制作 APK 时都会联网获取并验证已签名脚本。

工具 ZIP 和对应的 `injector-update.json` 默认生成在 `injector/out/`。发布时把 ZIP 上传到同版本的 GitHub Release，核对资产摘要后将对应清单发布到主分支的 `release/injector-update.json`。
