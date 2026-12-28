// Offline regression test. Compile together with injector/windows/ProgramUpdate.cs
// using the .NET Framework csc references in injector/build.ps1.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;

internal static class ProgramUpdateTest
{
    private const string Repo = "Usernametoolongmaximumis39/sgs-ol-android-toolbox";
    private const string Name = "sgs-ol-apk-injector-v1.2.3-windows-x64.zip";
    private const string Url = "https://github.com/" + Repo + "/releases/download/v1.2.3/" + Name;
    private const string Api = "https://api.github.com/repos/" + Repo + "/";
    private const string Raw = "https://raw.githubusercontent.com/" + Repo + "/main/release/injector-update.json";
    private static readonly Version Installed = new Version(1, 1, 1);
    private static readonly byte[] Data = new byte[524291];
    private static int passed;

    private static void Assert(bool test)
    {
        if (!test) throw new Exception("Assertion failed");
        Interlocked.Increment(ref passed);
    }

    private static void Reject(Action attempt)
    {
        try { attempt(); }
        catch (IOException) { Assert(true); return; }
        throw new Exception("Expected an IOException");
    }

    private static ProgramUpdate Release(byte[] data, long id = 0, string url = Url)
    {
        using (var sha = SHA256.Create())
        {
            string digest = "sha256:" + BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "");
            var file = new { name = Name, browser_download_url = url, state = "uploaded", size = data.Length, digest, id };
            var release = new { tag_name = "v1.2.3", draft = false, prerelease = false, assets = new[] { file } };
            return ProgramUpdate.Parse(new JavaScriptSerializer().Serialize(release), Installed);
        }
    }

    private static void Serve(string url, long first, long last, Stream output, CancellationToken stop)
    {
        output.Write(Data, (int)first, (int)(last - first + 1));
    }

    public static void Main(string[] args)
    {
        new Random(3).NextBytes(Data);
        var release = Release(Data);
        var asset = Release(Data, 123);
        var urls = new List<string>();
        ProgramUpdate.ReadInfo fail = (url, accept, timeout, bypass, stop) =>
        {
            lock (urls) urls.Add(url + (bypass ? "" : "#proxy"));
            if (url == Api + "releases/latest") return asset;
            throw new IOException();
        };
        Assert(ProgramUpdate.Check(true, fail) == asset);
        Assert(urls.SequenceEqual(new[] { Api + "contents/release/injector-update.json?ref=main", Raw, Api + "releases/latest" }));
        urls.Clear();
        Assert(ProgramUpdate.Check(false, fail) == asset);
        string contents = Api + "contents/release/injector-update.json?ref=main";
        Assert(urls.SequenceEqual(new[] { contents + "#proxy", contents, Raw + "#proxy", Raw, Api + "releases/latest#proxy" }));
        urls.Clear();
        Assert(ProgramUpdate.Check(true, (url, accept, timeout, bypass, stop) => {
            urls.Add(url);
            if (url.StartsWith("https://gh.monlor.com/") && url.EndsWith("/injector-update.signed.json")) return asset;
            throw new IOException();
        }) == asset);
        Assert(urls.Count == 7);
        Reject(() => ProgramUpdate.ParseSigned("{}", Installed));
        Reject(() => ProgramUpdate.ParseSigned("{\"payload\":\"{}\",\"signature\":\"x\"}", Installed));
        if (args.Length > 0)
        {
            string signed = File.ReadAllText(args[0]);
            var verified = ProgramUpdate.ParseSigned(signed, new Version(0, 0, 0));
            Assert(verified != null && ProgramUpdate.ParseSigned(signed, verified.Version) == null);
            Reject(() => ProgramUpdate.ParseSigned(signed.Replace("sha256:", "sha255:"), Installed));
            if (args.Length > 1)
            {
                string directory = Path.Combine(Path.GetTempPath(), "sgsol-verify-" + Guid.NewGuid().ToString("N"));
                try { verified.Unpack(args[1], directory); }
                finally { if (Directory.Exists(directory)) Directory.Delete(directory, true); }
            }
        }
        using (var cancelled = new ManualResetEventSlim())
        {
            Assert(ProgramUpdate.Check(false, (url, accept, timeout, bypass, stop) => {
                Assert(url == contents && accept == "application/vnd.github.raw+json");
                if (bypass) return asset;
                if (stop.WaitHandle.WaitOne(2000)) cancelled.Set();
                throw new IOException();
            }) == asset);
            Assert(cancelled.Wait(2000));
        }
        string previous = Environment.GetEnvironmentVariable("HTTPS_PROXY");
        try
        {
            Environment.SetEnvironmentVariable("HTTPS_PROXY", "http://localhost:8080");
            Assert(!ProgramUpdate.Direct(Url));
            Assert(!ProgramUpdate.DirectScriptDownloads());
        }
        finally { Environment.SetEnvironmentVariable("HTTPS_PROXY", previous); }
        Reject(() => Release(Data, 123, Url + "?query"));
        Assert(release.AllowedRedirect(Url));
        Assert(release.AllowedRedirect("https://release-assets.githubusercontent.com/asset?sig=1"));
        Assert(release.AllowedRedirect("https://objects.githubusercontent.com/asset"));
        foreach (string target in new[] { "http://objects.githubusercontent.com/", Url + "?query",
            "https://objects.githubusercontent.com:8033/", "https://objects.githubusercontent.com.example.org/",
            "https://user@release-assets.githubusercontent.com/", "https://ghfast.top/" + Url })
            Assert(!release.AllowedRedirect(target));

        var range = "bytes 0-1/" + Data.Length;
        Action<int, int, int, string, string> part = (count, status, size, header, encoding) =>
            release.CopyArchive(new MemoryStream(new byte[count]), Stream.Null, 0, 1, status, size, header, encoding);
        part(2, 206, -1, range, null);
        Reject(() => part(2, 200, 2, range, null));
        Reject(() => part(2, 206, 2, "bytes 1-2/524291", "identity"));
        Reject(() => part(2, 206, 2, range, "gzip"));
        Reject(() => part(2, 206, 3, range, null));
        Reject(() => part(1, 206, -1, range, null));
        Reject(() => part(3, 206, -1, range, null));

        string path = Path.GetTempFileName();
        try
        {
            urls.Clear();
            release.Download(path, true, (url, accept, timeout, direct, cancel) =>
            {
                Assert(url == Api + "releases/tags/v1.2.3");
                return asset;
            }, (url, first, last, output, bypass, stop) =>
            {
                Assert(url == Api + "releases/assets/123");
                lock (urls) urls.Add(first + "-" + last);
                Serve(url, first, last, output, stop);
            });
            Assert(urls.Count == 4 && Enumerable.Range(0, 4).All(i =>
                urls.Contains((i * Data.Length / 4) + "-" + ((i + 1) * Data.Length / 4 - 1))));
            Assert(File.ReadAllBytes(path).SequenceEqual(Data));

            // An optional tag lookup can stall inside a system proxy resolver,
            // before the request is able to register a cancellation handler.
            using (var startedDownload = new ManualResetEventSlim())
            using (var lookupReturned = new ManualResetEventSlim())
            {
                bool stopped = false;
                release.Download(path, true, (url, accept, timeout, bypass, stop) =>
                {
                    if (!startedDownload.Wait(9000)) throw new Exception("Tag lookup blocked every download");
                    stopped = stop.IsCancellationRequested;
                    lookupReturned.Set();
                    return asset;
                }, (url, first, last, output, bypass, stop) =>
                {
                    Assert(url == "https://gh.monlor.com/" + Url);
                    startedDownload.Set();
                    Serve(url, first, last, output, stop);
                });
                Assert(lookupReturned.Wait(2000) && stopped);
                Assert(File.ReadAllBytes(path).SequenceEqual(Data));
            }

            // A mismatched tag must not replace the original proof. Simulate a
            // corrupt proxy, a server ignoring Range and an unavailable node.
            var stale = Release(new byte[Data.Length], 100);
            urls.Clear();
            release.Download(path, true, (url, accept, timeout, direct, cancel) => stale, (url, first, last, output, bypass, stop) =>
            {
                bool single = first == 0 && last == Data.Length - 1;
                lock (urls) urls.Add(url + (single ? "#whole" : "#part"));
                if (url == "https://gh.monlor.com/" + Url) output.Write(new byte[Data.Length], 0, (int)(last - first + 1));
                else if (!single || url != Url) throw new IOException();
                else Serve(url, first, last, output, stop);
            });
            Assert(urls.Distinct().SequenceEqual(new[] { "https://gh.monlor.com/" + Url, "https://gh-proxy.com/" + Url, "https://ghproxy.net/" + Url, "https://ghfast.top/" + Url, Url }
                .SelectMany(url => new[] { url + "#part", url + "#whole" })));
            Assert(File.ReadAllBytes(path).SequenceEqual(Data));

            urls.Clear();
            release.Download(path, false, fail, (url, first, last, output, bypass, stop) =>
            {
                lock (urls) urls.Add(url + (bypass ? "" : "#proxy"));
                if (bypass || url != Url) throw new IOException();
                Assert(first == 0 && last == Data.Length - 1);
                Serve(url, first, last, output, stop);
            });
            Assert(urls.Distinct().SequenceEqual(new[] { Api + "releases/tags/v1.2.3#proxy", Api + "releases/tags/v1.2.3",
                "https://gh.monlor.com/" + Url + "#proxy", "https://gh.monlor.com/" + Url,
                "https://gh-proxy.com/" + Url + "#proxy", "https://gh-proxy.com/" + Url,
                "https://ghproxy.net/" + Url + "#proxy", "https://ghproxy.net/" + Url,
                "https://ghfast.top/" + Url + "#proxy", "https://ghfast.top/" + Url, Url + "#proxy" }));
            using (var cancelled = new ManualResetEventSlim())
            {
                asset.Download(path, false, fail, (url, first, last, output, bypass, stop) => {
                    Assert(url == Api + "releases/assets/123");
                    if (!bypass)
                    {
                        if (stop.WaitHandle.WaitOne(5000))
                        {
                            Thread.Sleep(120); // Simulate a socket unwinding after Abort.
                            cancelled.Set();
                        }
                        throw new IOException();
                    }
                    Serve(url, first, last, output, stop);
                });
                Assert(cancelled.IsSet);
                Assert(Directory.GetFiles(Path.GetDirectoryName(path), Path.GetFileName(path) + ".*.part").Length == 0);
            }
            Assert(File.ReadAllBytes(path).SequenceEqual(Data));
            Reject(() => release.Download(path, false, fail, delegate { }));
            Assert(File.ReadAllBytes(path).SequenceEqual(Data));
            Release(new byte[524287], 123).Download(path, true, fail, (url, first, last, output, bypass, stop) =>
            {
                Assert(url == Api + "releases/assets/123" && first == 0 && last == 524286);
                output.Write(new byte[524287], 0, 524287);
            });
        }
        finally { File.Delete(path); }
        Console.WriteLine("ProgramUpdate checks passed: " + passed);
    }
}
