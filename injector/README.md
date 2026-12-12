# 三国杀 OL APK 注入工具

在 Windows 10 或 11 x64 上完整解压工具包，打开「三国杀OL-APK修改器.exe」。运行需要 .NET Framework 4.8，制作时需要联网。输出盘至少需预留两份原包大小再加 64 MB。

## 选择原包

- **已有原包**　拖入窗口或点击「选择 APK」。工具会显示渠道、包名和版本。
- **官服**　可点击「官网下载」，工具会检查包名和发行签名。
- **4399**　使用自己从渠道取得的完整原包，或从已授权且安装原版游戏的设备拉取。
- **从设备拉取**　从 [Android 官方 Platform-Tools](https://developer.android.com/tools/releases/platform-tools) 下载 Windows 版，将整个 `platform-tools` 文件夹放到 EXE 同级目录。开启 USB 或无线调试后，选择对应设备和渠道。拆分安装包不能单独使用。

## 制作与安装

点击「生成工具箱 APK」并选择新文件名。工具会获取已发布脚本并验证来源，再用本机个人签名生成 APK。首次换签时，Android 可能要求卸载旧版。请先备份本地数据并确认账号可找回。

两个渠道共用个人签名。覆盖升级需要相同包名、相同签名及相同或更高游戏版本。可在工具内备份或恢复有密码的 PFX。

生成后 24 小时内安装，首次启动可使用内置的已验证脚本。超过时限且没有验证缓存时，先联网更新。登录界面提供重试或在本次会话禁用脚本的选项。

## 下载线路

注入器和新生成的安卓客户端会自动选择线路。检测到系统代理或 VPN 时优先使用 GitHub 原址，脚本下载失败后可尝试 GitHub 官方 API，不走公共节点。直连时，脚本下载可尝试 GitHub API、jsDelivr、ghfast.top 和 gh-proxy.com，失败后回到原址。支持分段的大文件从 512 KiB 起尝试四段并行，分段不完整会重试整份文件。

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
--download-script 最新版.user.js
```

## 构建

准备 Node.js 22+、PowerShell 7、Windows x64 Temurin JDK 21、[Android SDK](https://developer.android.com/tools) API 35 和 Build Tools 35，以及可运行的 [baksmali 3.x fat JAR](https://github.com/baksmali/smali/releases)。在仓库根目录运行 `npm ci`，然后执行下面的构建命令。

```powershell
./injector/build.ps1 -Jdk 'C:\path\to\jdk-21' -AndroidJar 'C:\path\to\android-35\android.jar' -BuildTools 'C:\path\to\build-tools\35.0.0' -DexTools 'C:\path\to\baksmali.jar'
```

默认构建将本次编译的脚本作为允许联网获取的最低版本。如果脚本还在本地测试，可加 `-UsePublishedScript`，改用仓库 `release/` 中与清单一致的正式脚本作为基准。两种构建在制作 APK 时都会联网获取并验证已签名脚本。

工具 ZIP 和对应的 `injector-update.json` 默认生成在 `injector/out/`。发布时把 ZIP 上传到同版本的 GitHub Release，核对资产摘要后将对应清单发布到主分支的 `release/injector-update.json`。
