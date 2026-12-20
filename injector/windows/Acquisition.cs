using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32;

internal static partial class Acquisition {
    internal const string Official="com.gameabc.sgspad", Channel="com.sanguosha.sgsolly.m4399", Xiaomi="com.sanguosha.sgsolaxiaomi.mi", UC="com.sanguosha.sgsolauc.uc";
    static bool ValidPackage(string pkg) {
        return pkg != null && Regex.IsMatch(pkg, @"\A[A-Za-z][A-Za-z0-9_]*(?:[.][A-Za-z][A-Za-z0-9_]*)+\z");
    }
    internal static string ChannelName(string pkg) {
        return pkg==Official?"官服":pkg==Channel?"4399":pkg==Xiaomi?"小米":pkg==UC?"九游":
            pkg=="com.sgspad.nearme.gamecenter"?"OPPO":
            pkg=="com.tencent.tmgp.sgspad.yyb"?"应用宝":
            pkg=="com.yoka.sgsol.honor"?"荣耀":
            pkg=="com.gameabc.sgspad.huawei"?"华为":
            pkg=="com.yoka.sgsol.vivo"?"vivo":pkg;
    }
    const string Cdn="https://oldownload.sanguosha.com/download/";

    static void Require(bool v,string msg){if(!v)throw new IOException(msg);}
    internal static string Run(string exe,string args,int seconds,bool allowFailure=false){
        using(var p=new Process {StartInfo=new ProcessStartInfo(exe,args){UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8}}){
            p.Start();var stdout=p.StandardOutput.ReadToEndAsync();var stderr=p.StandardError.ReadToEndAsync();
            if(!p.WaitForExit(seconds*1000)){try{p.Kill();p.WaitForExit();}catch(InvalidOperationException){}throw new IOException("设备命令超时，请检查调试连接。");}
            string output=stdout.GetAwaiter().GetResult();string detail=stderr.GetAwaiter().GetResult();
            if(p.ExitCode!=0 && !allowFailure)throw new IOException("设备操作失败。"+(detail+output).Trim());
            return output;
        }
    }
    static IEnumerable<string> MuMuManagers(){
        var paths=new List<string>();
        foreach(var path in new[]{Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)})
            paths.Add(Path.Combine(path,@"Netease\MuMu\nx_main\MuMuManager.exe"));
        foreach(string name in new[]{"MuMuNxMain","MuMuPlayer","MuMuManager","MuMuMultiPlayer"}){
            foreach(var p in Process.GetProcessesByName(name)) using(p)try{
                var dir=Path.GetDirectoryName(p.MainModule.FileName);paths.Add(Path.Combine(dir,"MuMuManager.exe"));
                paths.Add(Path.Combine(dir,@"..\nx_main\MuMuManager.exe"));
            } catch(System.ComponentModel.Win32Exception){} catch(InvalidOperationException){}
        }
        foreach(var hive in new[]{Registry.LocalMachine,Registry.CurrentUser})foreach(string branch in new[]{
            @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",@"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"}){
            using(var root=hive.OpenSubKey(branch)){if(root==null)continue;
                foreach(var key in root.GetSubKeyNames()) if(key.IndexOf("MuMu",StringComparison.OrdinalIgnoreCase)>=0)
                    using(var app=root.OpenSubKey(key)){string loc=app==null?null:app.GetValue("InstallLocation") as string;
                        if(!String.IsNullOrEmpty(loc))paths.Add(Path.Combine(loc,@"nx_main\MuMuManager.exe"));}
            }
        }
        return paths.Where(File.Exists).Select(Path.GetFullPath).Distinct(StringComparer.OrdinalIgnoreCase);
    }
    static string Adb {
        get {
            string f=Path.Combine(Modifier.Home,@"platform-tools\adb.exe");
            Require(File.Exists(f),"请从 Android 官网下载 Platform-Tools，将 platform-tools 文件夹放在修改器旁边。");
            return f;
        }
    }
    static string Cmd(string args,int timeout){return Run(Adb,args,timeout);}
    static bool SerialOk(string s){return s!=null && Regex.IsMatch(s,@"\A[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,180}\z");}
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer{MaxJsonLength=1024*1024,RecursionLimit=20};
    static bool LocalTransport(string s){return s.StartsWith("127.0.0.1:",StringComparison.Ordinal)||s.StartsWith("emulator-",StringComparison.Ordinal);}
    static string Boot(string serial){
        try{string id=Run(Adb,"-s "+Modifier.Quote(serial)+" shell cat /proc/sys/kernel/random/boot_id",3,true).Trim();
            return Regex.IsMatch(id,@"\A[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\z")?id:null;
        }catch(IOException){return null;}
    }
    static void MuMuPorts(object obj,Dictionary<int,string> ports){
        var d=obj as Dictionary<string,object>;if(d==null)return;
        if(d.ContainsKey("adb_port")){
            int port; object ready,ip;
            if(d.TryGetValue("is_android_started",out ready) && String.Equals(Convert.ToString(ready),"True",StringComparison.OrdinalIgnoreCase)
                && d.TryGetValue("adb_host_ip",out ip) && (Convert.ToString(ip)=="127.0.0.1" || Convert.ToString(ip)=="localhost")
                && int.TryParse(Convert.ToString(d["adb_port"]),out port) && port>0 && port<=65535)
                ports[port]="MuMu "+(d.ContainsKey("name")?Convert.ToString(d["name"]):"模拟器");
        }else foreach(object child in d.Values)MuMuPorts(child,ports);
    }
    static Dictionary<string,string> Devices(Action<string> log){
        var known=new Dictionary<string,string>();string rows=Cmd("devices -l",12);
        foreach(string row in rows.Split('\n')){
            var m=Regex.Match(row.Trim(),@"^(\S+)\s+(device|offline|unauthorized)(?:\s+(.*))?$");
            if(!m.Success||!SerialOk(m.Groups[1].Value))continue;
            string serial=m.Groups[1].Value,state=m.Groups[2].Value;
            if(state!="device"){if(log!=null)log(serial+(state=="unauthorized"?" 未授权，请在设备上确认 USB 调试。":" 离线，请重新连接。"));continue;}
            var model=Regex.Match(m.Groups[3].Value,@"(?:^|\s)model:(\S+)");
            known[serial]=model.Success?model.Groups[1].Value:"安卓设备";
        }return known;
    }

    internal static string OnlyApk(string raw){
        var lines=raw.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
        Require(lines.Length==1 && lines[0].StartsWith("package:",StringComparison.Ordinal),"设备中是拆分包或未安装完整游戏，无法作为独立 APK 拉取。");
        var path=lines[0].Substring(8);
        Require(Regex.IsMatch(path,@"\A/(?:data/app/|mnt/expand/[A-Za-z0-9-]+/app/)[A-Za-z0-9_~+=./-]+\.apk\z") &&
            !path.Split('/').Contains(".."),"安卓返回的安装包路径无效。");return path;
    }
    internal static void Pull(string serial,string pkg,string dest,Action<string> log){
        Require(SerialOk(serial) && ValidPackage(pkg),"设备或渠道参数无效。");
        Require(Devices(log).ContainsKey(serial),"设备未连接或未授权，请在设备上确认调试授权。");
        string remote=OnlyApk(Cmd("-s "+Modifier.Quote(serial)+" shell pm path "+pkg,10));
        Acquire(dest,pkg,log,delegate(string temp){
            log("正在从 "+serial+" 拉取已安装的游戏原包…");
            Cmd("-s "+Modifier.Quote(serial)+" pull "+Modifier.Quote(remote)+" "+Modifier.Quote(temp),900);
        });
    }
    static HttpWebResponse Connect(string url,bool bypass){
        var r=(HttpWebRequest)WebRequest.Create(url); r.AllowAutoRedirect=false;r.Timeout=18000;r.ReadWriteTimeout=30000;
        if(bypass)r.Proxy=null;else ProgramUpdate.ApplyProxy(r);
        r.UserAgent="SgsOlToolbox-APK/2";r.Headers[HttpRequestHeader.CacheControl]="no-cache"; r.AutomaticDecompression=DecompressionMethods.None;
        HttpWebResponse response;
        try{response=(HttpWebResponse)r.GetResponse();}
        catch(WebException e){if(e.Response!=null)e.Response.Dispose();throw new IOException("官网连接失败。",e);}
        if(response.StatusCode!=HttpStatusCode.OK){response.Dispose();throw new IOException("官网返回异常状态。");}
        return response;
    }
    static HttpWebResponse Web(string url,bool bypass){
        if(bypass)return Connect(url,true);
        // Wait for headers only. A stuck PAC resolver may run before the
        // request timeout starts. Never read the APK on two paths at once.
        var opening=Task.Factory.StartNew(()=>Connect(url,false),System.Threading.CancellationToken.None,
            TaskCreationOptions.LongRunning,TaskScheduler.Default);
        if(Task.WaitAny(new Task[]{opening},10000)>=0)return opening.GetAwaiter().GetResult();
        opening.ContinueWith(t=>{
            if(t.IsFaulted)GC.KeepAlive(t.Exception);
            else if(t.Status==TaskStatus.RanToCompletion)t.Result.Dispose();
        },TaskScheduler.Default);
        throw new IOException("官网代理连接超时。");
    }
    internal static string OfficialVersion(string json){
        var root=Json.DeserializeObject(json) as Dictionary<string,object>;
        var ol=root!=null && root.ContainsKey("ol")?root["ol"] as Dictionary<string,object>:null;
        var rows=ol!=null && ol.ContainsKey("mobile")?ol["mobile"] as object[]:null;
        if(rows!=null)foreach(var item in rows){var d=item as Dictionary<string,object>;
            if(d!=null && d.ContainsKey("channel") && d.ContainsKey("type") && d.ContainsKey("version") &&
                Equals(d["channel"],"g") && Equals(d["type"],"android")){
                string v=d["version"] as string;if(v!=null && Regex.IsMatch(v,@"\A[0-9]{1,4}(?:\.[0-9]{1,4}){1,4}\z"))return v;
            }}
        throw new IOException("官网下载清单中没有官服安卓版。");
    }
    static string ReadOfficialVersion(string url,bool bypass){
        using(var r=Web(url,bypass))using(var input=r.GetResponseStream())using(var ms=new MemoryStream()){
            byte[] b=new byte[4096];int n;while((n=input.Read(b,0,b.Length))>0){Require(ms.Length+n<=65536,"官网清单过大");ms.Write(b,0,n);}
            try{return OfficialVersion(Encoding.UTF8.GetString(ms.ToArray()));}
            catch(ArgumentException e){throw new IOException("官网清单格式无效。",e);}
            catch(InvalidOperationException e){throw new IOException("官网清单格式无效。",e);}
        }
    }
    // Game files stay on the publisher's own CDN. Never race duplicate multi-GB APKs.
    internal static T OfficialRoute<T>(string url,Action<string> log,Func<bool,T> attempt){
        if(ProgramUpdate.Direct(url))return attempt(true);
        try{return attempt(false);}
        catch(IOException){log("官网连接或文件校验失败，正在尝试直连…");return attempt(true);}
    }
    internal static void OfficialDownload(string dest,Action<string> log){
        Require(!File.Exists(dest),"输出文件已存在，请另选文件名。");
        string config=Cdn+"config.json?t="+DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        string v=OfficialRoute(config,log,bypass=>ReadOfficialVersion(config,bypass));
        string url=Cdn+"g/yoka.game_g_android_"+v+".apk";log("官网下载　v"+v+"　"+url);
        OfficialRoute(url,log,bypass=>{
            Acquire(dest,Official,log,delegate(string temp){
                using(var r=Web(url,bypass))using(var input=r.GetResponseStream())using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                    long size=r.ContentLength,limit=4294967295L;Require(size<=limit && size!=0,"官网返回的安装包大小无效。");
                    var buf=new byte[256*1024];int count;long total=0,next=0;
                    while((count=input.Read(buf,0,buf.Length))>0){total+=count;Require(total<=limit,"下载超过安装包大小限制。");
                        output.Write(buf,0,count);if(total>=next){log("已下载 "+total/1048576+" MiB"+(size>0?" / "+size/1048576+" MiB":""));next=total+64*1048576;}}
                    Require(total>0 && (size<0 || total==size),"官网下载中断，安装包不完整。");
                }
            });
            return true;
        });
    }
    static void Acquire(string dest,string pkg,Action<string> log,Action<string> transfer){
        dest=Path.GetFullPath(dest);Require(!File.Exists(dest),"输出文件已存在，请另选文件名。");
        string temp=Path.Combine(Path.GetDirectoryName(dest),".sgsol-"+Guid.NewGuid().ToString("N")+".part");
        try{transfer(temp);log("正在验证下载文件的渠道和发行证书…");Modifier.Engine("stock",temp,pkg,null,log);
            File.Move(temp,dest);log("已保存原包　"+dest);}
        finally{if(File.Exists(temp))File.Delete(temp);}
    }
}

internal static partial class Acquisition
{
    internal sealed class Device
    {
        public string Serial, Package, Label, Transport;

        public override string ToString()
        {
            return string.Format("[{0}] {1}  ·  {2}  ·  {3}",
                Transport ?? "设备", Label, ChannelName(Package), Serial);
        }
    }

    internal sealed class ConnectedDevice
    {
        public string Serial, State, Model, Transport, RawLine;
    }

    internal static bool HasAdb(out string path)
    {
        path = Path.Combine(Modifier.Home, @"platform-tools\adb.exe");
        return File.Exists(path);
    }

    private static bool ValidPort(int port)
    {
        return port >= 1 && port <= 65535;
    }

    private static bool TryPort(string value, out int port)
    {
        return int.TryParse(value, System.Globalization.NumberStyles.None,
            System.Globalization.CultureInfo.InvariantCulture, out port) && ValidPort(port);
    }

    internal static string ClassifyTransport(string serial)
    {
        serial = serial ?? string.Empty;
        if (serial.StartsWith("127.0.0.1:", StringComparison.OrdinalIgnoreCase) ||
            serial.StartsWith("localhost:", StringComparison.OrdinalIgnoreCase) ||
            serial.StartsWith("emulator-", StringComparison.OrdinalIgnoreCase))
            return "模拟器";

        if (serial.IndexOf("_adb-tls-connect", StringComparison.OrdinalIgnoreCase) >= 0)
            return "无线 ADB";

        Match endpoint = Regex.Match(serial,
            @"\A(?:(?<v4>[0-9]{1,3}(?:\.[0-9]{1,3}){3})|\[(?<v6>[^\]]+)\]):(?<port>[0-9]{1,5})\z");

        IPAddress address;
        int port;
        if (endpoint.Success && TryPort(endpoint.Groups["port"].Value, out port))
        {
            if (endpoint.Groups["v6"].Success &&
                IPAddress.TryParse(endpoint.Groups["v6"].Value, out address) &&
                address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6)
                return "无线 ADB";

            if (endpoint.Groups["v4"].Success &&
                IPAddress.TryParse(endpoint.Groups["v4"].Value, out address) &&
                address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork &&
                !IPAddress.IsLoopback(address))
                return "无线 ADB";
        }
        return "USB 真机";
    }

    internal static List<ConnectedDevice> ParseDevicesOutput(string raw)
    {
        List<ConnectedDevice> devices = new List<ConnectedDevice>();
        using (StringReader reader = new StringReader(raw ?? string.Empty))
        {
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                Match match = Regex.Match(line.Trim(),
                    @"^(\S+)\s+(device|offline|unauthorized|recovery|sideload)(?:\s+(.*))?$");
                if (!match.Success)
                    continue;

                string serial = match.Groups[1].Value;
                if (!SerialOk(serial))
                    continue;

                string transport = ClassifyTransport(serial);
                Match model = Regex.Match(match.Groups[3].Value, @"(?:^|\s)model:(\S+)");
                devices.Add(new ConnectedDevice
                {
                    Serial = serial,
                    State = match.Groups[2].Value,
                    Transport = transport,
                    Model = model.Success ? model.Groups[1].Value.Replace('_', ' ')
                        : (transport == "模拟器" ? "模拟器" : "安卓设备"),
                    RawLine = line
                });
            }
        }
        return devices;
    }

    internal static Dictionary<int, string> ParseBlueStacksPorts(string configText)
    {
        Dictionary<int, string> result = new Dictionary<int, string>();
        using (StringReader reader = new StringReader(configText ?? string.Empty))
        {
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                Match match = Regex.Match(line.Trim().TrimStart('\uFEFF'),
                    @"^bst\.instance\.(.*?)\.status\.adb_port\s*=\s*(?:""([0-9]+)""|([0-9]+))\s*$",
                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
                int port;
                if (!match.Success || !TryPort(match.Groups[2].Success
                    ? match.Groups[2].Value : match.Groups[3].Value, out port))
                    continue;

                string name = match.Groups[1].Value.Trim();
                result[port] = name.Length == 0 ? "蓝叠模拟器" : "蓝叠模拟器 (" + name + ")";
            }
        }
        return result;
    }

    private static void AddListening(Dictionary<int, string> result, HashSet<int> active,
        string label, params int[] ports)
    {
        foreach (int port in ports)
            if (active.Contains(port))
                result[port] = label;
    }

    // mumuPorts 的生产方仅传入当前正在监听或由管理器明确报告已启动的实例。
    internal static Dictionary<int, string> DetectEmulatorPorts(IEnumerable<int> activeTcpPorts,
        IDictionary<int, string> mumuPorts, IDictionary<int, string> blueStacksPorts,
        IEnumerable<string> runningProcessNames, int customPort)
    {
        HashSet<int> active = new HashSet<int>(activeTcpPorts ?? Enumerable.Empty<int>());
        HashSet<string> processes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string raw in runningProcessNames ?? Enumerable.Empty<string>())
        {
            if (string.IsNullOrWhiteSpace(raw))
                continue;
            string name = raw.Trim();
            if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                name = name.Substring(0, name.Length - 4);
            processes.Add(name);
        }

        bool ld = processes.Overlaps(new string[]
            { "dnplayer", "ldconsole", "Ld9BoxHeadless", "LdVBoxHeadless" });
        Dictionary<int, string> result = new Dictionary<int, string>();

        AddListening(result, active, "安卓模拟器", 6555, 24000, 26944, 53001, 54001);
        AddListening(result, active, "WSA (Android 子系统)", 58526);
        AddListening(result, active, "夜神模拟器", 62001, 62025, 62026, 62027, 62028, 62029);
        AddListening(result, active, "逍遥模拟器", 21503, 21513, 21523, 21533, 21543);
        AddListening(result, active, "MuMu 模拟器 6", 7555);
        AddListening(result, active, "MuMu 模拟器 12", 16384, 16416, 16448, 16480, 16512, 16544);
        AddListening(result, active, "雷电/通用模拟器", 5555, 5557, 5559, 5561, 5563, 5565, 5567, 5569);

        if (processes.Contains("HD-Player"))
            AddListening(result, active, "蓝叠模拟器", 5565, 5575, 5585, 5595);

        if (ld)
            AddListening(result, active, "雷电模拟器", 5555, 5557, 5559, 5561, 5563, 5565, 5567, 5569);

        if (blueStacksPorts != null)
            foreach (KeyValuePair<int, string> pair in blueStacksPorts)
                if (ValidPort(pair.Key) && active.Contains(pair.Key))
                    result[pair.Key] = string.IsNullOrWhiteSpace(pair.Value) ? "蓝叠模拟器" : pair.Value;

        if (mumuPorts != null)
            foreach (KeyValuePair<int, string> pair in mumuPorts)
                if (ValidPort(pair.Key))
                    result[pair.Key] = string.IsNullOrWhiteSpace(pair.Value) ? "MuMu 模拟器 12" : pair.Value;

        if (ValidPort(customPort) && !result.ContainsKey(customPort))
            result.Add(customPort, "自定义模拟器端口");

        return result;
    }

    private static T ScanProbe<T>(Func<T> operation, T fallback, string description, Action<string> emit)
    {
        try
        {
            return operation();
        }
        catch (Exception ex)
        {
            if (!(ex is System.ComponentModel.Win32Exception) &&
                !(ex is UnauthorizedAccessException) && !(ex is IOException) &&
                !(ex is System.Security.SecurityException) && !(ex is InvalidOperationException) &&
                !(ex is ArgumentException) && !(ex is FormatException))
                throw;
            emit(description + "：" + ex.Message);
            return fallback;
        }
    }

    private static HashSet<string> ScanProcessNames()
    {
        HashSet<string> names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Process process in Process.GetProcesses())
        {
            using (process)
            {
                ScanProbe<bool>(delegate
                {
                    names.Add(process.ProcessName);
                    return true;
                }, false, "读取进程名称", delegate(string ignored) { });
            }
        }
        return names;
    }

    private static void CollectMuMuInstances(object value, HashSet<int> active,
        Dictionary<int, string> result, bool started)
    {
        IDictionary<string, object> entry = value as IDictionary<string, object>;
        if (entry != null)
        {
            foreach (string flag in new string[] { "is_process_started", "is_android_started" })
            {
                object flagValue;
                if (entry.TryGetValue(flag, out flagValue))
                {
                    string flagText = Convert.ToString(flagValue);
                    started |= flagText == "1" ||
                        string.Equals(flagText, "true", StringComparison.OrdinalIgnoreCase);
                }
            }

            object portValue;
            int port;
            if (entry.TryGetValue("adb_port", out portValue) &&
                TryPort(Convert.ToString(portValue), out port) && (started || active.Contains(port)))
            {
                object nameValue;
                string name = entry.TryGetValue("name", out nameValue) ? Convert.ToString(nameValue) : "";
                result[port] = string.IsNullOrWhiteSpace(name) ? "MuMu 模拟器 12"
                    : "MuMu 模拟器 12 (" + name.Trim() + ")";
            }

            foreach (object child in entry.Values)
                CollectMuMuInstances(child, active, result, started);
            return;
        }

        IList list = value as IList;
        if (list != null)
            foreach (object child in list)
                CollectMuMuInstances(child, active, result, started);
    }

    private static Dictionary<int, string> ReadMuMuInstances(HashSet<int> active, Action<string> emit)
    {
        Dictionary<int, string> result = new Dictionary<int, string>();
        List<string> managers = new List<string>();
        ScanProbe<bool>(delegate
        {
            foreach (string manager in MuMuManagers())
                if (!string.IsNullOrWhiteSpace(manager))
                    managers.Add(manager);
            return true;
        }, false, "读取 MuMu 安装位置", emit);

        foreach (string manager in managers.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            ScanProbe<bool>(delegate
            {
                string raw = Run(manager, "info -v all", 8, false).Trim().TrimStart('\uFEFF');
                if (raw.Length > 0)
                {
                    JavaScriptSerializer parser = new JavaScriptSerializer();
                    parser.MaxJsonLength = 1024 * 1024;
                    parser.RecursionLimit = 32;
                    CollectMuMuInstances(parser.DeserializeObject(raw), active, result, false);
                }
                return true;
            }, false, "读取 MuMu 实例", emit);
        }
        return result;
    }

    private static Dictionary<int, string> ReadBlueStacksInstances(Action<string> emit)
    {
        Dictionary<int, string> result = new Dictionary<int, string>();
        string root = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        foreach (string directory in new string[] { "BlueStacks_nxt", "BlueStacks_bgp64", "BlueStacks_cn" })
        {
            string path = Path.Combine(root, directory, "bluestacks.conf");
            ScanProbe<bool>(delegate
            {
                if (File.Exists(path))
                    foreach (KeyValuePair<int, string> pair in ParseBlueStacksPorts(File.ReadAllText(path)))
                        result[pair.Key] = pair.Value;
                return true;
            }, false, "读取蓝叠实例配置", emit);
        }
        return result;
    }

    private static int LoopbackEndpoint(string serial)
    {
        Match match = Regex.Match(serial, @"\A(?:localhost|127\.0\.0\.1):([0-9]+)\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        int port;
        return match.Success && TryPort(match.Groups[1].Value, out port) ? port : 0;
    }

    private static string EmulatorLabel(ConnectedDevice entry, Dictionary<int, string> ports)
    {
        string label;
        return ports.TryGetValue(LoopbackEndpoint(entry.Serial), out label) ? label : entry.Model;
    }

    private static int DeviceRank(ConnectedDevice entry, Dictionary<int, string> ports)
    {
        if (entry.Transport == "USB 真机")
            return 0;
        if (entry.Transport == "模拟器" && ports.ContainsKey(LoopbackEndpoint(entry.Serial)))
            return 1;
        return entry.Transport == "模拟器" ? 2 : 3;
    }

    internal static List<Device> Discover(int port, Action<string> log)
    {
        Action<string> emit = log ?? delegate(string m) { };
        string adb = Adb;
        HashSet<int> active = ScanProbe<HashSet<int>>(delegate
        {
            return new HashSet<int>(IPGlobalProperties.GetIPGlobalProperties()
                .GetActiveTcpListeners().Select(delegate(IPEndPoint ep) { return ep.Port; }));
        }, new HashSet<int>(), "读取本地 TCP 监听端口", emit);

        Dictionary<int, string> ports = DetectEmulatorPorts(active, ReadMuMuInstances(active, emit),
            ReadBlueStacksInstances(emit), ScanProbe<HashSet<string>>(ScanProcessNames,
                new HashSet<string>(), "读取模拟器进程", emit), port);

        List<ConnectedDevice> before = ParseDevicesOutput(Run(adb, "devices -l", 12, false));
        HashSet<int> connectedPorts = new HashSet<int>(before.Select(
            delegate(ConnectedDevice entry) { return LoopbackEndpoint(entry.Serial); }));

        if (ports.Count == 0)
            emit("未检测到正在运行的本地模拟器 ADB 监听端口。");

        foreach (int candidate in ports.Keys.OrderBy(delegate(int n) { return n; }))
        {
            string endpoint = "127.0.0.1:" + candidate.ToString(System.Globalization.CultureInfo.InvariantCulture);
            string origin = active.Contains(candidate) ? "检测到本地模拟器端口："
                : (candidate == port ? "检查自定义模拟器端口：" : "检查 MuMu 已启动实例端口：");
            emit(origin + endpoint + " (" + ports[candidate] + ")");
            if (connectedPorts.Contains(candidate))
                continue;
            ScanProbe<bool>(delegate
            {
                string response = Run(adb, "connect " + endpoint, 5, false).Trim();
                if (response.Length > 0)
                    emit(response);
                return true;
            }, false, "连接 " + endpoint, emit);
        }

        List<ConnectedDevice> all = ParseDevicesOutput(Run(adb, "devices -l", 12, false));
        emit("ADB 设备记录：" + all.Count + " 条。");
        foreach (ConnectedDevice entry in all)
        {
            string prefix = "[" + entry.Transport + "] " + entry.Serial;
            emit(prefix + "  " + entry.State + "  " + entry.Model);
            if (entry.State == "unauthorized")
                emit("检测到 " + prefix + " 未授权：" + (entry.Transport == "无线 ADB"
                    ? "请在手机的「无线调试」中确认配对后重新连接。"
                    : "请在手机弹出的「允许 USB 调试」弹窗中点击确定。"));
            else if (entry.State == "offline")
                emit("检测到 " + prefix + " 离线：请重新连接设备，确认调试已开启后刷新。");
            else if (entry.State == "recovery" || entry.State == "sideload")
                emit(prefix + " 当前处于恢复模式，请启动到安卓系统后刷新。");
        }

        List<Device> found = new List<Device>();
        HashSet<string> seenSerial = new HashSet<string>(StringComparer.Ordinal);
        HashSet<Guid> seenBoot = new HashSet<Guid>();
        foreach (ConnectedDevice entry in all.Where(delegate(ConnectedDevice d) { return d.State == "device"; })
            .OrderBy(delegate(ConnectedDevice d) { return DeviceRank(d, ports); })
            .ThenBy(delegate(ConnectedDevice d) { return EmulatorLabel(d, ports); }, StringComparer.OrdinalIgnoreCase)
            .ThenBy(delegate(ConnectedDevice d) { return d.Serial; }, StringComparer.Ordinal))
        {
            if (!seenSerial.Add(entry.Serial))
                continue;

            Guid bootId = Guid.Empty;
            if (entry.Transport == "模拟器")
            {
                string boot = ScanProbe<string>(delegate { return Boot(entry.Serial); },
                    "", "读取模拟器启动标识", emit);
                Guid.TryParse((boot ?? "").Trim(), out bootId);
                if (bootId != Guid.Empty && seenBoot.Contains(bootId))
                {
                    emit("已合并同一模拟器的重复连接：" + entry.Serial);
                    continue;
                }
            }

            string label = EmulatorLabel(entry, ports);
            int previous = found.Count;
            bool probesCompleted = true;
            // Filter on-device. Only matching package IDs are returned, never unrelated APKs.
            const string known = Official+"|"+Channel+"|"+Xiaomi+"|"+UC+"|com.yoka.sgsol.vivo|com.gameabc.sgspad.huawei|com.yoka.sgsol.honor|com.sgspad.nearme.gamecenter|com.tencent.tmgp.sgspad.yyb";
            string scan = @"if ! command -v unzip >/dev/null; then pm list packages -3 | cut -c9- | grep -Ex '(" + known.Replace(".", "[.]") + @")'; exit 0; fi; " +
                @"pm list packages -3 -f | while IFS= read -r line; do " +
                @"file=${line#package:}; file=${file%=*}; " +
                @"entries=$(unzip -l ""$file"" 2>/dev/null | grep -E ' assets/scripts/(config[.]js|runtimeInit[.]js|index[.]js|sgsol-toolbox-loader[.]js|xiaochao-loader[.]js)$'); " +
                @"case ""$entries"" in *-loader.js*) continue;; esac; " +
                @"case ""${line##*=}"" in " + known + @") echo ""${line##*=}""; continue;; esac; " +
                @"[ ""$(echo ""$entries"" | grep -c ' assets/scripts/')"" = 3 ] || continue; " +
                @"unzip -p ""$file"" assets/scripts/config.js 2>/dev/null | head -c 1048576 | grep -qF 'h5.sgs.platform.JSBridge' && echo ""${line##*=}""; done; exit 0";
            string installed = ScanProbe<string>(delegate {
                return Run(adb, "-s " + entry.Serial + " shell " + scan.Replace("\"", "\\\""), 60, false);
            }, null, "扫描游戏脚本入口（设备需支持 unzip）", emit);
            if (installed == null) {
                emit("无法扫描游戏结构，请直接选择 APK 或按完整包名拉取。");
                continue;
            }
            var packages = installed.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries)
                .Select(row => row.Trim()).Where(ValidPackage).Distinct();
            foreach (string package in packages)
            {
                string raw = ScanProbe<string>(delegate
                {
                    return Run(adb, "-s " + entry.Serial + " shell pm path " + package, 10, false);
                }, null, "查询 " + entry.Serial + " 上的 " + package, emit);
                if (raw == null)
                {
                    probesCompleted = false;
                    continue;
                }
                if (!Regex.IsMatch(raw, @"(?m)^\s*package:"))
                    continue;
                try
                {
                    string apk = OnlyApk(raw);
                    if (string.IsNullOrWhiteSpace(apk))
                        continue;
                }
                catch (Exception ex)
                {
                    if (!(ex is IOException) && !(ex is InvalidOperationException) &&
                        !(ex is FormatException) && !(ex is ArgumentException))
                        throw;
                    emit("[" + entry.Transport + "] " + label + " · " + package + "：" + ex.Message);
                    continue;
                }
                found.Add(new Device { Serial = entry.Serial, Package = package,
                    Label = label, Transport = entry.Transport });
            }

            if (found.Count == previous)
                emit("[" + entry.Transport + "] " + label + " (" + entry.Serial + ")" +
                    " 已连接，但未检测到三国杀OL 完整安装包。");
            if (bootId != Guid.Empty && probesCompleted)
                seenBoot.Add(bootId);
        }
        return found;
    }
}
