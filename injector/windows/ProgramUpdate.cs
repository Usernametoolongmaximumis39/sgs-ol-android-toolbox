using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class ProgramUpdate
{
    private const string Repo = "Usernametoolongmaximumis39/sgs-ol-android-toolbox";
    private const string Releases = "https://github.com/" + Repo + "/releases/";
    private const string Api = "https://api.github.com/repos/" + Repo + "/";
    private const string Latest = Api + "releases/latest";
    private const string ContentsRoot = Api + "contents/release/";
    private const string RawRoot = "https://raw.githubusercontent.com/" + Repo + "/main/release/";
    private const string Contents = ContentsRoot + "injector-update.json?ref=main";
    private const string Manifest = RawRoot + "injector-update.json";
    private const string Fast = "https://ghfast.top/", Proxy = "https://gh-proxy.com/", Relay = "https://ghproxy.net/", Monlor = "https://gh.monlor.com/";
    private const string SignedFile = "injector-update.signed.json";
    private const string CdnPath = "/gh/" + Repo + "@main/release/";
    private static readonly string[] Mirrors = {
        Proxy + RawRoot, "https://fastly.jsdelivr.net" + CdnPath, Relay + RawRoot, Monlor + RawRoot,
        "https://gcore.jsdelivr.net" + CdnPath, Fast + RawRoot,
        "https://cdn.jsdelivr.net" + CdnPath, "https://testingcf.jsdelivr.net" + CdnPath,
        "https://cdn.jsdmirror.com" + CdnPath, "https://jsd.onmicrosoft.cn" + CdnPath
    };
    // Same publisher as ReleaseFeed.UPDATE_SPKI. Sign a distinct message type.
    private const string Publisher = "qAGO0x6fMdtt0UOf1DhmlnvhMqsZHpnLqjY3qcDlogzY/9J+Pi6xdvatCZZPlD7y4q0FGAmDB2iQazrNwrtC1tAzwMXvGzoyEQGPP/Wzs1wwhJAUHU2O+WFYQK6yxqz5uCh6nWz6uOfL+NB4ypCIcXVGzAEm4CSisuKTbHWrVJAnwXywFDftCUuS5Fv9eLXcjVlOrGxpAxTh0aQ5E0tJMon5Jk+G7fLN3cCpAxiQ8iqcxgr6Ib/xuRENgCY9/qhu+ZOXgRTG+JvuOjq3S88Lo2vfDwf6ngA3XGIa3cEtcfGTYEtE3SvmiU2QrwNBPw68ApxI22eRhSRgpNf7hKHFAw==";
    private const int RangeThreshold = 512 * 1024, Parts = 4;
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
    private readonly string assetApi;
    private readonly string sha256;
    private readonly long archiveSize;

    private ProgramUpdate(Version version, string assetUrl, string sha256, long archiveSize, string assetApi)
    {
        Version = version;
        this.assetUrl = assetUrl;
        this.assetApi = assetApi;
        this.sha256 = sha256;
        this.archiveSize = archiveSize;
    }

    private static string EnvironmentProxy()
    {
        foreach (string name in new[] { "HTTPS_PROXY", "ALL_PROXY", "HTTP_PROXY" })
        {
            string proxy = Environment.GetEnvironmentVariable(name);
            if (!string.IsNullOrWhiteSpace(proxy)) return proxy.Trim();
        }
        return null;
    }

    // Pass Windows route information on to the Java script downloader.
    internal static bool DirectScriptDownloads()
    {
        const string script = "sgsol-toolbox.user.js";
        var urls = new List<string> { RawRoot + script, ContentsRoot + script + "?ref=main" };
        foreach (string root in Mirrors) urls.Add(root + script);
        return Direct(urls.ToArray());
    }

    // This is a transport hint only. It never removes a GitHub or mirror URL.
    internal static bool Direct(params string[] urls)
    {
        // A stalled PAC service cannot hold up the explicit direct alternative.
        var detection = Task.Factory.StartNew(() => IsDirect(urls), CancellationToken.None,
            TaskCreationOptions.LongRunning, TaskScheduler.Default);
        return detection.Wait(450) && detection.Result;
    }

    private static bool IsDirect(string[] urls)
    {
        try
        {
            if (EnvironmentProxy() != null) return false;
            foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces())
                if (adapter.OperationalStatus == OperationalStatus.Up &&
                    (adapter.NetworkInterfaceType == NetworkInterfaceType.Tunnel ||
                     adapter.NetworkInterfaceType == NetworkInterfaceType.Ppp ||
                     Regex.IsMatch(adapter.Name + " " + adapter.Description,
                        @"vpn|wireguard|wintun|\btun\d*\b|\btap\b|tailscale|zerotier|clash|mihomo|sing-box|netch|加速器|雷神|迅游|奇游|网易uu",
                        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)))
                    return false;
            var proxy = WebRequest.DefaultWebProxy;
            foreach (string url in urls)
                if (proxy != null && !proxy.IsBypassed(new Uri(url))) return false;
            return true;
        }
        catch (Exception) { return false; }
    }

    internal static void ApplyProxy(HttpWebRequest request)
    {
        string address = EnvironmentProxy();
        var target = request.RequestUri;
        if (address == null || (request.Proxy != null && !request.Proxy.IsBypassed(target))) return;
        foreach (string entry in (Environment.GetEnvironmentVariable("NO_PROXY") ?? "").Split(','))
        {
            string host = entry.Trim().TrimStart('.');
            if (host == "*" || target.Host.Equals(host, StringComparison.OrdinalIgnoreCase) ||
                target.Host.EndsWith("." + host, StringComparison.OrdinalIgnoreCase)) return;
        }
        Uri proxy;
        if (!Uri.TryCreate(address.Contains("://") ? address : "http://" + address, UriKind.Absolute, out proxy) ||
            proxy.Scheme != Uri.UriSchemeHttp)
            throw new IOException("请在 Windows 中设置系统代理，或配置 HTTP 代理。");
        var configured = new WebProxy(new UriBuilder(proxy.Scheme, proxy.Host, proxy.Port).Uri);
        if (proxy.UserInfo.Length > 0)
        {
            string[] auth = proxy.UserInfo.Split(new[] { ':' }, 2);
            configured.Credentials = new NetworkCredential(Uri.UnescapeDataString(auth[0]),
                auth.Length == 2 ? Uri.UnescapeDataString(auth[1]) : "");
        }
        request.Proxy = configured;
    }

    private static HttpWebRequest Request(string url, string accept, int timeout, bool bypass)
    {
        var request = (HttpWebRequest)WebRequest.Create(url);
        if (bypass) request.Proxy = null;
        else ApplyProxy(request);
        request.Accept = accept;
        request.UserAgent = "SGSOL-Apk-Injector/" + CurrentVersion.ToString(3);
        request.Headers[HttpRequestHeader.CacheControl] = "no-cache";
        request.Timeout = timeout;
        request.ReadWriteTimeout = 15000;
        request.AllowAutoRedirect = false;
        return request;
    }

    private static void ReadResponse(HttpWebRequest request, CancellationToken stop, Action<HttpWebResponse> read)
    {
        try
        {
            stop.ThrowIfCancellationRequested();
            using (stop.Register(request.Abort))
            using (var reply = (HttpWebResponse)request.GetResponse())
                read(reply);
        }
        catch (WebException ex)
        {
            if (ex.Response != null) ex.Response.Dispose();
            throw new IOException("GitHub 请求失败。", ex);
        }
        catch (ObjectDisposedException ex)
        {
            if (!stop.IsCancellationRequested) throw;
            throw new IOException("GitHub 下载超时或已取消。", ex);
        }
        catch (OperationCanceledException ex) { throw new IOException("GitHub 下载超时或已取消。", ex); }
    }

    // Give a healthy path a head start. Neither an open connection nor an
    // invalid response wins. Release the cancellation source after losers exit.
    private static T First<T>(List<Func<CancellationToken, T>> routes, int delay, int budget, bool drainFiles = false)
    {
        // PAC and DNS may block before HttpWebRequest has a timeout or an
        // Abort handler. Bound the whole phase, including the last worker.
        var clock = Stopwatch.StartNew();
        var stop = new CancellationTokenSource();
        var pending = new List<Task<T>>();
        IOException last = null;
        int next = 0;
        try
        {
            while (next < routes.Count || pending.Count != 0)
            {
                int remaining = budget - (int)clock.ElapsedMilliseconds;
                if (remaining <= 0) throw new IOException("下载线路等待超时。", last);
                if (next < routes.Count)
                {
                    var job = routes[next++];
                    pending.Add(Task.Factory.StartNew(() => job(stop.Token), stop.Token, TaskCreationOptions.LongRunning, TaskScheduler.Default));
                }
                int i = Task.WaitAny(pending.ToArray(), next < routes.Count ? Math.Min(delay, remaining) : remaining);
                if (i < 0) continue;
                Task<T> done = pending[i];
                pending.RemoveAt(i);
                try { return done.GetAwaiter().GetResult(); }
                catch (IOException ex) { last = ex; }
                catch (OperationCanceledException ex) { last = new IOException("下载超时。", ex); }
            }
            throw new IOException("所有下载线路均未返回有效文件。", last);
        }
        finally
        {
            stop.Cancel();
            if (pending.Count == 0) stop.Dispose();
            else
            {
                var cleanup = Task.Factory.ContinueWhenAll(pending.ToArray(), tasks => {
                    foreach (var task in tasks) if (task.IsFaulted) GC.KeepAlive(task.Exception);
                    stop.Dispose();
                }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                // Allow aborted transfers to close their handles before the
                // installer removes its staging directory or exits.
                if (drainFiles) cleanup.Wait(750);
            }
        }
    }

    private static bool[] Modes(bool direct)
    {
        return direct ? new[] { true } : new[] { false, true };
    }

    internal delegate ProgramUpdate ReadInfo(string url, string accept, int timeout, bool bypass, CancellationToken stop);

    internal static ProgramUpdate Check()
    {
        return Check(Direct(Manifest, Contents, Latest), ReadRelease);
    }

    // Third parties may carry publisher-signed manifests only.
    internal static ProgramUpdate Check(bool direct, ReadInfo read)
    {
        var jobs = new List<Func<CancellationToken, ProgramUpdate>>();
        foreach (string url in new[] { Contents, Manifest, Latest })
            foreach (bool bypass in Modes(direct))
                jobs.Add(stop => read(url, url == Contents ? "application/vnd.github.raw+json" :
                    url == Latest ? "application/vnd.github+json" : "application/json", 10000, bypass, stop));
        foreach (string root in Mirrors)
            foreach (bool bypass in Modes(direct))
                jobs.Add(stop => read(root + SignedFile, "application/json", 5500, bypass, stop));
        return First(jobs, 200, 13000);
    }

    internal static ProgramUpdate ParseSigned(string envelope, Version installed)
    {
        try
        {
            var parser = new JavaScriptSerializer { MaxJsonLength = 16384, RecursionLimit = 4 };
            var record = parser.DeserializeObject(envelope) as Dictionary<string, object>;
            object body, proof;
            if (record == null || !record.TryGetValue("payload", out body) || !(body is string) ||
                !record.TryGetValue("signature", out proof) || !(proof is string))
                throw new IOException("加速节点未返回签名清单。");
            byte[] message = Encoding.UTF8.GetBytes("SGSOL-INJECTOR-1:" + (string)body);
            using (var key = RSA.Create())
            {
                key.ImportParameters(new RSAParameters {
                    Modulus = Convert.FromBase64String(Publisher), Exponent = new byte[] { 1, 0, 1 }
                });
                if (!key.VerifyData(message, Convert.FromBase64String((string)proof),
                        HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
                    throw new IOException("程序更新清单未通过发布者签名校验。");
            }
            return Parse((string)body, installed);
        }
        catch (FormatException ex) { throw new IOException("清单签名格式有误。", ex); }
        catch (CryptographicException ex) { throw new IOException("清单验签失败。", ex); }
        catch (ArgumentException ex) { throw new IOException("签名清单格式有误。", ex); }
        catch (InvalidOperationException ex) { throw new IOException("签名清单格式有误。", ex); }
    }

    private static ProgramUpdate ReadRelease(string url, string accept, int timeout, bool bypass, CancellationToken stop)
    {
        var request = Request(url, accept, timeout, bypass);
        string json = null;
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop))
        {
            deadline.CancelAfter(timeout);
            ReadResponse(request, deadline.Token, reply =>
            {
                if (reply.StatusCode != HttpStatusCode.OK || reply.ContentLength > MaxReleaseJson)
                    throw new IOException("GitHub 发布信息异常。");
                using (var reader = new StreamReader(reply.GetResponseStream()))
                {
                    var data = new char[MaxReleaseJson + 1];
                    int count = reader.ReadBlock(data, 0, data.Length);
                    if (count == data.Length) throw new IOException("GitHub 发布信息超过大小限制。");
                    json = new string(data, 0, count);
                }
            });
        }
        try { return url == Contents || url == Manifest || url == Latest || url.StartsWith(Api + "releases/tags/", StringComparison.Ordinal)
                ? Parse(json, CurrentVersion) : ParseSigned(json, CurrentVersion); }
        catch (ArgumentException ex) { throw new IOException("GitHub 发布信息格式无效。", ex); }
        catch (InvalidOperationException ex) { throw new IOException("GitHub 发布信息格式无效。", ex); }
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
                    long id;
                    string api = asset.TryGetValue("id", out value) &&
                        long.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture),
                            NumberStyles.None, CultureInfo.InvariantCulture, out id) && id > 0
                        ? Api + "releases/assets/" + id.ToString(CultureInfo.InvariantCulture) : null;
                    if (hash.Success)
                        return new ProgramUpdate(newer, url, hash.Groups[1].Value, bytes, api);
                }
                break;
            }
        throw new IOException("GitHub 发布缺少可校验的 Windows x64 更新包。");
    }

    private string TagApi { get { return Api + "releases/tags/v" + Version.ToString(3); } }

    private string AssetEndpoint(bool direct, ReadInfo read)
    {
        if (assetApi != null) return assetApi;
        // The static manifest is built before the ZIP is uploaded, so it has
        // no asset ID. The tag lookup may add a route but never change the proof.
        try
        {
            var jobs = new List<Func<CancellationToken, string>>();
            foreach (bool bypass in Modes(direct))
                jobs.Add(stop => {
                    var tag = read(TagApi, "application/vnd.github+json", 3500, bypass, stop);
                    if (tag == null || tag.assetApi == null || tag.assetUrl != assetUrl || tag.archiveSize != archiveSize ||
                        !string.Equals(tag.sha256, sha256, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("发布信息与更新清单不符。");
                    return tag.assetApi;
                });
            return First(jobs, 250, 4500);
        }
        catch (IOException) { }
        return null;
    }

    internal bool AllowedRedirect(string location)
    {
        if (location == assetUrl) return true;
        Uri next;
        return Uri.TryCreate(location, UriKind.Absolute, out next) && next.Scheme == Uri.UriSchemeHttps &&
            next.IsDefaultPort && next.UserInfo.Length == 0 &&
            (next.Host == "release-assets.githubusercontent.com" || next.Host == "objects.githubusercontent.com");
    }

    // Never turn a redirect, a signed URL or metadata returned by a public
    // node into another candidate. Only the fixed release URL may be prefixed.
    private void Transfer(string url, long first, long last, Stream output, bool bypass, CancellationToken cancel)
    {
        bool partial = first != 0 || last != archiveSize - 1;
        int timeout = url == assetUrl ? 15000 : 5000;
        for (int hop = 0; ; hop++)
        {
            var request = Request(url, "application/octet-stream", timeout, bypass);
            request.Headers[HttpRequestHeader.AcceptEncoding] = "identity";
            if (partial)
            {
                request.AddRange(first, last);
                // The framework normally queues all but two connections per group.
                request.ConnectionGroupName = "sgsol-update-" + first;
            }
            string location = null;
            ReadResponse(request, cancel, reply =>
            {
                int code = (int)reply.StatusCode;
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)
                {
                    location = reply.Headers[HttpResponseHeader.Location];
                    if (hop >= 3 || !AllowedRedirect(location)) throw new IOException("更新包下载地址跳转异常。");
                    return;
                }
                using (var stream = reply.GetResponseStream())
                    CopyArchive(stream, output, first, last, code, reply.ContentLength,
                        reply.Headers[HttpResponseHeader.ContentRange], reply.ContentEncoding);
            });
            if (location == null) return;
            url = location;
        }
    }

    internal void CopyArchive(Stream input, Stream output, long first, long last, int status,
        long length, string range, string encoding)
    {
        long remaining = last - first + 1;
        bool partial = remaining != archiveSize;
        if (status != (partial ? 206 : 200) || (length >= 0 && length != remaining) ||
            (!string.IsNullOrEmpty(encoding) && !string.Equals(encoding, "identity", StringComparison.OrdinalIgnoreCase)) ||
            (partial && range != "bytes " + first + "-" + last + "/" + archiveSize))
            throw new IOException("更新包下载范围或长度异常。");
        var buffer = new byte[64 * 1024];
        int count;
        while ((count = input.Read(buffer, 0, buffer.Length)) != 0)
        {
            if (count > remaining) throw new IOException("下载的更新包超过发布大小。");
            output.Write(buffer, 0, count);
            remaining -= count;
        }
        if (remaining != 0) throw new IOException("更新包下载不完整。");
    }

    internal delegate void TransferPart(string url, long first, long last, Stream output, bool bypass, CancellationToken stop);

    private static void DiscardPart(string path)
    {
        try { File.Delete(path); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private void DownloadFrom(string destination, string url, int streams, TransferPart transfer, bool bypass, CancellationToken cancel)
    {
        using (var stop = CancellationTokenSource.CreateLinkedTokenSource(cancel))
        {
            stop.CancelAfter(url == assetUrl ? 300000 : 90000);
            cancel.ThrowIfCancellationRequested();
            using (var file = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.Delete))
            {
                cancel.ThrowIfCancellationRequested();
                file.SetLength(archiveSize);
            }
            try
            {
                Parallel.For(0, streams, i =>
                {
                    long first = archiveSize * i / streams, last = archiveSize * (i + 1) / streams - 1;
                    try
                    {
                        using (var part = new FileStream(destination, FileMode.Open, FileAccess.Write, FileShare.Write | FileShare.Delete))
                        {
                            part.Position = first;
                            transfer(url, first, last, part, bypass, stop.Token);
                        }
                    }
                    catch { stop.Cancel(); throw; }
                });
            }
            catch (AggregateException ex)
            {
                ex.Handle(e => e is IOException || e is OperationCanceledException || e is ObjectDisposedException);
                throw new IOException("GitHub 更新包下载失败。", ex);
            }
        }
        using (var file = new FileStream(destination, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete)) Verify(file);
    }

    internal void Download(string destination, bool direct, ReadInfo read, TransferPart transfer)
    {
        var urls = new List<string>();
        string api = AssetEndpoint(direct, read);
        if (api != null) urls.Add(api);
        urls.Add(Monlor + assetUrl);
        urls.Add(Proxy + assetUrl);
        urls.Add(Relay + assetUrl);
        urls.Add(Fast + assetUrl);
        urls.Add(assetUrl);
        var jobs = new List<Func<CancellationToken, bool>>();
        var gate = new object();
        bool published = false;
        int splitting = 0;
        foreach (string url in urls)
            foreach (bool bypass in Modes(direct))
                jobs.Add(stop => {
                    // Parallel candidates must never write to the same file.
                    string path = destination + "." + Guid.NewGuid().ToString("N") + ".part";
                    // Mark losing files for deletion even if an OS proxy
                    // lookup is still blocking when the process exits.
                    using (stop.Register(() => DiscardPart(path)))
                    try
                    {
                        bool complete = false;
                        if (bypass && archiveSize >= RangeThreshold && Interlocked.CompareExchange(ref splitting, 1, 0) == 0)
                        {
                            try { DownloadFrom(path, url, Parts, transfer, bypass, stop); complete = true; }
                            catch (IOException) { } // Retry the same host as one full GET.
                            finally { Interlocked.Exchange(ref splitting, 0); }
                        }
                        if (!complete) DownloadFrom(path, url, 1, transfer, bypass, stop);
                        lock (gate)
                        {
                            stop.ThrowIfCancellationRequested();
                            if (!published)
                            {
                                if (File.Exists(destination)) File.Replace(path, destination, null);
                                else File.Move(path, destination);
                                published = true;
                            }
                        }
                        return true;
                    }
                    finally { DiscardPart(path); }
                });
        // Include time for the final GitHub URL to fall back from four
        // ranges to one full stream (each can take up to five minutes).
        First(jobs, 1800, 620000, true);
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
            Download(zip, Direct(assetUrl, assetApi ?? TagApi, Fast + assetUrl, Proxy + assetUrl, Monlor + assetUrl, Relay + assetUrl), ReadRelease, Transfer);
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

    private void Verify(Stream file)
    {
        using (var hash = SHA256.Create())
            if (file.Length != archiveSize ||
                !string.Equals(BitConverter.ToString(hash.ComputeHash(file)).Replace("-", ""),
                    sha256, StringComparison.OrdinalIgnoreCase))
                throw new IOException("更新包 SHA-256 或长度与 GitHub 发布信息不一致。");
    }

    internal void Unpack(string zip, string destination)
    {
        using (var file = File.OpenRead(zip))
        {
            Verify(file);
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
