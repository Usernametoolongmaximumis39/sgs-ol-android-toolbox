using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal sealed class ProgramUpdate
{
    private const string Repo = "Usernametoolongmaximumis39/sgs-ol-android-toolbox";
    private const string Releases = "https://github.com/" + Repo + "/releases/";
    private const string Latest = "https://api.github.com/repos/" + Repo + "/releases/latest";
    private const string Manifest = "https://raw.githubusercontent.com/" + Repo + "/main/release/injector-update.json";
    private const string ExeName = "三国杀OL-APK修改器.exe";
    private const int MaxReleaseJson = 512 * 1024;
    private const int MaxArchive = 128 * 1024 * 1024;
    private const long MaxExpandedSize = 512L * 1024 * 1024;
    private static readonly Regex TagPattern = new Regex(@"\Av(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z");
    private static readonly Regex DigestPattern = new Regex(@"\Asha256:([0-9a-fA-F]{64})\z");

    internal static Version CurrentVersion
    {
        get
        {
            Version version = typeof(ProgramUpdate).Assembly.GetName().Version;
            return new Version(version.Major, version.Minor, version.Build);
        }
    }

    internal readonly Version Version;
    private readonly string assetUrl;
    private readonly string sha256;
    private readonly long archiveSize;

    private ProgramUpdate(Version version, string assetUrl, string sha256, long archiveSize)
    {
        Version = version;
        this.assetUrl = assetUrl;
        this.sha256 = sha256;
        this.archiveSize = archiveSize;
    }

    private static HttpWebRequest Request(string url, string accept, bool redirect)
    {
        var request = (HttpWebRequest)WebRequest.Create(url);
        request.Accept = accept;
        request.UserAgent = "SGSOL-Apk-Injector/" + CurrentVersion.ToString(3);
        request.Timeout = 15000;
        request.ReadWriteTimeout = 15000;
        request.AllowAutoRedirect = redirect;
        request.MaximumAutomaticRedirections = 3;
        return request;
    }

    internal static ProgramUpdate Check()
    {
        try
        {
            return ReadRelease(Manifest, "application/json");
        }
        catch (WebException ex)
        {
            if (ex.Response != null)
                ex.Response.Dispose();
        }
        catch (IOException) { }
        return ReadRelease(Latest, "application/vnd.github+json");
    }

    private static ProgramUpdate ReadRelease(string url, string accept)
    {
        var request = Request(url, accept, false);
        using (var reply = (HttpWebResponse)request.GetResponse())
        using (var stream = reply.GetResponseStream())
        using (var reader = new StreamReader(stream))
        {
            if (reply.StatusCode != HttpStatusCode.OK || reply.ContentLength > MaxReleaseJson)
                throw new IOException("GitHub 发布信息异常。");
            var data = new char[MaxReleaseJson + 1];
            int count = reader.ReadBlock(data, 0, data.Length);
            if (count == data.Length)
                throw new IOException("GitHub 发布信息超过大小限制。");
            try
            {
                return Parse(new string(data, 0, count), CurrentVersion);
            }
            catch (ArgumentException ex)
            {
                throw new IOException("GitHub 发布信息格式无效。", ex);
            }
            catch (InvalidOperationException ex)
            {
                throw new IOException("GitHub 发布信息格式无效。", ex);
            }
        }
    }

    internal static ProgramUpdate Parse(string json, Version installed)
    {
        var reader = new JavaScriptSerializer { MaxJsonLength = MaxReleaseJson, RecursionLimit = 32 };
        var release = reader.DeserializeObject(json) as Dictionary<string, object>;
        object value;
        string tag = release != null && release.TryGetValue("tag_name", out value) ? value as string : null;
        Version newer;
        if (tag == null || !TagPattern.IsMatch(tag) || !System.Version.TryParse(tag.Substring(1), out newer))
            throw new IOException("GitHub 发布标签无效。");
        if (!release.TryGetValue("draft", out value) || !false.Equals(value) ||
            !release.TryGetValue("prerelease", out value) || !false.Equals(value))
            throw new IOException("GitHub 返回的发布版本尚未正式发布。");
        if (newer <= installed)
            return null;

        string name = "sgs-ol-apk-injector-" + tag + "-windows-x64.zip";
        string url = Releases + "download/" + tag + "/" + name;
        var assets = release.TryGetValue("assets", out value) ? value as IList : null;
        if (assets != null)
            foreach (object item in assets)
            {
                var asset = item as Dictionary<string, object>;
                if (asset == null || !asset.TryGetValue("name", out value) || !name.Equals(value))
                    continue;
                object digest, size, state, download;
                long bytes;
                if (asset.TryGetValue("state", out state) && "uploaded".Equals(state) &&
                    asset.TryGetValue("browser_download_url", out download) && url.Equals(download) &&
                    asset.TryGetValue("digest", out digest) &&
                    asset.TryGetValue("size", out size) &&
                    long.TryParse(Convert.ToString(size, CultureInfo.InvariantCulture),
                        NumberStyles.None, CultureInfo.InvariantCulture, out bytes) && bytes > 0 && bytes <= MaxArchive)
                {
                    Match hash = DigestPattern.Match(digest as string ?? "");
                    if (hash.Success)
                        return new ProgramUpdate(newer, url, hash.Groups[1].Value, bytes);
                }
                break;
            }
        throw new IOException("GitHub 发布缺少可校验的 Windows x64 更新包。");
    }

    private void Download(string destination)
    {
        var request = Request(assetUrl, "application/octet-stream", true);
        // Verify the length while streaming so a partial or oversized response cannot reach extraction.
        using (var reply = (HttpWebResponse)request.GetResponse())
        using (var stream = reply.GetResponseStream())
        using (var output = File.Create(destination))
        {
            if (reply.StatusCode != HttpStatusCode.OK || reply.ResponseUri.Scheme != Uri.UriSchemeHttps ||
                (reply.ContentLength >= 0 && reply.ContentLength != archiveSize))
                throw new IOException("GitHub 返回的更新包长度异常。");
            var buffer = new byte[64 * 1024];
            int count;
            while ((count = stream.Read(buffer, 0, buffer.Length)) != 0)
            {
                if (output.Length + count > archiveSize)
                    throw new IOException("下载的更新包超过发布大小。");
                output.Write(buffer, 0, count);
            }
            if (output.Length != archiveSize)
                throw new IOException("更新包下载不完整。");
        }
    }

    internal string Install(string versionsFolder, string existingPlatformTools)
    {
        Directory.CreateDirectory(versionsFolder);
        string staging = Path.Combine(versionsFolder, ".download-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            string zip = Path.Combine(staging, "update.zip");
            string unpacked = Path.Combine(staging, "unpacked");
            Download(zip);
            Unpack(zip, unpacked);
            CopyPlatformTools(existingPlatformTools, unpacked);
            string installed = Path.Combine(versionsFolder, "v" + Version.ToString(3));
            if (Directory.Exists(installed))
                installed += "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
            Directory.Move(unpacked, installed);
            return Path.Combine(installed, ExeName);
        }
        finally
        {
            try { Directory.Delete(staging, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    internal void Unpack(string zip, string destination)
    {
        using (var file = File.OpenRead(zip))
        using (var hash = SHA256.Create())
        {
            if (file.Length != archiveSize ||
                !string.Equals(BitConverter.ToString(hash.ComputeHash(file)).Replace("-", ""),
                    sha256, StringComparison.OrdinalIgnoreCase))
                throw new IOException("更新包 SHA-256 或长度与 GitHub 发布信息不一致。");
            file.Position = 0;
            using (var archive = new ZipArchive(file, ZipArchiveMode.Read))
            {
                long expanded = 0;
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (entry.Length > MaxExpandedSize - expanded)
                        throw new IOException("更新包解压后超过大小限制。");
                    expanded += entry.Length;
                }
                archive.ExtractToDirectory(destination);
            }
        }
        string exe = Path.Combine(destination, ExeName);
        if (!File.Exists(exe) || AssemblyName.GetAssemblyName(exe).Version !=
            new Version(Version.Major, Version.Minor, Version.Build, 0) ||
            !File.Exists(Path.Combine(destination, "runtime", "bin", "java.exe")) ||
            !File.Exists(Path.Combine(destination, "lib", "engine.jar")))
            throw new IOException("更新包缺少修改器运行文件，或 EXE 版本不符。");
    }

    private static void CopyPlatformTools(string source, string destination)
    {
        if (!File.Exists(Path.Combine(source, "adb.exe")))
            return;
        string tools = Path.Combine(destination, "platform-tools");
        Directory.CreateDirectory(tools);
        foreach (string name in new[] { "adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll" })
        {
            string file = Path.Combine(source, name);
            string target = Path.Combine(tools, name);
            if (File.Exists(file) && !File.Exists(target))
                File.Copy(file, target);
        }
    }
}
