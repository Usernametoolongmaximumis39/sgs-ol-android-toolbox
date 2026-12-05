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

internal static class Acquisition {
    internal const string Official="com.gameabc.sgspad", Channel="com.sanguosha.sgsolly.m4399";
    const string Cdn="https://oldownload.sanguosha.com/download/";
    internal sealed class Device {
        public string Serial,Package,Label;
        public override string ToString(){return Label+"  ·  "+(Package==Official?"官服":"4399")+"  ·  "+Serial;}
    }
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
    internal static List<Device> Discover(int port,Action<string> log){
        var known=Devices(null);var ports=new Dictionary<int,string>();
        foreach(string manager in MuMuManagers())try{MuMuPorts(Json.DeserializeObject(Run(manager,"info -v all",5)),ports);}catch(Exception){log("MuMu 实例信息未就绪，继续检查已连接设备。");}
        var local=new HashSet<int>(IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Select(e=>e.Port));
        foreach(int n in new[]{7555,16384,5555,62001,21503})if(!ports.ContainsKey(n)&&local.Contains(n))ports[n]="本机模拟器";
        if(port>0 && port<=65535)ports[port]="本机模拟器";
        foreach(var item in ports){
            string serial="127.0.0.1:"+item.Key;
            if(!known.ContainsKey(serial) && !known.ContainsKey("emulator-"+(item.Key-1)))
                try{Cmd("connect "+serial,4);}catch(IOException){log(serial+" 未连接");}
        }
        known=Devices(log);var apps=new List<Device>();var boots=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        // MuMu may expose 5555, 7555 and the manager's port for one VM. Prefer its named transport.
        var named=new HashSet<string>(ports.Where(p=>p.Value.StartsWith("MuMu ")).SelectMany(p=>new[]{"127.0.0.1:"+p.Key,"emulator-"+(p.Key-1)}));
        foreach(var dev in known.OrderByDescending(p=>named.Contains(p.Key)).ThenBy(p=>p.Key,StringComparer.Ordinal)){
            if(LocalTransport(dev.Key)){string boot=Boot(dev.Key);if(boot!=null && !boots.Add(boot))continue;}
            string label=dev.Value;foreach(var item in ports)if(dev.Key=="127.0.0.1:"+item.Key || dev.Key=="emulator-"+(item.Key-1))label=item.Value;
            foreach(string pkg in new[]{Official,Channel})try{
                string raw=Run(Adb,"-s "+Modifier.Quote(dev.Key)+" shell pm path "+pkg,8,true);
                if(!raw.Contains("package:"))continue;
                OnlyApk(raw);apps.Add(new Device{Serial=dev.Key,Label=label,Package=pkg});
            }catch(IOException ex){log(dev.Key+" "+pkg+"　"+ex.Message);}
        }return apps;
    }
    internal static string OnlyApk(string raw){
        var lines=raw.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
        Require(lines.Length==1 && lines[0].StartsWith("package:",StringComparison.Ordinal),"设备中是拆分包或未安装完整游戏，无法作为独立 APK 拉取。");
        var path=lines[0].Substring(8);
        Require(Regex.IsMatch(path,@"\A/(?:data/app/|mnt/expand/[A-Za-z0-9-]+/app/)[A-Za-z0-9_~+=./-]+\.apk\z") &&
            !path.Split('/').Contains(".."),"安卓返回的安装包路径无效。");return path;
    }
    internal static void Pull(string serial,string pkg,string dest,Action<string> log){
        Require(SerialOk(serial) && (pkg==Official||pkg==Channel),"设备或渠道参数无效。");
        Require(Devices(log).ContainsKey(serial),"设备未连接或未授权，请在设备上确认调试授权。");
        string remote=OnlyApk(Cmd("-s "+Modifier.Quote(serial)+" shell pm path "+pkg,10));
        Acquire(dest,pkg,log,delegate(string temp){
            log("正在从 "+serial+" 拉取已安装的游戏原包…");
            Cmd("-s "+Modifier.Quote(serial)+" pull "+Modifier.Quote(remote)+" "+Modifier.Quote(temp),900);
        });
    }
    static HttpWebResponse Web(string url){
        var r=(HttpWebRequest)WebRequest.Create(url); r.AllowAutoRedirect=false;r.Timeout=18000;r.ReadWriteTimeout=30000;
        r.UserAgent="SgsOlToolbox-APK/2";r.Headers[HttpRequestHeader.CacheControl]="no-cache"; r.AutomaticDecompression=DecompressionMethods.None;
        var response=(HttpWebResponse)r.GetResponse();
        if(response.StatusCode!=HttpStatusCode.OK){response.Dispose();throw new IOException("官网返回异常状态。");}
        return response;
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
    internal static void OfficialDownload(string dest,Action<string> log){
        Require(!File.Exists(dest),"输出文件已存在，请另选文件名。");
        string v;using(var r=Web(Cdn+"config.json?t="+DateTimeOffset.UtcNow.ToUnixTimeSeconds()))using(var input=r.GetResponseStream())using(var ms=new MemoryStream()){
            byte[] b=new byte[4096];int n;while((n=input.Read(b,0,b.Length))>0){Require(ms.Length+n<=65536,"官网清单过大");ms.Write(b,0,n);}v=OfficialVersion(Encoding.UTF8.GetString(ms.ToArray()));
        }
        string url=Cdn+"g/yoka.game_g_android_"+v+".apk";log("官网下载　v"+v+"　"+url);
        Acquire(dest,Official,log,delegate(string temp){
            using(var r=Web(url))using(var input=r.GetResponseStream())using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                long size=r.ContentLength,limit=4294967295L;Require(size<=limit && size!=0,"官网返回的安装包大小无效。");
                var buf=new byte[256*1024];int count;long total=0,next=0;
                while((count=input.Read(buf,0,buf.Length))>0){total+=count;Require(total<=limit,"下载超过安装包大小限制。");
                    output.Write(buf,0,count);if(total>=next){log("已下载 "+total/1048576+" MiB"+(size>0?" / "+size/1048576+" MiB":""));next=total+64*1048576;}}
                Require(total>0 && (size<0 || total==size),"官网下载中断，安装包不完整。");
            }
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
