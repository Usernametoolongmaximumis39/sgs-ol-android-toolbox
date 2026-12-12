[CmdletBinding()]
param([string]$Jdk=$env:JAVA_HOME,[Parameter(Mandatory)][string]$AndroidJar,
      [Parameter(Mandatory)][string]$BuildTools,[Parameter(Mandatory)][string]$DexTools,
      [string]$OutputDirectory=(Join-Path $PSScriptRoot 'out'),[switch]$UsePublishedScript)
$ErrorActionPreference='Stop'
function Run([string]$exe,[string[]]$argv){ & $exe @argv; if($LASTEXITCODE -ne 0){throw "构建工具退出 $LASTEXITCODE ($exe)"} }
if(!$Jdk -or !(Test-Path -LiteralPath (Join-Path $Jdk 'jmods/java.base.jmod'))){throw '请用 -Jdk 指定带 jmods 的完整 Windows x64 JDK 21。'}
$java=Join-Path $Jdk 'bin/java.exe'; $javac=Join-Path $Jdk 'bin/javac.exe'; $jar=Join-Path $Jdk 'bin/jar.exe'
$dexTools=(Resolve-Path -LiteralPath $DexTools).Path
$apkSig=(Resolve-Path -LiteralPath (Join-Path $BuildTools 'lib/apksigner.jar')).Path
$androidApi=(Resolve-Path -LiteralPath $AndroidJar).Path
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$channel=Join-Path $root 'android'
$web=Join-Path $root 'userscript'
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).injectorVersion
if($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$'){throw '修改器版本号必须为三段数字。'}
$build=(New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'build')).FullName
$out=(New-Item -ItemType Directory -Force $OutputDirectory).FullName
$stage=(New-Item -ItemType Directory (Join-Path $build ('stage-'+[guid]::NewGuid().ToString('N')))).FullName
try {
    $dist=Join-Path $stage 'dist'; $lib=Join-Path $dist 'lib'; $classes=Join-Path $stage 'classes'; $assets=Join-Path $classes 'payload'
    $mobile=Join-Path $stage 'mobile'; $dex=Join-Path $stage 'dex'
    New-Item -ItemType Directory -Force $assets,$mobile,$dex,$lib | Out-Null
    if ($UsePublishedScript) {
        # The embedded file is the minimum accepted online version. A development
        # script must not prevent making APKs while its release is still pending.
        $script=Join-Path $root 'release/sgsol-toolbox.user.js'
        $manifest=Get-Content -LiteralPath (Join-Path $root 'release/update.json') -Raw | ConvertFrom-Json
        if ((Get-Item -LiteralPath $script).Length -ne $manifest.bytes -or
            (Get-FileHash -LiteralPath $script -Algorithm SHA256).Hash -ne $manifest.sha256) {
            throw 'release 中的脚本与更新清单不一致。'
        }
    } else {
        $snapshot=Join-Path $stage 'script'
        Run node @((Join-Path $web 'build.mjs'),$snapshot)
        $script=Join-Path $snapshot 'sgsol-toolbox.user.js'
    }
    Copy-Item -LiteralPath $script -Destination (Join-Path $assets 'toolbox.user.js')
    Copy-Item -LiteralPath $script -Destination $dist
    Copy-Item -LiteralPath (Join-Path $channel 'src/load-embedded.js') -Destination (Join-Path $assets 'loader.js')
    Run node @((Join-Path $channel 'build-ui.mjs'),(Join-Path $assets 'ui.html'))
    $sources=@(Get-ChildItem (Join-Path $channel 'src/*.java') -Exclude PatchGameReady.java | ForEach-Object FullName)
    Run $javac (@('--release','8','-encoding','UTF-8','-cp',$androidApi,'-d',$mobile)+$sources)
    $bridgeJar=Join-Path $stage 'bridge.jar'
    Run $jar @('--create','--file',$bridgeJar,'-C',$mobile,'.')
    Run $java @('-cp',(Join-Path $BuildTools 'lib/d8.jar'),'com.android.tools.r8.D8','--min-api','22','--lib',$androidApi,'--output',$dex,$bridgeJar)
    Copy-Item -LiteralPath (Join-Path $dex 'classes.dex') -Destination (Join-Path $assets 'bridge.dex')
    $engine=@(Get-ChildItem (Join-Path $PSScriptRoot 'src/*.java') | ForEach-Object FullName)
    Run $javac (@('--release','21','-encoding','UTF-8','-cp',"$apkSig;$dexTools",'-d',$classes,(Join-Path $channel 'src/PatchGameReady.java'),(Join-Path $channel 'src/ReleaseFeed.java'),(Join-Path $channel 'src/ApkInstallReceipt.java'))+$engine)
    Run $jar @('--create','--file',(Join-Path $lib 'engine.jar'),'-C',$classes,'.')
    Copy-Item -LiteralPath $apkSig,$dexTools -Destination $lib
    $csc=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $exe='三国杀OL-APK修改器.exe'
    $versionSource=Join-Path $stage 'AssemblyVersion.cs'
    @"
[assembly: System.Reflection.AssemblyVersion("$version.0")]
[assembly: System.Reflection.AssemblyFileVersion("$version.0")]
"@ | Set-Content -LiteralPath $versionSource -Encoding utf8
    Run $csc (@('/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+',
        "/out:$(Join-Path $dist $exe)",'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Security.dll',
        '/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll',$versionSource)+
        @(Get-ChildItem (Join-Path $PSScriptRoot 'windows/*.cs') | ForEach-Object FullName))
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'windows/app.config') -Destination (Join-Path $dist "$exe.config")
    Run (Join-Path $Jdk 'bin/jlink.exe') @('--module-path',(Join-Path $Jdk 'jmods'),'--add-modules','java.base,java.logging,java.xml,jdk.crypto.ec,jdk.crypto.mscapi,jdk.unsupported,jdk.charsets',
        '--strip-debug','--no-header-files','--no-man-pages','--compress=zip-6','--output',(Join-Path $dist 'runtime'))
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $dist '使用说明.md')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'NOTICE.txt') -Destination $dist
    Copy-Item -LiteralPath (Join-Path $root 'LICENSE'),(Join-Path $root 'THIRD_PARTY_NOTICES.txt') -Destination $dist
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $licenses=(New-Item -ItemType Directory (Join-Path $dist 'licenses')).FullName
    Copy-Item -LiteralPath (Join-Path $root 'node_modules/jsqr/LICENSE') -Destination (Join-Path $licenses 'Apache-2.0.txt')
    $androidNotice=Join-Path $BuildTools 'NOTICE.txt'
    if(Test-Path -LiteralPath $androidNotice){Copy-Item -LiteralPath $androidNotice -Destination (Join-Path $licenses 'android-build-tools.txt')}
    $third=[IO.Compression.ZipFile]::OpenRead($dexTools)
    try {foreach($item in @(@('LICENSE','smali.txt'),@('META-INF/LICENSE.txt','checker.txt'))){
        $entry=$third.GetEntry($item[0]); if($entry){[IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Join-Path $licenses $item[1]))}
    }}finally{$third.Dispose()}
    $archive="sgs-ol-apk-injector-v$version-windows-x64.zip"
    $z=Join-Path $stage $archive
    [IO.Compression.ZipFile]::CreateFromDirectory($dist,$z,[IO.Compression.CompressionLevel]::Optimal,$false)
    $run=Join-Path $out '三国杀OL-APK修改器'
    if(Test-Path -LiteralPath (Join-Path $run $exe)){
        try{$hold=[IO.File]::Open((Join-Path $run $exe),'Open','ReadWrite','None');$hold.Dispose()}
        catch [IO.IOException]{
            $run=Join-Path $out ('三国杀OL-APK修改器-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
            Write-Output "原修改器正在使用，新版将解压到 $run"
        }
    }
    $run=(New-Item -ItemType Directory -Force $run).FullName
    Get-ChildItem -LiteralPath $dist -Exclude '*.user.js' | Copy-Item -Destination $run -Recurse -Force
    [IO.File]::Copy($z,(Join-Path $out $archive),$true)
    $update=[ordered]@{
        tag_name="v$version"; draft=$false; prerelease=$false
        assets=@([ordered]@{
            name=$archive; state='uploaded'; size=(Get-Item -LiteralPath $z).Length
            digest='sha256:'+(Get-FileHash -LiteralPath $z -Algorithm SHA256).Hash.ToLowerInvariant()
            browser_download_url="https://github.com/Usernametoolongmaximumis39/sgs-ol-android-toolbox/releases/download/v$version/$archive"
        })
    }
    $update | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 -LiteralPath (Join-Path $out 'injector-update.json')
    Write-Output (Join-Path $out $archive)
} finally {
    $resolved=(Resolve-Path -LiteralPath $stage).Path
    if([IO.Path]::GetDirectoryName($resolved) -eq $build -and [IO.Path]::GetFileName($resolved) -match '^stage-[0-9a-f]{32}$'){Remove-Item -LiteralPath $resolved -Recurse -Force}
}
