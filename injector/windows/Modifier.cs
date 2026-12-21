using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Modifier {
    internal static readonly string Home = Path.GetDirectoryName(typeof(Modifier).Assembly.Location);
    internal static string Quote(string s) { return "\"" + s + "\""; } // Windows file names cannot contain quotes.
    internal static void Engine(string mode, string input, string output, string profile, Action<string> log, Func<string,string,bool> confirmChannel=null) {
        bool managed = (mode == "build" || mode == "script") && !ProgramUpdate.DirectScriptDownloads();
        var info = new ProcessStartInfo {
            FileName=Path.Combine(Home,"runtime","bin","java.exe"), WorkingDirectory=Home,
            Arguments=(mode=="build" ? "-Dsun.net.http.allowRestrictedHeaders=true " : "")
                +(managed ? "-Dsgsol.github.managed=true " : "")
                +"-Xmx768m -Djava.net.useSystemProxies=true -Djavax.net.ssl.trustStoreType=Windows-ROOT -Djavax.net.ssl.trustStore=NONE -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp lib/* ApkEngine "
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
                if (line.StartsWith("@channel ",StringComparison.Ordinal)) {
                    var fields=line.Split(' ');
                    bool approved=false;
                    try {
                        approved=mode=="build" && fields.Length==3 && confirmChannel!=null &&
                            confirmChannel(fields[1],fields[2]);
                    } finally {
                        p.StandardInput.BaseStream.WriteByte(approved?(byte)1:(byte)0);
                        p.StandardInput.BaseStream.Flush();
                    }
                    continue;
                }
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
                else if (args.Length==5 && args[0]=="--build" && args[3]=="--trust-sha256" && Regex.IsMatch(args[4],@"\A[0-9a-fA-F]{64}\z"))
                    Engine("build",args[1],args[2],profile,Console.WriteLine,(pkg,sha)=>sha.Equals(args[4],StringComparison.OrdinalIgnoreCase));
                else if (args.Length==3 && args[0]=="--build") Engine("build",args[1],args[2],profile,Console.WriteLine);
                else if(args.Length==2 && args[0]=="--official") Acquisition.OfficialDownload(args[1],Console.WriteLine);
                else if(args.Length==2 && args[0]=="--download-script") Engine("script",args[1],null,null,Console.WriteLine);
                else if((args.Length==1 || args.Length==2) && args[0]=="--adb-list"){
                    int port=args.Length==1?0:int.Parse(args[1]); if(port<0||port>65535)throw new IOException("端口无效。");
                    var devices=Acquisition.Discover(port,Console.WriteLine);foreach(var d in devices)Console.WriteLine(d);
                    if(devices.Count==0)Console.WriteLine("未找到已授权且已安装完整原包的设备。");
                }
                else if(args.Length==4 && args[0]=="--adb-pull") Acquisition.Pull(args[1],args[2]=="official"?Acquisition.Official:args[2]=="4399"?Acquisition.Channel:args[2]=="xiaomi"?Acquisition.Xiaomi:args[2]=="uc"?Acquisition.UC:args[2],args[3],Console.WriteLine);
                else throw new IOException("支持 --inspect、--build、--official、--adb-list、--adb-pull 和 --download-script，参数见使用说明。");
                return 0;
            } catch(Exception e) { Console.Error.WriteLine(e.Message); return 1; }
        }
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm(args.Length==1?args[0]:null)); return 0;
    }
}

internal sealed class MainForm : Form
{
    private const string EmptyPath = "将游戏 APK 拖入此处或点击上方「基础 APK」槽位";
    private const string ApkFilter = "Android 安装包 (*.apk)|*.apk|所有文件 (*.*)|*.*";
    private const string KeyFilter = "个人签名备份 (*.pfx)|*.pfx";

    private static readonly Regex ScriptLine = new Regex(@"GitHub\s+脚本\s+v([^\s（(]+)");
    private static readonly Regex DeadlineLine = new Regex(
        @"首次联网核验截止\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})");
    private static readonly Regex VersionLine = new Regex(
        @"版本(?:号)?\s*[:：]?\s*[vV]?([^\s（(，,；;）)]+)");

    private string source, lastOutput, deadline;
    private bool busy;
    private readonly Label sourceLabel = new Label(), summary = new Label();
    private readonly TextBox details = new TextBox();
    private readonly Button make = new ForgeButton(), select = new ForgeButton(), folder = new ForgeButton();
    private readonly Button backup = new ForgeButton(), restore = new ForgeButton(), device = new ForgeButton();
    private readonly Button official = new ForgeButton(), script = new ForgeButton();
    private readonly ForgeButton aiSkill = new ForgeButton(), copyLog = new ForgeButton();
    private readonly ForgeButton programUpdate = new ForgeButton();
    private ProgramUpdate availableUpdate;
    private bool checkingProgramUpdate;

    private sealed class ForgeButton : Button
    {
        internal bool IsPrimary { get; set; }

        protected override void OnEnabledChanged(EventArgs e)
        {
            base.OnEnabledChanged(e);
            ApplyButtonColors(this, IsPrimary);
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            if (Enabled)
            {
                base.OnPaint(e);
                return;
            }

            Rectangle bounds = ClientRectangle;
            if (bounds.Width < 1 || bounds.Height < 1)
                return;

            using (SolidBrush fill = new SolidBrush(BackColor))
                e.Graphics.FillRectangle(fill, bounds);

            ControlPaint.DrawBorder(e.Graphics, bounds, FlatAppearance.BorderColor,
                ButtonBorderStyle.Solid);

            Rectangle textBounds = Rectangle.Inflate(bounds, -3, -1);
            if (textBounds.Width > 0 && textBounds.Height > 0)
            {
                TextRenderer.DrawText(e.Graphics, Text, Font, textBounds, ForeColor,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter |
                    TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis |
                    TextFormatFlags.NoPrefix | TextFormatFlags.PreserveGraphicsClipping);
            }
        }
    }
    private readonly ForgeCanvas forgeCanvas = new ForgeCanvas();
    private readonly ToolTip tips = new ToolTip();
    private readonly Font uiFont = new Font("Microsoft YaHei UI", 9f);
    private readonly Font headingFont = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold);
    private readonly Font actionFont = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);

    internal ForgeCanvas Forge { get { return forgeCanvas; } }

    public MainForm(string initial)
    {
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96f, 96f);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "三国杀OL · APK 锻造台";
        Font = uiFont;
        ForeColor = ForgeColors.Text;
        BackColor = ForgeColors.Window;
        ClientSize = new Size(920, 680);
        MinimumSize = new Size(840, 620);
        StartPosition = FormStartPosition.CenterScreen;

        TableLayoutPanel layout = Grid(1, 4);
        layout.Padding = new Padding(12, 6, 12, 10);
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 60));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 65));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 90));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 35));
        Controls.Add(layout);

        layout.Controls.Add(Header(), 0, 0);
        forgeCanvas.Dock = DockStyle.Fill;
        forgeCanvas.Margin = new Padding(0, 1, 0, 4);
        layout.Controls.Add(forgeCanvas, 0, 1);
        layout.Controls.Add(Actions(), 0, 2);

        Panel logFrame = new Panel();
        logFrame.Dock = DockStyle.Fill;
        logFrame.Margin = new Padding(0, 4, 0, 0);
        logFrame.Padding = new Padding(1);
        logFrame.BackColor = Color.FromArgb(42, 51, 66);
        Panel logInset = new Panel();
        logInset.Dock = DockStyle.Fill;
        logInset.Padding = new Padding(8, 5, 3, 5);
        logInset.BackColor = ForgeColors.Console;
        details.Dock = DockStyle.Fill;
        details.Multiline = true;
        details.ReadOnly = true;
        details.BorderStyle = BorderStyle.None;
        details.ScrollBars = ScrollBars.Vertical;
        details.WordWrap = true;
        details.BackColor = ForgeColors.Console;
        details.ForeColor = ForgeColors.ConsoleText;
        details.Font = uiFont;
        details.AccessibleName = "锻造日志";
        logInset.Controls.Add(details);
        logFrame.Controls.Add(logInset);
        layout.Controls.Add(logFrame, 0, 3);
        StyleButton(aiSkill, "AI Skill 指南", false);
        StyleButton(copyLog, "复制日志（供 AI Debug）", false);
        InstallDiagnosticConsole(logInset, aiSkill, copyLog, delegate { return forgeCanvas.State.ToString(); }, delegate { return forgeCanvas.Stage.ToString(); }, delegate { return forgeCanvas.Progress; }, delegate { return source ?? ""; }, delegate { return lastOutput ?? ""; });

        WireDrop(this);
        WireDrop(forgeCanvas);
        WireDrop(sourceLabel);
        WireDrop(details);
        forgeCanvas.BaseClicked += delegate { Pick(); };
        forgeCanvas.OutputClicked += delegate { OpenFolder(); };
        sourceLabel.Click += delegate { Pick(); };
        select.Click += delegate { Pick(); };
        make.Click += delegate { Build(); };
        folder.Click += delegate { OpenFolder(); };
        device.Click += delegate { Acquire(true); };
        official.Click += delegate { Acquire(false); };
        script.Click += delegate { GetScript(); };
        backup.Click += delegate { ManageKey(false); };
        restore.Click += delegate { ManageKey(true); };

        SetPathText(EmptyPath);
        SetSummary("等待选择基础 APK", ForgeColors.Muted);
        SetBusy(false);
        programUpdate.Click += delegate { CheckProgramUpdate(true); };
        Shown += delegate { CheckProgramUpdate(false); };
        if (!string.IsNullOrWhiteSpace(initial))
            Shown += delegate { Inspect(initial); };
        ResumeLayout(true);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
            tips.Dispose();
        base.Dispose(disposing);
        if (disposing)
        {
            headingFont.Dispose();
            actionFont.Dispose();
            uiFont.Dispose();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (busy && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Log("当前操作仍在进行，完成后即可关闭锻造台。");
        }
    }

    private static TableLayoutPanel Grid(int columns, int rows)
    {
        TableLayoutPanel panel = new TableLayoutPanel();
        panel.Dock = DockStyle.Fill;
        panel.Margin = Padding.Empty;
        panel.Padding = Padding.Empty;
        panel.ColumnCount = columns;
        panel.RowCount = rows;
        panel.GrowStyle = TableLayoutPanelGrowStyle.FixedSize;
        return panel;
    }

    private static void ApplyButtonColors(Button button, bool primary)
    {
        if (button.Enabled)
        {
            button.BackColor = primary ? ForgeColors.Amber : ForgeColors.Button;
            button.FlatAppearance.BorderColor = primary ? ForgeColors.Gold : ForgeColors.ButtonBorder;
            button.ForeColor = primary ? ForgeColors.Window : ForgeColors.Text;
        }
        else
        {
            button.BackColor = primary ? Color.FromArgb(40, 45, 56) : Color.FromArgb(24, 30, 41);
            button.FlatAppearance.BorderColor = primary ? Color.FromArgb(74, 69, 62) : Color.FromArgb(40, 50, 68);
            button.ForeColor = primary ? Color.FromArgb(133, 146, 166) : Color.FromArgb(112, 128, 150);
        }
        button.Cursor = button.Enabled ? Cursors.Hand : Cursors.Default;
    }

    private static void StyleButton(Button button, string text, bool primary)
    {
        ForgeButton forgeButton = button as ForgeButton;
        if (forgeButton != null)
            forgeButton.IsPrimary = primary;

        button.Text = text;
        button.Dock = DockStyle.Fill;
        button.Margin = new Padding(3, 2, 3, 2);
        button.FlatStyle = FlatStyle.Flat;
        button.UseVisualStyleBackColor = false;
        button.FlatAppearance.BorderSize = 1;
        button.FlatAppearance.MouseOverBackColor = primary ? ForgeColors.Gold : Color.FromArgb(46, 59, 77);
        button.FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(219, 139, 48) : ForgeColors.Recess;
        ApplyButtonColors(button, primary);
    }

    private static void StyleLabel(Label label, ContentAlignment align, Color color)
    {
        label.Dock = DockStyle.Fill;
        label.AutoSize = false;
        label.AutoEllipsis = true;
        label.UseMnemonic = false;
        label.TextAlign = align;
        label.ForeColor = color;
        label.Margin = Padding.Empty;
    }

    private Control Header()
    {
        TableLayoutPanel header = Grid(2, 1);
        header.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 367));
        header.RowStyles.Add(new RowStyle(SizeType.Percent, 100));

        TableLayoutPanel titles = Grid(1, 2);
        titles.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        titles.RowStyles.Add(new RowStyle(SizeType.Absolute, 34));
        titles.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        Label heading = new Label();
        StyleLabel(heading, ContentAlignment.MiddleLeft, Color.FromArgb(248, 250, 252));
        heading.Font = headingFont;
        heading.Text = "三国杀OL · APK 锻造台";
        Label subtitle = new Label();
        StyleLabel(subtitle, ContentAlignment.TopLeft, ForgeColors.Muted);
        subtitle.Text = "基础 APK（被锻造） + 工具箱脚本（锻造物） = 注入后的 APK（成品）";
        titles.Controls.Add(heading, 0, 0);
        titles.Controls.Add(subtitle, 0, 1);
        header.Controls.Add(titles, 0, 0);

        TableLayoutPanel utility = Grid(4, 1);
        utility.Padding = new Padding(0, 11, 0, 12);
        utility.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 22));
        utility.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 22));
        utility.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 26));
        utility.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 30));
        utility.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        StyleButton(backup, "备份签名", false);
        StyleButton(restore, "恢复签名", false);
        StyleButton(script, "下载 user.js", false);
        StyleButton(programUpdate, "检查程序更新", false);
        tips.SetToolTip(programUpdate, "APK 锻造台 v" + ProgramUpdate.CurrentVersion.ToString(3));
        utility.Controls.Add(backup, 0, 0);
        utility.Controls.Add(restore, 1, 0);
        utility.Controls.Add(script, 2, 0);
        utility.Controls.Add(programUpdate, 3, 0);
        header.Controls.Add(utility, 1, 0);
        return header;
    }

    private void RefreshProgramUpdateButton()
    {
        programUpdate.Enabled = !busy && !checkingProgramUpdate;
        programUpdate.Text = checkingProgramUpdate ? "正在检查…" :
            availableUpdate != null ? "更新至 v" + availableUpdate.Version.ToString(3) : "检查程序更新";
    }

    private async void CheckProgramUpdate(bool interactive)
    {
        if (checkingProgramUpdate || (interactive && busy))
            return;

        if (availableUpdate == null)
        {
            checkingProgramUpdate = true;
            RefreshProgramUpdateButton();
            try
            {
                availableUpdate = await Task.Run(() => ProgramUpdate.Check());
            }
            catch (Exception ex)
            {
                if (interactive && !IsDisposed)
                    MessageBox.Show(this, "检查程序更新失败。\n" + ex.Message, "程序更新",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            finally
            {
                checkingProgramUpdate = false;
                if (!IsDisposed)
                    RefreshProgramUpdateButton();
            }
        }

        if (!interactive || busy || IsDisposed)
            return;

        if (availableUpdate == null)
        {
            MessageBox.Show(this, "当前 v" + ProgramUpdate.CurrentVersion.ToString(3) + " 已是最新版。",
                "程序更新", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        ProgramUpdate update = availableUpdate;
        string version = update.Version.ToString(3);
        if (MessageBox.Show(this, "发现 APK 锻造台 v" + version + "。下载并启动新版？",
            "程序更新", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
            return;

        SetBusy(true);
        programUpdate.Text = "正在下载更新…";
        string executable = null;
        try
        {
            string versions = Path.Combine(Identity.DefaultFolder, "versions");
            string platformTools = Path.Combine(Modifier.Home, "platform-tools");
            executable = await Task.Run(() => update.Install(versions, platformTools));
            using (Process next = Process.Start(new ProcessStartInfo(executable,
                source == null ? "" : Modifier.Quote(source))
                { WorkingDirectory = Path.GetDirectoryName(executable), UseShellExecute = false }))
            {
                if (next == null)
                    throw new IOException("无法启动新版锻造台。");
            }
        }
        catch (Exception ex)
        {
            Log("程序更新失败：" + ex.Message);
            string location = executable == null ? "" : "\n新版已解压至 " + executable;
            MessageBox.Show(this, "程序更新未完成。\n" + ex.Message + location, "程序更新",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        finally
        {
            SetBusy(false);
        }
        Close();
    }

    private Control Actions()
    {
        TableLayoutPanel panel = Grid(1, 3);
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 24));
        panel.RowStyles.Add(new RowStyle(SizeType.Absolute, 25));
        panel.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        StyleLabel(sourceLabel, ContentAlignment.MiddleLeft, ForgeColors.Text);
        sourceLabel.Padding = new Padding(7, 0, 7, 0);
        sourceLabel.BackColor = ForgeColors.Recess;
        sourceLabel.Cursor = Cursors.Hand;
        StyleLabel(summary, ContentAlignment.MiddleLeft, ForgeColors.Muted);
        summary.Padding = new Padding(7, 0, 7, 0);
        panel.Controls.Add(sourceLabel, 0, 0);
        panel.Controls.Add(summary, 0, 1);

        TableLayoutPanel buttons = Grid(5, 1);
        int[] widths = { 16, 19, 16, 28, 21 };
        foreach (int width in widths)
            buttons.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, width));
        buttons.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        StyleButton(select, "选择 APK", false);
        StyleButton(device, "从 ADB 拉取", false);
        StyleButton(official, "官网下载", false);
        StyleButton(make, "开始锻造 APK", true);
        StyleButton(folder, "打开成品目录", false);
        make.Font = actionFont;
        buttons.Controls.Add(select, 0, 0);
        buttons.Controls.Add(device, 1, 0);
        buttons.Controls.Add(official, 2, 0);
        buttons.Controls.Add(make, 3, 0);
        buttons.Controls.Add(folder, 4, 0);
        panel.Controls.Add(buttons, 0, 2);
        return panel;
    }

    private void SetBusy(bool value)
    {
        busy = value;
        select.Enabled = backup.Enabled = restore.Enabled =
            device.Enabled = official.Enabled = script.Enabled = !busy;
        make.Enabled = !busy && source != null;
        folder.Enabled = !busy && lastOutput != null;
        make.Text = (busy && forgeCanvas.State == ForgeState.Forging) ? "正在锻造…" : "开始锻造 APK";
        sourceLabel.Cursor = busy ? Cursors.Default : Cursors.Hand;
        forgeCanvas.SetInteractionEnabled(!busy);
        RefreshProgramUpdateButton();
    }

    private void SetPathText(string value)
    {
        sourceLabel.Text = value;
        tips.SetToolTip(sourceLabel, value);
    }

    private void SetSummary(string value, Color color)
    {
        summary.Text = value;
        summary.ForeColor = color;
        tips.SetToolTip(summary, value);
    }

    private static string DroppedFile(IDataObject data)
    {
        if (data == null || !data.GetDataPresent(DataFormats.FileDrop))
            return null;
        string[] files = data.GetData(DataFormats.FileDrop) as string[];
        if (files == null || files.Length != 1 || string.IsNullOrWhiteSpace(files[0]))
            return null;
        return Directory.Exists(files[0]) ? null : files[0];
    }

    private void DragFeedback(object sender, DragEventArgs e)
    {
        bool accept = !busy && (e.AllowedEffect & DragDropEffects.Copy) != 0 &&
            DroppedFile(e.Data) != null;
        e.Effect = accept ? DragDropEffects.Copy : DragDropEffects.None;
        forgeCanvas.SetDragHover(accept);
    }

    private void WireDrop(Control control)
    {
        control.AllowDrop = true;
        control.DragEnter += DragFeedback;
        control.DragOver += DragFeedback;
        control.DragLeave += delegate { forgeCanvas.SetDragHover(false); };
        control.DragDrop += delegate(object sender, DragEventArgs e)
        {
            forgeCanvas.SetDragHover(false);
            if (busy || (e.AllowedEffect & DragDropEffects.Copy) == 0)
                return;
            string file = DroppedFile(e.Data);
            if (file != null)
                Inspect(file);
        };
    }

    private void Log(string s)
    {
        if (IsDisposed || Disposing || s == null)
            return;
        if (InvokeRequired)
        {
            Invoke(new Action<string>(Log), new object[] { s });
            return;
        }

        RecordDiagnosticLines(s);
        details.AppendText(s + Environment.NewLine);
        details.SelectionStart = details.TextLength;
        details.ScrollToCaret();

        Match scriptMatch = ScriptLine.Match(s);
        if (scriptMatch.Success)
            forgeCanvas.SetScriptVersion(scriptMatch.Groups[1].Value);
        if (forgeCanvas.State != ForgeState.Forging)
            return;
        Match expiry = DeadlineLine.Match(s);
        if (expiry.Success)
            deadline = expiry.Groups[1].Value;

        if (s.Contains("正在验证渠道原包签名"))
            StageAt(ForgeStage.VerifyBase, 0.18f, "正在验证渠道原包签名");
        else if (s.Contains("正在从 GitHub 获取通用脚本"))
            StageAt(ForgeStage.FetchScript, 0.32f, "正在从 GitHub 获取通用脚本");
        else if (scriptMatch.Success)
            StageAt(ForgeStage.FetchScript, 0.45f, "工具箱脚本已验签");
        else if (s.Contains("正在接入游戏的工具箱启动回调"))
            StageAt(ForgeStage.InjectPatch, 0.58f, "正在接入游戏的工具箱启动回调");
        else if (s.Contains("正在复制游戏资源并写入通用脚本"))
            StageAt(ForgeStage.InjectPatch, 0.72f, "正在复制游戏资源并写入通用脚本");
        else if (s.Contains("正在用个人证书签名"))
            StageAt(ForgeStage.SignPersonal, 0.86f, "正在用个人证书签名");
        else if (s.Contains("正在复核 APK 签名"))
            StageAt(ForgeStage.VerifyOutput, 0.95f, "正在复核 APK 签名");
    }

    private void StageAt(ForgeStage next, float progress, string message)
    {
        forgeCanvas.SetForgeState(ForgeState.Forging, next, progress, message);
    }

    private void Pick()
    {
        if (busy)
            return;
        using (OpenFileDialog dialog = new OpenFileDialog())
        {
            dialog.Title = "选择基础 APK";
            dialog.Filter = ApkFilter;
            dialog.CheckFileExists = true;
            dialog.Multiselect = false;
            dialog.RestoreDirectory = true;
            if (dialog.ShowDialog(this) == DialogResult.OK)
                Inspect(dialog.FileName);
        }
    }

    private string NewFile(string title, string suggested, string filter, string extension)
    {
        using (SaveFileDialog dialog = new SaveFileDialog())
        {
            dialog.Title = title;
            dialog.Filter = filter;
            dialog.DefaultExt = extension;
            dialog.AddExtension = true;
            dialog.OverwritePrompt = false;
            dialog.RestoreDirectory = true;
            dialog.FileName = Path.GetFileName(suggested);
            string directory = Path.GetDirectoryName(suggested);
            if (!string.IsNullOrEmpty(directory) && Directory.Exists(directory))
                dialog.InitialDirectory = directory;
            if (dialog.ShowDialog(this) != DialogResult.OK) return null;
            if (File.Exists(dialog.FileName)) { MessageBox.Show(this, "此路径已有文件，请另选文件名。", Text, MessageBoxButtons.OK, MessageBoxIcon.Information); return null; }
            return dialog.FileName;
        }
    }

    private void BeginInput(string path, ForgeState state, string message)
    {
        source = null;
        SetBusy(true);
        SetPathText(path);
        SetSummary(message, ForgeColors.Gold);
        forgeCanvas.SetBaseInfo("", "", Path.GetFileName(path));
        forgeCanvas.SetOutputName("");
        forgeCanvas.SetForgeState(state, ForgeStage.VerifyBase, 0f, message);
    }

    private static string Description(List<string> lines)
    {
        foreach (string line in lines)
            if (line.StartsWith("识别为 ",StringComparison.Ordinal))
                return line;
        return string.Join("　", lines.ToArray());
    }

    private async Task InspectCore(string path)
    {
        string fullPath = Path.GetFullPath(path);
        string desc = await Task.Run(delegate
        {
            List<string> lines = new List<string>();
            Modifier.Engine("inspect", fullPath, null, Identity.DefaultFolder, delegate(string line)
            {
                Log(line);
                if (!string.IsNullOrWhiteSpace(line))
                    lines.Add(line.Trim());
            });
            return Description(lines);
        });

        string channel = Regex.Match(desc, @"^识别为 (\S+)").Groups[1].Value;
        if (desc.Length == 0)
            desc = "基础 APK 已通过检验";
        if (channel.Length != 0 && !desc.Contains(channel))
            desc = channel + "　" + desc;
        Match version = VersionLine.Match(desc);

        source = fullPath;
        SetPathText(fullPath);
        SetSummary(desc, ForgeColors.Text);
        forgeCanvas.SetBaseInfo(channel, version.Success ? version.Groups[1].Value : "",
            Path.GetFileName(fullPath));
        forgeCanvas.SetForgeState(ForgeState.Ready, ForgeStage.None, 0f,
            "基础 APK 已就绪，可以开始锻造");
    }

    private void ForgeFailure(Exception error)
    {
        ForgeStage at = forgeCanvas.Stage;
        float progress = forgeCanvas.Progress;
        forgeCanvas.SetForgeState(ForgeState.Failed, at, progress, "锻造中断 · " + error.Message);
        SetSummary(error.Message, ForgeColors.Error);
        Log(error.Message);
    }

    private async void Inspect(string path)
    {
        if (busy || string.IsNullOrWhiteSpace(path))
            return;
        try
        {
            BeginInput(path, ForgeState.Inspecting, "正在识别基础 APK");
            await InspectCore(path);
        }
        catch (Exception ex)
        {
            source = null;
            ForgeFailure(ex);
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void Acquire(bool adb)
    {
        if (busy)
            return;
        try
        {
            string serial = null;
            string package = null;
            string label = "官服";
            if (adb)
            {
                using (AdbSelection picker = new AdbSelection(Log))
                {
                    if (picker.ShowDialog(this) != DialogResult.OK)
                        return;
                    if (picker.SelectedDevice == null) return;
                    serial = picker.SelectedDevice.Serial;
                    package = picker.SelectedDevice.Package;
                    label = Acquisition.ChannelName(package);
                }
            }

            string dest = NewFile("保存基础 APK", "三国杀OL-" + label + ".apk", ApkFilter, "apk");
            if (dest == null)
                return;
            string message = adb ? "正在从设备拉取基础 APK" : "正在下载官方基础 APK";
            BeginInput(dest, ForgeState.Acquiring, message);
            Log(message);
            await Task.Run(delegate
            {
                if (adb)
                    Acquisition.Pull(serial, package, dest, Log);
                else
                    Acquisition.OfficialDownload(dest, Log);
            });
            forgeCanvas.SetForgeState(ForgeState.Inspecting, ForgeStage.VerifyBase, 0f, "正在识别获取的 APK");
            SetSummary("正在识别获取的 APK", ForgeColors.Gold);
            await InspectCore(dest);
        }
        catch (Exception ex)
        {
            source = null;
            ForgeFailure(ex);
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void Build()
    {
        if (busy || source == null)
            return;
        try
        {
            string input = source;
            string suggestion = Path.Combine(Path.GetDirectoryName(input),
                Path.GetFileNameWithoutExtension(input) + "-工具箱.apk");
            string dest = NewFile("保存注入后的 APK", suggestion, ApkFilter, "apk");
            if (dest == null)
                return;
            dest = Path.GetFullPath(dest);
            if (string.Equals(input, dest, StringComparison.OrdinalIgnoreCase))
            {
                MessageBox.Show(this, "请为成品选择另一个文件名，以保留基础 APK。",
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            SetBusy(true);
            deadline = null;
            forgeCanvas.SetScriptVersion("");
            StageAt(ForgeStage.VerifyBase, 0.15f, "准备验证基础 APK");
            make.Text = "正在锻造…";
            Log("开始锻造 " + Path.GetFileName(input));
            await Task.Run(delegate { Modifier.Engine("build", input, dest, Identity.DefaultFolder, Log,
                (pkg,sha) => (bool)Invoke(new Func<bool>(() =>
                    MessageBox.Show(this, "尚未收录此渠道的发行证书。请与可信原包核对，来源不明请取消。\n包名 "+pkg+
                        "\n证书 SHA-256 "+sha+"\n仅本次信任并制作？", "确认新渠道来源",
                        MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2)==DialogResult.Yes))); });
            if (!File.Exists(dest))
                throw new IOException("引擎已结束，但未找到成品文件。");
            lastOutput = dest;
            forgeCanvas.SetOutputName(Path.GetFileName(dest));
            string complete = string.IsNullOrEmpty(deadline) ? "成品已签名 · 启用需联网核验" :
                "成品已签名 · 首次联网核验截止 " + deadline;
            forgeCanvas.SetForgeState(ForgeState.Completed, ForgeStage.VerifyOutput, 1f, complete);
            SetSummary(complete, ForgeColors.Jade);
            Log("成品已保存到 " + dest);
        }
        catch (Exception ex)
        {
            ForgeFailure(ex);
        }
        finally
        {
            SetBusy(false);
        }
    }

    private void OpenFolder()
    {
        if (busy || lastOutput == null)
            return;
        try
        {
            using (Process process = Process.Start("explorer.exe", "/select," + Modifier.Quote(lastOutput))) { }
        }
        catch (Exception ex)
        {
            Log("无法打开成品目录。" + ex.Message);
        }
    }

    private async void GetScript()
    {
        if (busy)
            return;
        try
        {
            string dest = NewFile("保存 GitHub 最新通用脚本", "sgsol-toolbox.user.js",
                "用户脚本 (*.js)|*.js", "js");
            if (dest == null)
                return;
            SetBusy(true);
            await Task.Run(delegate { Modifier.Engine("script", dest, null, null, Log); });
            Log("工具箱脚本已保存到 " + dest);
        }
        catch (Exception ex)
        {
            Log("下载脚本失败。" + ex.Message);
        }
        finally
        {
            SetBusy(false);
        }
    }

    private async void ManageKey(bool restoring)
    {
        if (busy)
            return;
        try
        {
            string path;
            if (restoring)
            {
                using (OpenFileDialog file = new OpenFileDialog())
                {
                    file.Title = "选择个人签名备份";
                    file.Filter = KeyFilter;
                    file.RestoreDirectory = true;
                    file.CheckFileExists = true;
                    if (file.ShowDialog(this) != DialogResult.OK)
                        return;
                    path = file.FileName;
                }
            }
            else
            {
                path = NewFile("保存个人签名备份", "三国杀OL个人签名.pfx", KeyFilter, "pfx");
                if (path == null)
                    return;
            }

            string password = KeyPassword(restoring);
            if (password == null)
                return;
            SetBusy(true);
            await Task.Run(delegate
            {
                if (restoring)
                    Identity.Restore(Identity.DefaultFolder, path, password);
                else
                    Identity.Backup(Identity.DefaultFolder, path, password);
            });
            Log(restoring ? "个人签名已恢复。" : "个人签名已备份到 " + path);
        }
        catch (Exception ex)
        {
            Log((restoring ? "恢复签名失败。" : "备份签名失败。") + ex.Message);
        }
        finally
        {
            SetBusy(false);
        }
    }

    private string KeyPassword(bool restoring)
    {
        using (Form dialog = new Form())
        {
            dialog.Text = restoring ? "恢复签名" : "备份签名";
            dialog.Font = uiFont;
            dialog.BackColor = ForgeColors.Window;
            dialog.ForeColor = ForgeColors.Text;
            dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
            dialog.MaximizeBox = false;
            dialog.MinimizeBox = false;
            dialog.ShowInTaskbar = false;
            dialog.StartPosition = FormStartPosition.CenterParent;
            dialog.ClientSize = new Size(388, restoring ? 135 : 176);

            Label prompt = new Label();
            prompt.SetBounds(14, 11, 359, 24);
            prompt.Text = restoring ? "输入备份密码，恢复此备份中的个人签名。" : "为个人签名备份设置密码。";
            dialog.Controls.Add(prompt);
            TextBox password = new TextBox();
            password.SetBounds(15, 41, 357, 26);
            password.UseSystemPasswordChar = true;
            password.AccessibleName = "备份密码";
            dialog.Controls.Add(password);

            TextBox confirmation = null;
            if (!restoring)
            {
                Label again = new Label();
                again.Text = "确认密码";
                again.SetBounds(15, 78, 77, 24);
                dialog.Controls.Add(again);
                confirmation = new TextBox();
                confirmation.SetBounds(94, 75, 278, 26);
                confirmation.UseSystemPasswordChar = true;
                confirmation.AccessibleName = "确认密码";
                dialog.Controls.Add(confirmation);
            }

            Button ok = new Button();
            Button cancel = new Button();
            StyleButton(ok, restoring ? "恢复签名" : "保存备份", true);
            StyleButton(cancel, "取消", false);
            ok.Dock = cancel.Dock = DockStyle.None;
            ok.SetBounds(186, dialog.ClientSize.Height - 46, 91, 32);
            cancel.SetBounds(283, dialog.ClientSize.Height - 46, 89, 32);
            cancel.DialogResult = DialogResult.Cancel;
            dialog.Controls.Add(ok);
            dialog.Controls.Add(cancel);
            dialog.AcceptButton = ok;
            dialog.CancelButton = cancel;
            ok.Click += delegate
            {
                if (password.TextLength == 0)
                {
                    password.Focus();
                    return;
                }
                if (confirmation != null && confirmation.Text != password.Text)
                {
                    MessageBox.Show(dialog, "两次输入的密码不同。", dialog.Text,
                        MessageBoxButtons.OK, MessageBoxIcon.Information);
                    confirmation.SelectAll();
                    confirmation.Focus();
                    return;
                }
                dialog.DialogResult = DialogResult.OK;
            };
            dialog.Shown += delegate { password.Focus(); };
            return dialog.ShowDialog(this) == DialogResult.OK ? password.Text : null;
        }
    }

    private readonly List<string> logHistory = new List<string>();
    private Func<string> diagnosticState;
    private Func<string> diagnosticStage;
    private Func<float> diagnosticProgress;
    private Func<string> diagnosticBaseApk;
    private Func<string> diagnosticOutputApk;

    private void RecordDiagnosticLines(string value)
    {
        string[] lines = (value ?? "").Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        string stamp = DateTime.Now.ToString("[HH:mm:ss] ", System.Globalization.CultureInfo.InvariantCulture);
        int count = lines.Length;
        if (count > 1 && lines[count - 1].Length == 0)
            count--;
        lock (logHistory)
        {
            for (int i = Math.Max(0, count - 600); i < count; i++)
                logHistory.Add(stamp + lines[i]);
            if (logHistory.Count > 600)
                logHistory.RemoveRange(0, logHistory.Count - 600);
        }
    }

    private void InstallDiagnosticConsole(Control logFrame, ForgeButton aiSkill, ForgeButton copyLog,
        Func<string> readState, Func<string> readStage, Func<float> readProgress,
        Func<string> readBaseApk, Func<string> readOutputApk)
    {
        diagnosticState = readState;
        diagnosticStage = readStage;
        diagnosticProgress = readProgress;
        diagnosticBaseApk = readBaseApk;
        diagnosticOutputApk = readOutputApk;

        TableLayoutPanel console = DiagnosticUi.Rows(new RowStyle(SizeType.Absolute, 32),
            new RowStyle(SizeType.Percent, 100));
        TableLayoutPanel toolbar = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, Margin = Padding.Empty, Padding = Padding.Empty,
            ColumnCount = 3, RowCount = 1, BackColor = ForgeColors.Panel
        };
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        toolbar.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        toolbar.Controls.Add(DiagnosticUi.Label("运行日志 · 可一键复制给 AI 工具 Debug",
            ForgeColors.Muted), 0, 0);

        aiSkill.Text = "AI Skill 指南";
        copyLog.Text = "复制日志（供 AI Debug）";
        foreach (Button b in new Button[] { aiSkill, copyLog })
        {
            b.AutoSize = true;
            b.Margin = new Padding(3, 1, 2, 1);
            b.Dock = DockStyle.Fill;
        }
        toolbar.Controls.Add(aiSkill, 1, 0);
        toolbar.Controls.Add(copyLog, 2, 0);

        logFrame.SuspendLayout();
        try
        {
            TableLayoutPanel parentTable = logFrame as TableLayoutPanel;
            TableLayoutPanelCellPosition position = new TableLayoutPanelCellPosition(0, 0);
            int rowSpan = 1;
            int columnSpan = 1;
            if (parentTable != null && details.Parent == parentTable)
            {
                position = parentTable.GetCellPosition(details);
                rowSpan = parentTable.GetRowSpan(details);
                columnSpan = parentTable.GetColumnSpan(details);
            }
            console.Controls.Add(toolbar, 0, 0);
            details.Dock = DockStyle.Fill;
            console.Controls.Add(details, 0, 1);
            if (parentTable != null && position.Column >= 0 && position.Row >= 0)
            {
                parentTable.Controls.Add(console, position.Column, position.Row);
                parentTable.SetRowSpan(console, rowSpan);
                parentTable.SetColumnSpan(console, columnSpan);
            }
            else
                logFrame.Controls.Add(console);
            console.BringToFront();
        }
        finally
        {
            logFrame.ResumeLayout(true);
        }

        DiagnosticUi.BindCopy(this, copyLog, BuildDiagnosticReport);
        aiSkill.Click += delegate
        {
            using (AiAssistDialog dialog = new AiAssistDialog(BuildDiagnosticReport))
                dialog.ShowDialog(this);
        };
        Log("提示：支持拖入原包，或点「从 ADB 拉取」自动识别主流模拟器（MuMu/雷电/夜神/逍遥/蓝叠/WSA）及 USB 真机。");
        Log("AI 助手提示：点上方「AI Skill 指南」或「复制日志（供 AI Debug）」，可搭配 sgsol-apk-injector Skill 让 AI 自动排障。");
    }

    internal string BuildDiagnosticReport()
    {
        string[] history;
        lock (logHistory)
            history = logHistory.ToArray();
        string adbPath;
        bool exists = Acquisition.HasAdb(out adbPath);
        return DiagnosticHelper.BuildReport(
            diagnosticState == null ? "" : diagnosticState(),
            diagnosticStage == null ? "" : diagnosticStage(),
            diagnosticProgress == null ? float.NaN : diagnosticProgress(),
            diagnosticBaseApk == null ? "" : diagnosticBaseApk(),
            summary.Text, diagnosticOutputApk == null ? "" : diagnosticOutputApk(),
            adbPath, exists, history);
    }

    internal Form CreateAiAssistDialogForTest()
    {
        return new AiAssistDialog(BuildDiagnosticReport);
    }

    internal Form CreateAdbSelectionForTest()
    {
        return new AdbSelection(Log);
    }

    internal sealed class AdbSelection : Form
    {
        private readonly Action<string> mainLog;
        private readonly NumericUpDown port = new NumericUpDown();
        private readonly ListBox items = new ListBox();
        private readonly TextBox adbLog = DiagnosticUi.ConsoleBox();
        private readonly Label status = DiagnosticUi.Label("等待扫描", ForgeColors.Muted);
        private readonly Button scan = DiagnosticUi.Button("刷新设备", false);
        private readonly Button choose = DiagnosticUi.Button("拉取选中原包", true);
        private readonly Button copyAdbLog = DiagnosticUi.Button("复制 ADB 日志（供 AI Debug）", false);
        private readonly Font dialogFont = new Font("Microsoft YaHei UI", 9f);
        private int generation;
        private bool preview;
        private bool scanning;

        internal Acquisition.Device SelectedDevice
        {
            get { return items.SelectedItem as Acquisition.Device; }
        }

        internal AdbSelection(Action<string> log)
        {
            mainLog = log ?? delegate(string ignored) { };
            Text = "从 ADB 拉取原包";
            Font = dialogFont;
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(650, 440);
            MinimumSize = new Size(560, 390);
            StartPosition = FormStartPosition.CenterParent;
            ShowInTaskbar = false;
            MaximizeBox = false;
            BackColor = ForgeColors.Window;
            ForeColor = ForgeColors.Text;
            Padding = new Padding(10);

            TableLayoutPanel layout = DiagnosticUi.Rows(
                new RowStyle(SizeType.Absolute, 36), new RowStyle(SizeType.Absolute, 38),
                new RowStyle(SizeType.Percent, 48), new RowStyle(SizeType.Absolute, 24),
                new RowStyle(SizeType.Percent, 52), new RowStyle(SizeType.Absolute, 40));
            layout.Padding = new Padding(8, 2, 8, 2);
            Controls.Add(layout);
            layout.Controls.Add(DiagnosticUi.Label(
                "自动识别主流模拟器（MuMu / 雷电 / 夜神 / 逍遥 / 蓝叠 / WSA）端口与 USB 调试真机",
                ForgeColors.Cyan), 0, 0);

            FlowLayoutPanel ports = DiagnosticUi.Bar(FlowDirection.LeftToRight);
            Label portLabel = DiagnosticUi.Label("自定义端口（0 = 自动探测）", ForgeColors.Text);
            portLabel.Dock = DockStyle.None;
            portLabel.AutoSize = true;
            portLabel.Margin = new Padding(0, 6, 4, 0);
            ports.Controls.Add(portLabel);
            port.Minimum = 0;
            port.Maximum = 65535;
            port.Width = 78;
            port.BackColor = ForgeColors.Console;
            port.ForeColor = ForgeColors.Text;
            port.Margin = new Padding(2, 3, 8, 0);
            ports.Controls.Add(port);
            ports.Controls.Add(scan);
            layout.Controls.Add(ports, 0, 1);

            items.Dock = DockStyle.Fill;
            items.IntegralHeight = false;
            items.HorizontalScrollbar = true;
            items.BackColor = ForgeColors.Console;
            items.ForeColor = ForgeColors.Text;
            items.BorderStyle = BorderStyle.FixedSingle;
            items.Margin = Padding.Empty;
            layout.Controls.Add(items, 0, 2);
            layout.Controls.Add(DiagnosticUi.Label("ADB 扫描日志", ForgeColors.Jade), 0, 3);
            layout.Controls.Add(adbLog, 0, 4);

            TableLayoutPanel bottom = new TableLayoutPanel
            {
                Dock = DockStyle.Fill, ColumnCount = 4, RowCount = 1,
                Margin = Padding.Empty, Padding = new Padding(0, 4, 0, 0),
                BackColor = ForgeColors.Panel
            };
            bottom.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            bottom.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            bottom.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            bottom.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            bottom.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            Button cancel = DiagnosticUi.Button("取消", false);
            cancel.DialogResult = DialogResult.Cancel;
            bottom.Controls.Add(copyAdbLog, 0, 0);
            bottom.Controls.Add(status, 1, 0);
            bottom.Controls.Add(choose, 2, 0);
            bottom.Controls.Add(cancel, 3, 0);
            layout.Controls.Add(bottom, 0, 5);
            CancelButton = cancel;
            AcceptButton = choose;
            choose.Enabled = false;

            DiagnosticUi.BindCopy(this, copyAdbLog, BuildAdbReport);
            choose.Click += delegate
            {
                if (!scanning && SelectedDevice != null)
                    DialogResult = DialogResult.OK;
            };
            items.SelectedIndexChanged += delegate { choose.Enabled = !scanning && SelectedDevice != null; };
            items.DoubleClick += delegate { if (choose.Enabled) choose.PerformClick(); };
            scan.Click += delegate { preview = false; StartScan(); };
            Shown += delegate { if (!preview) StartScan(); };
        }

        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            if (disposing)
                dialogFont.Dispose();
        }

        private string BuildAdbReport()
        {
            string path;
            bool exists = Acquisition.HasAdb(out path);
            return DiagnosticHelper.BuildReport("ADB 扫描", status.Text, float.NaN,
                "", "可拉取原包：" + items.Items.Count, "", path, exists, adbLog.Lines);
        }

        private void LogAdb(string msg)
        {
            string stamp = DateTime.Now.ToString("[HH:mm:ss] ",
                System.Globalization.CultureInfo.InvariantCulture);
            using (System.IO.StringReader reader = new System.IO.StringReader(msg ?? ""))
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    adbLog.AppendText(stamp + line + Environment.NewLine);
                    mainLog(line);
                }
            }
        }

        private void Populate(IList<Acquisition.Device> devices)
        {
            items.BeginUpdate();
            try
            {
                items.Items.Clear();
                if (devices != null)
                    foreach (Acquisition.Device deviceEntry in devices)
                        if (deviceEntry != null)
                            items.Items.Add(deviceEntry);
                if (items.Items.Count > 0)
                    items.SelectedIndex = 0;
            }
            finally
            {
                items.EndUpdate();
            }
        }

        private void SetScanning(bool value)
        {
            scanning = value;
            scan.Enabled = !value;
            port.Enabled = !value;
            choose.Enabled = !value && SelectedDevice != null;
        }

        private bool CurrentScan(int number)
        {
            return generation == number && !IsDisposed && !Disposing && !preview;
        }

        private async void StartScan()
        {
            if (scanning || IsDisposed || Disposing)
                return;
            int number = ++generation;
            int customPort = Decimal.ToInt32(port.Value);
            Populate(null);
            SetScanning(true);
            status.Text = "正在扫描…";
            LogAdb(customPort == 0 ? "开始自动扫描设备。" : "开始扫描，自定义端口：" + customPort);

            // 在 UI 线程创建 Progress，后台 ADB 操作只向该上下文提交消息。
            IProgress<string> progress = new Progress<string>(delegate(string line)
            {
                if (CurrentScan(number))
                    LogAdb(line);
            });
            try
            {
                List<Acquisition.Device> result = await System.Threading.Tasks.Task.Run(
                    delegate { return Acquisition.Discover(customPort, progress.Report); });
                if (!CurrentScan(number))
                    return;
                Populate(result);
                status.Text = result.Count == 0 ? "未找到可拉取原包" : "找到 " + result.Count + " 个原包";
                LogAdb(status.Text);
            }
            catch (Exception ex)
            {
                if (CurrentScan(number))
                {
                    status.Text = "扫描失败";
                    LogAdb("ADB 扫描失败：" + ex.Message);
                }
            }
            finally
            {
                if (CurrentScan(number))
                    SetScanning(false);
            }
        }

        internal void SetTestPreviewDevices(IList<Acquisition.Device> devices,
            string scanNotes, string statusText)
        {
            preview = true;
            generation++;
            SetScanning(false);
            adbLog.Clear();
            Populate(devices);
            if (!string.IsNullOrEmpty(scanNotes))
                LogAdb(scanNotes);
            status.Text = statusText ?? "";
            choose.Enabled = SelectedDevice != null;
        }
    }
}
