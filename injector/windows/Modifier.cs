using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Modifier {
    internal static readonly string Home = Path.GetDirectoryName(typeof(Modifier).Assembly.Location);
    internal static string Quote(string s) { return "\"" + s + "\""; } // Windows file names cannot contain quotes.
    internal static void Engine(string mode, string input, string output, string profile, Action<string> log) {
        var info = new ProcessStartInfo {
            FileName=Path.Combine(Home,"runtime","bin","java.exe"), WorkingDirectory=Home,
            Arguments="-Xmx768m -Djava.net.useSystemProxies=true -Djavax.net.ssl.trustStoreType=Windows-ROOT -Djavax.net.ssl.trustStore=NONE -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp lib/* ApkEngine "
                +mode+" "+Quote(Path.GetFullPath(input))+(output==null?"":" "+Quote(mode=="stock"?output:Path.GetFullPath(output))),
            UseShellExecute=false, CreateNoWindow=true, RedirectStandardInput=true, RedirectStandardOutput=true,
            RedirectStandardError=true, StandardOutputEncoding=Encoding.UTF8, StandardErrorEncoding=Encoding.UTF8
        };
        // A second program cannot replace or modify the input while the verifier and repacker use it.
        using (var guard = mode=="script"?null:new FileStream(input,FileMode.Open,FileAccess.Read,FileShare.Read))
        using (var p = new Process { StartInfo=info }) {
            p.Start();
            Task<string> errors = p.StandardError.ReadToEndAsync();
            string line;
            Exception failed=null;
            while ((line=p.StandardOutput.ReadLine()) != null) {
                if (line != "@identity") { log(line); continue; }
                byte[] key=null;
                try {
                    key=Identity.Load(profile);
                    p.StandardInput.BaseStream.Write(key,0,key.Length);
                } catch (Exception e) { failed=e; }
                finally {
                    if (key != null) Array.Clear(key,0,key.Length);
                    p.StandardInput.BaseStream.Close();
                }
            }
            p.WaitForExit();
            string detail = errors.GetAwaiter().GetResult().Trim();
            if (failed!=null) throw new IOException("无法使用个人签名。"+failed.Message,failed);
            if (p.ExitCode!=0) throw new IOException(detail.Length==0?"修改器未能完成操作。":detail);
        }
    }
    [STAThread] static int Main(string[] args) {
        if (args.Length>0 && args[0].StartsWith("--")) {
            try {
                Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)) { AutoFlush=true });
                Console.SetError(new StreamWriter(Console.OpenStandardError(),new UTF8Encoding(false)) { AutoFlush=true });
                var profile=Identity.DefaultFolder;
                if (args.Length>=3 && args[args.Length-2]=="--profile") {
                    profile=Path.GetFullPath(args[args.Length-1]); Array.Resize(ref args,args.Length-2);
                }
                if (args.Length==2 && args[0]=="--inspect") Engine("inspect",args[1],null,profile,Console.WriteLine);
                else if (args.Length==3 && args[0]=="--build") Engine("build",args[1],args[2],profile,Console.WriteLine);
                else if(args.Length==2 && args[0]=="--official") Acquisition.OfficialDownload(args[1],Console.WriteLine);
                else if(args.Length==2 && args[0]=="--download-script") Engine("script",args[1],null,null,Console.WriteLine);
                else if((args.Length==1 || args.Length==2) && args[0]=="--adb-list"){
                    int port=args.Length==1?0:int.Parse(args[1]); if(port<0||port>65535)throw new IOException("端口无效。");
                    var devices=Acquisition.Discover(port,Console.WriteLine);foreach(var d in devices)Console.WriteLine(d);
                    if(devices.Count==0)Console.WriteLine("未找到已授权且已安装完整原包的设备。");
                }
                else if(args.Length==4 && args[0]=="--adb-pull") Acquisition.Pull(args[1],args[2]=="official"?Acquisition.Official:args[2]=="4399"?Acquisition.Channel:args[2],args[3],Console.WriteLine);
                else throw new IOException("支持 --inspect、--build、--official、--adb-list、--adb-pull 和 --download-script，参数见使用说明。");
                return 0;
            } catch(Exception e) { Console.Error.WriteLine(e.Message); return 1; }
        }
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm(args.Length==1?args[0]:null)); return 0;
    }
}

internal sealed class MainForm : Form {
    string source, lastOutput;
    bool busy;
    readonly Label sourceLabel = new Label(), summary = new Label();
    readonly TextBox details = new TextBox();
    readonly ProgressBar progress = new ProgressBar();
    readonly Button select = new Button(), make = new Button(), folder = new Button(), backup = new Button(), restore = new Button();
    readonly Button device=new Button(),official=new Button(),script=new Button();
    static Color Ink = Color.FromArgb(35,49,57);
    public MainForm(string initial) {
        Text="三国杀OL · APK 工具箱修改器"; Font=new Font("Microsoft YaHei UI",10);
        BackColor=Color.White; ForeColor=Ink;
        ClientSize=new Size(792,552); MinimumSize=new Size(745,540); StartPosition=FormStartPosition.CenterScreen;
        var grid=new TableLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(24,16,24,14),ColumnCount=1,RowCount=8};
        foreach(float n in new float[]{46,36,66,50,32,12}) grid.RowStyles.Add(new RowStyle(SizeType.Absolute,n));
        grid.RowStyles.Add(new RowStyle(SizeType.Percent,100)); grid.RowStyles.Add(new RowStyle(SizeType.Absolute,44));
        var title=new Label { Text="三国杀OL  ·  APK 修改器", Font=new Font(Font.FontFamily,18,FontStyle.Bold),Dock=DockStyle.Fill };
        var help=new Label {Text="拖入原包、从已授权设备拉取，或下载官服原包。制作时自动从 GitHub 更新脚本。",Dock=DockStyle.Fill};
        sourceLabel.Text="将一个游戏 APK 拖到此处"; sourceLabel.Dock=DockStyle.Fill; sourceLabel.TextAlign=ContentAlignment.MiddleCenter;
        sourceLabel.BackColor=Color.FromArgb(234,244,242); sourceLabel.AutoEllipsis=true; sourceLabel.BorderStyle=BorderStyle.FixedSingle;
        var actions=new FlowLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(0,6,0,0)};
        AddButton(actions,select,"选择 APK",Pick);AddButton(actions,device,"从 ADB 拉取",()=>Acquire(true));
        AddButton(actions,official,"官网下载",()=>Acquire(false)); AddButton(actions,make,"生成工具箱 APK",Build); AddButton(actions,folder,"输出目录",OpenFolder);
        summary.Dock=DockStyle.Fill; summary.Text="等待选择原包"; summary.TextAlign=ContentAlignment.MiddleLeft;
        progress.Dock=DockStyle.Fill; progress.Height=7;
        details.Multiline=true; details.ReadOnly=true; details.Dock=DockStyle.Fill; details.ScrollBars=ScrollBars.Vertical;
        details.BackColor=Color.White; details.BorderStyle=BorderStyle.FixedSingle; details.TabStop=false;
        var keys=new FlowLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(0,6,0,0)};
        AddButton(keys,backup,"备份个人签名",()=>ManageKey(true)); AddButton(keys,restore,"恢复个人签名",()=>ManageKey(false));
        AddButton(keys,script,"下载最新版 user.js",GetScript);
        for (int i=0;i<8;i++) grid.Controls.Add((new Control[]{title,help,sourceLabel,actions,summary,progress,details,keys})[i],0,i);
        Controls.Add(grid); EnableDrop(this); EnableDrop(grid); EnableDrop(sourceLabel); EnableDrop(details);
        SetBusy(false);
        FormClosing+=(s,e)=>{ if (busy) { e.Cancel=true; MessageBox.Show(this,"请等待当前处理结束后再关闭窗口。"); } };
        if(initial!=null) Shown+=(s,e)=>Inspect(initial);
    }
    static void AddButton(Control row,Button b,string text,Action run) {
        b.Text=text; b.AutoSize=true; b.Height=30; b.Padding=new Padding(8,1,8,1); row.Controls.Add(b);
        b.Click+=(s,e)=>run();
    }
    void EnableDrop(Control c) {
        c.AllowDrop=true;
        c.DragEnter+=(s,e)=>{ var a=e.Data.GetData(DataFormats.FileDrop) as string[]; e.Effect=!busy && a!=null && a.Length==1?DragDropEffects.Copy:DragDropEffects.None; };
        c.DragDrop+=(s,e)=>{ var a=e.Data.GetData(DataFormats.FileDrop) as string[]; if(!busy && a!=null && a.Length==1) Inspect(a[0]); };
    }
    void SetBusy(bool value) {
        busy=value; select.Enabled=backup.Enabled=restore.Enabled=device.Enabled=official.Enabled=script.Enabled=!value;
        folder.Enabled=!value && lastOutput!=null; make.Enabled=!value && source!=null;
        progress.Style=value?ProgressBarStyle.Marquee:ProgressBarStyle.Blocks; progress.Value=0;
    }
    void Log(string s) { if(InvokeRequired) { Invoke(new Action<string>(Log),s); return; } details.AppendText(s+Environment.NewLine); }
    void Pick() {
        using(var d=new OpenFileDialog {Filter="Android 安装包 (*.apk)|*.apk|所有文件 (*.*)|*.*",Title="选择三国杀OL完整原包"})
            if(d.ShowDialog(this)==DialogResult.OK) Inspect(d.FileName);
    }
    string NewFile(string title,string name,string filter){
        using(var d=new SaveFileDialog{Title=title,FileName=name,Filter=filter,OverwritePrompt=false}){
            if(d.ShowDialog(this)!=DialogResult.OK)return null;
            if(File.Exists(d.FileName)){MessageBox.Show(this,"此路径已有文件，请另选文件名。");return null;}
            return d.FileName;
        }
    }
    async void Acquire(bool adb){
        if(busy)return;Acquisition.Device picked=null;
        if(adb){using(var dialog=new DevicePicker()){if(dialog.ShowDialog(this)!=DialogResult.OK)return;picked=dialog.Selected;}}
        string dest=NewFile("保存完整原包",adb?picked.Package+".apk":"三国杀OL_官服原包.apk","Android 安装包 (*.apk)|*.apk");if(dest==null)return;
        details.Clear();source=null;lastOutput=null;sourceLabel.Text=dest;SetBusy(true);summary.Text=adb?"正在从设备拉取原包…":"正在从官网下载原包…";
        try{
            await Task.Run(()=>{if(adb)Acquisition.Pull(picked.Serial,picked.Package,dest,Log);else Acquisition.OfficialDownload(dest,Log);});
            string desc="";await Task.Run(()=>Modifier.Engine("inspect",dest,null,null,s=>desc=s));source=dest;summary.Text=desc;
        }catch(Exception e){summary.Text="获取原包未完成";Log(e.Message);}finally{SetBusy(false);}
    }
    async void GetScript(){
        string dest=NewFile("保存 GitHub 最新通用脚本","sgsol-toolbox.user.js","用户脚本 (*.js)|*.js");if(dest==null)return;
        SetBusy(true);summary.Text="正在下载并验证脚本…";
        try{await Task.Run(()=>Modifier.Engine("script",dest,null,null,Log));summary.Text="通用脚本已验证并保存";Log(dest);}
        catch(Exception e){summary.Text="下载脚本未完成";Log(e.Message);}finally{SetBusy(false);}
    }
    async void Inspect(string path) {
        if(busy) return;
        source=null; lastOutput=null; details.Clear(); SetBusy(true); sourceLabel.Text=path; summary.Text="正在读取 APK 清单…";
        try {
            string line=await Task.Run(()=>{ string result=""; Modifier.Engine("inspect",path,null,Identity.DefaultFolder,s=>result=s); return result; });
            source=path; summary.Text=line; Log("签名按当前 Windows 用户保存。首次生成会创建个人证书，后续使用同一份证书。");
        } catch(Exception e) { summary.Text="无法使用此文件"; Log(e.Message); }
        finally { SetBusy(false); }
    }
    async void Build() {
        if(busy||source==null) return;
        string dest;
        using(var d=new SaveFileDialog {Filter="Android 安装包 (*.apk)|*.apk",Title="另存工具箱 APK",InitialDirectory=Path.GetDirectoryName(Path.GetFullPath(source)),
            FileName=Path.GetFileNameWithoutExtension(source)+"_工具箱.apk",AddExtension=true,OverwritePrompt=false}) {
            if(d.ShowDialog(this)!=DialogResult.OK) return;
            dest=d.FileName;
        }
        if(File.Exists(dest)) { MessageBox.Show(this,"此路径已有文件。请另选文件名，原包和已有成品均会保留。"); return; }
        SetBusy(true); summary.Text="正在制作，请保留此窗口"; details.Clear();
        try {
            await Task.Run(()=>Modifier.Engine("build",source,dest,Identity.DefaultFolder,Log));
            lastOutput=dest; summary.Text="制作完成，签名与内置脚本已校验。";
        } catch(Exception e) { summary.Text="制作未完成"; Log(e.Message); }
        finally { SetBusy(false); }
    }
    void OpenFolder() { if(lastOutput!=null) Process.Start("explorer.exe","/select,"+Modifier.Quote(lastOutput)); }
    void ManageKey(bool save) {
        try {
            using(FileDialog d=save?(FileDialog)new SaveFileDialog {FileName="三国杀OL个人签名.pfx",OverwritePrompt=false}:new OpenFileDialog()) {
                d.Filter="个人签名备份 (*.pfx)|*.pfx"; if(d.ShowDialog(this)!=DialogResult.OK) return;
                if(save && File.Exists(d.FileName)) { MessageBox.Show(this,"备份文件已存在，请另选文件名。"); return; }
                using(var f=new Form {Text=save?"为签名备份设置密码":"输入签名备份的密码",ClientSize=new Size(370,115),Font=Font,StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}) {
                    var input=new TextBox {Left=18,Top=18,Width=329,UseSystemPasswordChar=true};
                    var ok=new Button {Text="确定",Left=265,Top=65,DialogResult=DialogResult.OK};
                    f.Controls.Add(input); f.Controls.Add(ok); f.AcceptButton=ok;
                    if(f.ShowDialog(this)!=DialogResult.OK) return;
                    if(save) Identity.Backup(Identity.DefaultFolder,d.FileName,input.Text);
                    else Identity.Restore(Identity.DefaultFolder,d.FileName,input.Text);
                }
                Log(save?"个人签名已备份。请将备份和密码分开保管。":"个人签名已恢复。");
            }
        } catch(Exception e) { MessageBox.Show(this,e.Message,"个人签名"); }
    }
}
