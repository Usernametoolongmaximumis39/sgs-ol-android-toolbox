---
name: sgsol-apk-injector
license: MIT
description: 在 Windows 上协助用户用三国杀 OL 工具箱注入工具，从自己取得的官服、4399、小米或九游 完整原包制作并校验带工具箱的 APK。适用于选择渠道、识别原包、拉取设备上的原包和处理签名不兼容。
---

# 制作三国杀 OL 工具箱 APK

1. 确认用户选的渠道、原包和输出路径。可用 `--official` 下载官服原包。渠道服使用用户从渠道取得的完整原包，或按[使用说明](https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/blob/main/injector/README.md)从已授权的设备拉取。
2. 使用用户已有的完整 Windows x64 工具目录，或从 [GitHub Releases](https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/releases/latest) 下载并解压注入工具。APK 和签名均留在本机。输出盘至少需两份原包大小再加 64 MB。
3. 用 `--inspect` 核对识别出的渠道、包名和版本，再用 `--build` 制作。使用默认个人签名，除非用户指定了已有签名目录。等待工具结束并核对返回码和输出文件。

```powershell
# $exe、$source 和 $out 使用实际绝对路径，$out 必须为新文件。
$inspectLog = [IO.Path]::GetTempFileName()
$inspectErrors = [IO.Path]::GetTempFileName()
$inspect = Start-Process $exe -ArgumentList @('--inspect', ('"{0}"' -f $source)) `
  -RedirectStandardOutput $inspectLog -RedirectStandardError $inspectErrors -Wait -PassThru
Get-Content -LiteralPath $inspectLog,$inspectErrors
if ($inspect.ExitCode -ne 0) { throw '原包检查失败' }

# 核对上一步输出的渠道后，执行下一段。
$buildLog = [IO.Path]::GetTempFileName()
$buildErrors = [IO.Path]::GetTempFileName()
$build = Start-Process $exe -ArgumentList @('--build', ('"{0}"' -f $source), ('"{0}"' -f $out)) `
  -RedirectStandardOutput $buildLog -RedirectStandardError $buildErrors -Wait -PassThru
Get-Content -LiteralPath $buildLog,$buildErrors
if ($build.ExitCode -ne 0 -or !(Test-Path -LiteralPath $out -PathType Leaf)) { throw 'APK 制作未完成' }
Get-FileHash -LiteralPath $out -Algorithm SHA256
```

- 官服包名为 `com.gameabc.sgspad`，4399 为 `com.sanguosha.sgsolly.m4399`，小米为 `com.sanguosha.sgsolaxiaomi.mi`，九游为 `com.sanguosha.sgsolauc.uc`。若渠道有误、输入是拆分包或旧改包、发行签名不匹配，使用对应渠道完整原包。
- 交付 APK 路径、渠道、游戏版本、脚本版本、SHA-256 和工具显示的首次联网核验截止时间。说明每次启动都需联网，超时须先联网验证最新签名脚本。只有用户明确要求才安装。签名不匹配时由用户决定如何处理旧版及本地数据。
