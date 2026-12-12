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

    public static void Main()
    {
        new Random(3).NextBytes(Data);
        var release = Release(Data);
        var asset = Release(Data, 123);
        var urls = new List<string>();
        Func<string, string, int, ProgramUpdate> fail = (url, accept, timeout) =>
        {
            urls.Add(url);
            if (url == Api + "releases/latest") return asset;
            throw new IOException();
        };
        Assert(ProgramUpdate.Check(true, fail) == asset);
        Assert(urls.SequenceEqual(new[] { Api + "contents/release/injector-update.json?ref=main", Raw, Api + "releases/latest" }));
        urls.Clear();
        Assert(ProgramUpdate.Check(false, fail) == asset);
        Assert(urls.SequenceEqual(new[] { Raw, Api + "releases/latest" }));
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
            release.Download(path, true, (url, accept, timeout) =>
            {
                Assert(url == Api + "releases/tags/v1.2.3");
                return asset;
            }, (url, first, last, output, stop) =>
            {
                Assert(url == Api + "releases/assets/123");
                lock (urls) urls.Add(first + "-" + last);
                Serve(url, first, last, output, stop);
            });
            Assert(urls.Count == 4 && Enumerable.Range(0, 4).All(i =>
                urls.Contains((i * Data.Length / 4) + "-" + ((i + 1) * Data.Length / 4 - 1))));
            Assert(File.ReadAllBytes(path).SequenceEqual(Data));

            // A mismatched tag must not replace the original proof. Simulate a
            // corrupt proxy, a server ignoring Range and an unavailable node.
            var stale = Release(new byte[Data.Length], 100);
            urls.Clear();
            release.Download(path, true, (url, accept, timeout) => stale, (url, first, last, output, stop) =>
            {
                bool single = first == 0 && last == Data.Length - 1;
                lock (urls) urls.Add(url + (single ? "#whole" : "#part"));
                if (url == "https://ghfast.top/" + Url) output.Write(new byte[Data.Length], 0, (int)(last - first + 1));
                else if (!single || url != Url) throw new IOException();
                else Serve(url, first, last, output, stop);
            });
            Assert(urls.Distinct().SequenceEqual(new[] { "https://ghfast.top/" + Url, "https://gh-proxy.com/" + Url, Url }
                .SelectMany(url => new[] { url + "#part", url + "#whole" })));
            Assert(File.ReadAllBytes(path).SequenceEqual(Data));

            urls.Clear();
            release.Download(path, false, fail, (url, first, last, output, stop) =>
            {
                urls.Add(url);
                Assert(first == 0 && last == Data.Length - 1);
                Serve(url, first, last, output, stop);
            });
            Assert(urls.SequenceEqual(new[] { Url }));
            Reject(() => release.Download(path, false, fail, delegate { }));
            Release(new byte[524287], 123).Download(path, true, fail, (url, first, last, output, stop) =>
            {
                Assert(url == Api + "releases/assets/123" && first == 0 && last == 524286);
                output.Write(new byte[524287], 0, 524287);
            });
        }
        finally { File.Delete(path); }
        Console.WriteLine("ProgramUpdate checks passed: " + passed);
    }
}
