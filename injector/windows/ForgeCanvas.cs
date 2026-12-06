using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;

internal enum ForgeState
{
    Empty, Inspecting, Acquiring, Ready, Forging, Completed, Failed
}

internal enum ForgeStage
{
    None, VerifyBase, FetchScript, InjectPatch, SignPersonal, VerifyOutput
}

internal static class ForgeColors
{
    internal static readonly Color Window = Color.FromArgb(20, 24, 32);
    internal static readonly Color Panel = Color.FromArgb(28, 34, 45);
    internal static readonly Color Border = Color.FromArgb(47, 56, 71);
    internal static readonly Color Amber = Color.FromArgb(242, 159, 61);
    internal static readonly Color Gold = Color.FromArgb(255, 203, 107);
    internal static readonly Color Cyan = Color.FromArgb(79, 209, 197);
    internal static readonly Color Jade = Color.FromArgb(61, 214, 140);
    internal static readonly Color Error = Color.FromArgb(224, 90, 90);
    internal static readonly Color Text = Color.FromArgb(232, 238, 245);
    internal static readonly Color Muted = Color.FromArgb(148, 163, 184);
    internal static readonly Color Console = Color.FromArgb(15, 19, 25);
    internal static readonly Color ConsoleText = Color.FromArgb(213, 221, 232);
    internal static readonly Color Button = Color.FromArgb(31, 39, 53);
    internal static readonly Color ButtonBorder = Color.FromArgb(51, 65, 85);
    internal static readonly Color Recess = Color.FromArgb(24, 30, 41);

    internal static Color Blend(Color a, Color b, float amount)
    {
        float t = Math.Max(0f, Math.Min(1f, amount));
        return Color.FromArgb(
            (int)(a.R + (b.R - a.R) * t),
            (int)(a.G + (b.G - a.G) * t),
            (int)(a.B + (b.B - a.B) * t));
    }
}

internal sealed class ForgeCanvas : Control
{
    private const float ArtWidth = 880f;
    private const float ArtHeight = 282f;

    private static readonly RectangleF BaseCard = new RectangleF(12, 14, 194, 170);
    private static readonly RectangleF ScriptCard = new RectangleF(246, 14, 169, 170);
    private static readonly RectangleF ProductCard = new RectangleF(665, 14, 203, 170);
    private static readonly string[] StageNames =
        { "1 验坯", "2 取铭", "3 淬注", "4 落印", "5 成器" };

    private readonly Font titleFont = ArtFont(15f, FontStyle.Bold);
    private readonly Font bodyFont = ArtFont(13f, FontStyle.Regular);
    private readonly Font smallFont = ArtFont(12f, FontStyle.Regular);
    private readonly Font badgeFont = ArtFont(12f, FontStyle.Bold);
    private readonly Font numberFont = ArtFont(16f, FontStyle.Bold);
    private readonly System.Windows.Forms.Timer timer;
    private readonly Stopwatch clock = new Stopwatch();

    private sealed class Particle
    {
        internal float X, Y, VX, VY, Age, Life, Size;
        internal bool Jade;
    }

    private readonly List<Particle> sparks = new List<Particle>();
    private readonly List<Particle> motes = new List<Particle>();
    private Random random = new Random(7391);
    private ForgeState state = ForgeState.Empty;
    private ForgeStage stage = ForgeStage.None;
    private string channel = "";
    private string version = "";
    private string baseName = "";
    private string scriptVersion = "";
    private string outputName = "";
    private string statusText = "等待基础 APK";
    private float targetProgress, displayProgress, phase, anvilRecoil, quench, moteTime;
    private float hammerAngle = 28f;
    private double elapsed;
    private bool dragHover, baseHover, outputHover;
    private bool interactionEnabled = true;

    internal event EventHandler BaseClicked;
    internal event EventHandler OutputClicked;

    internal ForgeState State { get { return state; } }
    internal ForgeStage Stage { get { return stage; } }
    internal float Progress { get { return displayProgress; } }
    internal float HammerAngle { get { return hammerAngle; } }
    internal int SparkCount { get { return sparks.Count; } }

    internal ForgeCanvas()
    {
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint |
            ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        DoubleBuffered = true;
        BackColor = ForgeColors.Panel;
        AllowDrop = true;
        TabStop = false;
        AccessibleName = "APK 锻造台";
        clock.Start();
        timer = new System.Windows.Forms.Timer();
        timer.Interval = 28;
        timer.Tick += Tick;
        timer.Start();
    }

    private static Font ArtFont(float size, FontStyle style)
    {
        return new Font("Microsoft YaHei UI", size, style, GraphicsUnit.Pixel);
    }

    private void Tick(object sender, EventArgs e)
    {
        float dt = (float)clock.Elapsed.TotalSeconds;
        clock.Restart();
        if (!Visible || !IsHandleCreated)
            return;
        Form form = FindForm();
        if (form != null && form.WindowState == FormWindowState.Minimized)
            return;
        StepAnimation(dt);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Stop();
            timer.Dispose();
            clock.Stop();
            titleFont.Dispose();
            bodyFont.Dispose();
            smallFont.Dispose();
            badgeFont.Dispose();
            numberFont.Dispose();
        }
        base.Dispose(disposing);
    }

    internal void SetInteractionEnabled(bool value)
    {
        interactionEnabled = value;
        if (!value)
        {
            baseHover = false;
            outputHover = false;
            dragHover = false;
            Cursor = Cursors.Default;
        }
        Invalidate();
    }

    internal void SetDragHover(bool value)
    {
        value = value && interactionEnabled;
        if (dragHover == value)
            return;
        dragHover = value;
        Invalidate();
    }

    internal void SetBaseInfo(string newChannel, string newVersion, string name)
    {
        channel = newChannel ?? "";
        version = VersionText(newVersion);
        baseName = name ?? "";
        Invalidate();
    }

    internal void SetScriptVersion(string value)
    {
        scriptVersion = VersionText(value);
        Invalidate();
    }

    internal void SetOutputName(string value)
    {
        outputName = value ?? "";
        Invalidate();
    }

    private static string VersionText(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
            return "";
        return "v" + value.Trim().TrimStart('v', 'V');
    }

    private static float Unit(float value)
    {
        return float.IsNaN(value) ? 0f : Math.Max(0f, Math.Min(1f, value));
    }

    internal void SetForgeState(ForgeState value, ForgeStage currentStage,
        float progress, string message)
    {
        bool entering = value != state;
        state = value;
        stage = currentStage;
        statusText = message ?? "";
        targetProgress = Unit(progress);

        if (entering)
        {
            sparks.Clear();
            motes.Clear();
            moteTime = 0f;
            anvilRecoil = 0f;
            quench = 0f;
            phase = 0.32f;
            if (state == ForgeState.Forging)
            {
                displayProgress = 0f;
                outputName = "";
            }
            else if (state == ForgeState.Completed)
            {
                targetProgress = 1f;
                displayProgress = 1f;
                quench = 1f;
                Burst(767f, 83f, 36, true);
                Burst(525f, 108f, 15, false);
            }
            else
            {
                displayProgress = targetProgress;
            }
        }
        hammerAngle = Pose();
        Invalidate();
    }

    internal void SetDebugPreviewState(ForgeState newState, ForgeStage newStage,
        float progress, string channel, string version, string baseName,
        string scriptVersion, string outputName, string statusText)
    {
        random = new Random(7391);
        elapsed = 0.85;
        phase = 0.53f;
        anvilRecoil = 0f;
        moteTime = 0f;
        quench = 0f;
        dragHover = baseHover = outputHover = false;
        Cursor = Cursors.Default;
        sparks.Clear();
        motes.Clear();
        state = newState;
        stage = newStage;
        this.channel = channel ?? "";
        this.version = VersionText(version);
        this.baseName = baseName ?? "";
        this.scriptVersion = VersionText(scriptVersion);
        this.outputName = outputName ?? "";
        this.statusText = statusText ?? "";
        targetProgress = displayProgress = Unit(progress);
        hammerAngle = Pose();

        if (state == ForgeState.Forging || state == ForgeState.Completed)
        {
            Burst(525f, 107f, 22, false);
            if (state == ForgeState.Completed)
            {
                quench = 0.78f;
                Burst(767f, 83f, 30, true);
            }
            for (int i = 0; i < 9; ++i)
                AddMote();
            for (int i = 0; i < 5; ++i)
            {
                MoveParticles(sparks, 0.026f, false);
                MoveParticles(motes, 0.026f, true);
            }
        }
        clock.Restart();
        Invalidate();
    }

    private static float Ease(float t)
    {
        t = Unit(t);
        return t * t * (3f - 2f * t);
    }

    private float Pose()
    {
        if (state != ForgeState.Forging)
            return state == ForgeState.Completed ? 45f : 28f + 1.4f * Wave(1.25);
        if (phase < 0.13f)
            return 8f * (float)Math.Sin(Math.PI * phase / 0.13f);
        if (phase < 0.73f)
            return 65f * Ease((phase - 0.13f) / 0.60f);
        return 65f * (1f - Ease((phase - 0.77f) / 0.23f));
    }

    private float Wave(double speed)
    {
        return (float)Math.Sin(elapsed * speed);
    }

    private float RandomRange(float min, float max)
    {
        return min + (float)random.NextDouble() * (max - min);
    }

    private void Burst(float x, float y, int count, bool jade)
    {
        for (int i = 0; i < count; ++i)
        {
            float angle = RandomRange(-2.96f, -0.19f);
            float speed = RandomRange(42f, jade ? 130f : 161f);
            sparks.Add(new Particle {
                X = x + RandomRange(-3f, 3f), Y = y,
                VX = (float)Math.Cos(angle) * speed,
                VY = (float)Math.Sin(angle) * speed,
                Life = RandomRange(0.32f, 0.85f),
                Size = RandomRange(1f, 2.35f),
                Jade = jade && i % 3 != 0
            });
        }
    }

    private void AddMote()
    {
        motes.Add(new Particle {
            X = RandomRange(501f, 554f), Y = RandomRange(139f, 152f),
            VX = RandomRange(-10f, 10f), VY = RandomRange(-38f, -16f),
            Size = RandomRange(0.9f, 2.2f), Life = RandomRange(0.65f, 1.5f)
        });
    }

    private static void MoveParticles(List<Particle> particles, float dt, bool rising)
    {
        for (int i = particles.Count - 1; i >= 0; --i)
        {
            Particle p = particles[i];
            p.Age += dt;
            if (p.Age >= p.Life)
            {
                particles.RemoveAt(i);
                continue;
            }
            p.X += p.VX * dt;
            p.Y += p.VY * dt;
            p.VY += (rising ? -5f : 226f) * dt;
        }
    }

    internal void StepAnimation(float dt)
    {
        if (float.IsNaN(dt) || dt < 0f)
            dt = 0f;
        dt = Math.Min(0.05f, dt);
        elapsed += dt;
        displayProgress += (targetProgress - displayProgress) *
            (1f - (float)Math.Exp(-7.5f * dt));
        if (Math.Abs(targetProgress - displayProgress) < 0.0005f)
            displayProgress = targetProgress;
        anvilRecoil *= (float)Math.Exp(-17f * dt);
        quench *= (float)Math.Exp(-2.4f * dt);

        MoveParticles(sparks, dt, false);
        MoveParticles(motes, dt, true);
        if (state == ForgeState.Forging)
        {
            phase += dt * 1.34f;
            if (phase >= 1f)
            {
                phase -= 1f;
                anvilRecoil = 4f;
                Burst(525f, 108f, 21, false);
            }
            moteTime += dt;
            while (moteTime >= 0.073f)
            {
                moteTime -= 0.073f;
                AddMote();
            }
        }
        hammerAngle = Pose();
        Invalidate();
    }

    private float ArtScale()
    {
        return Math.Min(ClientSize.Width / ArtWidth, ClientSize.Height / ArtHeight);
    }

    private PointF ArtPoint(Point point)
    {
        float scale = ArtScale();
        if (scale <= 0f)
            return new PointF(-1f, -1f);
        return new PointF(
            (point.X - (ClientSize.Width - ArtWidth * scale) / 2f) / scale,
            (point.Y - (ClientSize.Height - ArtHeight * scale) / 2f) / scale);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        PointF p = ArtPoint(e.Location);
        bool left = interactionEnabled && BaseCard.Contains(p);
        bool right = interactionEnabled && state == ForgeState.Completed && ProductCard.Contains(p);
        if (left == baseHover && right == outputHover)
            return;
        baseHover = left;
        outputHover = right;
        Cursor = left || right ? Cursors.Hand : Cursors.Default;
        Invalidate();
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        baseHover = outputHover = false;
        Cursor = Cursors.Default;
        Invalidate();
    }

    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e);
        if (e.Button != MouseButtons.Left || !interactionEnabled)
            return;
        PointF p = ArtPoint(e.Location);
        EventHandler handler = BaseCard.Contains(p) ? BaseClicked :
            (state == ForgeState.Completed && ProductCard.Contains(p) ? OutputClicked : null);
        if (handler != null)
            handler(this, EventArgs.Empty);
    }

    private static GraphicsPath RoundPath(RectangleF r, float radius)
    {
        float d = Math.Min(radius * 2f, Math.Min(r.Width, r.Height));
        GraphicsPath path = new GraphicsPath();
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static void Plate(Graphics g, RectangleF r, float radius,
        Color top, Color bottom, Color border, float width)
    {
        using (GraphicsPath path = RoundPath(r, radius))
        using (LinearGradientBrush fill = new LinearGradientBrush(r, top, bottom, 90f))
        using (Pen edge = new Pen(border, width))
        {
            g.FillPath(fill, path);
            g.DrawPath(edge, path);
        }
    }

    private static void Glow(Graphics g, float x, float y, float rx, float ry, Color color, int alpha)
    {
        if (alpha <= 0)
            return;
        using (GraphicsPath path = new GraphicsPath())
        {
            path.AddEllipse(x - rx, y - ry, rx * 2f, ry * 2f);
            using (PathGradientBrush brush = new PathGradientBrush(path))
            {
                brush.CenterColor = Color.FromArgb(Math.Min(255, alpha), color);
                brush.SurroundColors = new Color[] { Color.FromArgb(0, color) };
                g.FillPath(brush, path);
            }
        }
    }

    private static void Line(Graphics g, Color color, float width,
        float x1, float y1, float x2, float y2)
    {
        using (Pen pen = new Pen(color, width))
        {
            pen.StartCap = LineCap.Round;
            pen.EndCap = LineCap.Round;
            g.DrawLine(pen, x1, y1, x2, y2);
        }
    }

    private static void Dot(Graphics g, Color color, float x, float y, float radius)
    {
        using (SolidBrush brush = new SolidBrush(color))
            g.FillEllipse(brush, x - radius, y - radius, radius * 2f, radius * 2f);
    }

    private static void Ring(Graphics g, Color color, float x, float y, float r, float width)
    {
        using (Pen pen = new Pen(color, width))
            g.DrawEllipse(pen, x - r, y - r, 2f * r, 2f * r);
    }

    private static void Polygon(Graphics g, Color fill, Color border, params PointF[] points)
    {
        using (SolidBrush brush = new SolidBrush(fill))
        using (Pen pen = new Pen(border, 1.1f))
        {
            pen.LineJoin = LineJoin.Round;
            g.FillPolygon(brush, points);
            g.DrawPolygon(pen, points);
        }
    }

    private static PointF P(float x, float y)
    {
        return new PointF(x, y);
    }

    private static void Caption(Graphics g, string text, Font font, Color color,
        RectangleF rect, bool filename)
    {
        using (StringFormat format = new StringFormat())
        using (SolidBrush brush = new SolidBrush(color))
        {
            format.Alignment = StringAlignment.Center;
            format.LineAlignment = StringAlignment.Center;
            format.FormatFlags = StringFormatFlags.NoWrap;
            format.Trimming = filename ? StringTrimming.EllipsisPath : StringTrimming.EllipsisCharacter;
            g.DrawString(text ?? "", font, brush, rect, format);
        }
    }

    private void Pill(Graphics g, RectangleF r, string text, Color accent)
    {
        Plate(g, r, r.Height / 2f, ForgeColors.Blend(ForgeColors.Panel, accent, 0.16f),
            ForgeColors.Recess, ForgeColors.Blend(ForgeColors.Border, accent, 0.65f), 1f);
        Caption(g, text, badgeFont, accent, r, false);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        Graphics g = e.Graphics;
        g.Clear(ForgeColors.Panel);
        if (ClientSize.Width < 2 || ClientSize.Height < 2)
            return;

        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        using (LinearGradientBrush wall = new LinearGradientBrush(ClientRectangle,
            Color.FromArgb(30, 37, 49), Color.FromArgb(19, 24, 32), 90f))
            g.FillRectangle(wall, ClientRectangle);

        float scale = ArtScale();
        GraphicsState original = g.Save();
        g.TranslateTransform((ClientSize.Width - ArtWidth * scale) / 2f,
            (ClientSize.Height - ArtHeight * scale) / 2f);
        g.ScaleTransform(scale, scale);
        using (Pen seam = new Pen(Color.FromArgb(32, ForgeColors.ButtonBorder), 0.8f))
        {
            for (int x = 0; x <= 880; x += 22)
                g.DrawLine(seam, x, 0, x, 209);
            for (int y = 8; y < 210; y += 22)
                g.DrawLine(seam, 0, y, 880, y);
        }

        bool hot = state == ForgeState.Forging;
        Glow(g, 529, 134, 125, 78, ForgeColors.Amber, hot ? 78 : 28);
        DrawStream(g, P(166, 180), P(260, 219), P(435, 202), P(519, 110),
            ForgeColors.Amber, ForgeColors.Gold, 0.08f);
        DrawStream(g, P(412, 100), P(450, 88), P(469, 151), P(524, 109),
            ForgeColors.Cyan, ForgeColors.Cyan, 0.47f);
        DrawStream(g, P(551, 110), P(592, 137), P(628, 94), P(664, 103),
            ForgeColors.Gold, ForgeColors.Jade, 0.76f);
        Color arrow = hot || state == ForgeState.Completed ? ForgeColors.Jade : ForgeColors.Muted;
        Line(g, arrow, 2.4f, 651, 97, 660, 103);
        Line(g, arrow, 2.4f, 652, 109, 660, 103);

        DrawBase(g);
        DrawPlus(g);
        DrawScript(g);
        DrawAnvil(g);
        DrawProduct(g);

        GraphicsState particleClip = g.Save();
        g.SetClip(new RectangleF(416, 3, 449, 160), CombineMode.Intersect);
        DrawParticles(g, motes, true);
        DrawParticles(g, sparks, false);
        g.Restore(particleClip);
        DrawTimeline(g);
        g.Restore(original);

        using (Pen border = new Pen(ForgeColors.Border))
            g.DrawRectangle(border, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }

    private static PointF Curve(PointF a, PointF b, PointF c, PointF d, float t)
    {
        float u = 1f - t;
        return P(u * u * u * a.X + 3f * u * u * t * b.X + 3f * u * t * t * c.X + t * t * t * d.X,
            u * u * u * a.Y + 3f * u * u * t * b.Y + 3f * u * t * t * c.Y + t * t * t * d.Y);
    }

    private void DrawStream(Graphics g, PointF a, PointF b, PointF c, PointF d,
        Color first, Color last, float offset)
    {
        bool hot = state == ForgeState.Forging;
        using (GraphicsPath path = new GraphicsPath())
        using (Pen halo = new Pen(Color.FromArgb(hot ? 46 : 12, first), hot ? 7f : 4f))
        using (LinearGradientBrush gradient = new LinearGradientBrush(a, d,
            Color.FromArgb(hot ? 192 : 60, first), Color.FromArgb(hot ? 215 : 52, last)))
        using (Pen core = new Pen(gradient, hot ? 2.2f : 1.1f))
        {
            path.AddBezier(a, b, c, d);
            g.DrawPath(halo, path);
            g.DrawPath(core, path);
        }
        if (!hot)
            return;
        for (int i = 0; i < 7; ++i)
        {
            float t = (float)((elapsed * 0.62 + offset + i / 7.0) % 1.0);
            PointF head = Curve(a, b, c, d, t);
            PointF tail = Curve(a, b, c, d, Math.Max(0f, t - 0.045f));
            Color tint = ForgeColors.Blend(first, last, t);
            Line(g, Color.FromArgb(145, tint), 3f, tail.X, tail.Y, head.X, head.Y);
            Dot(g, ForgeColors.Blend(tint, Color.White, 0.55f), head.X, head.Y, 1.7f);
        }
    }

    private void Card(Graphics g, RectangleF rect, string title, Color edge, bool lit)
    {
        if (lit)
        {
            RectangleF halo = rect;
            halo.Inflate(2f, 2f);
            using (GraphicsPath outline = RoundPath(halo, 11f))
            using (Pen pen = new Pen(Color.FromArgb(48, edge), 4f))
                g.DrawPath(pen, outline);
        }
        Plate(g, rect, 9f, Color.FromArgb(35, 43, 56), ForgeColors.Recess, edge, lit ? 1.7f : 1f);
        Caption(g, title, titleFont, ForgeColors.Text,
            new RectangleF(rect.X + 5, rect.Y + 5, rect.Width - 10, 29), false);
    }

    private void DrawBase(Graphics g)
    {
        bool lit = baseHover || dragHover;
        Card(g, BaseCard, "被锻造 · 基础 APK", lit ? ForgeColors.Gold : ForgeColors.Border, lit);
        Glow(g, 109, 84, 64, 47, ForgeColors.Amber, lit ? 103 : 36);
        Shield(g, 109, 84, false);
        if (baseName.Length == 0)
        {
            Caption(g, dragHover ? "松开以识别基础 APK" : "拖入或点击选择基础 APK",
                bodyFont, lit ? ForgeColors.Gold : ForgeColors.Muted,
                new RectangleF(17, 124, 184, 40), false);
            return;
        }

        Color tint = channel == "4399" ? Color.FromArgb(59, 130, 246) :
            (channel == "官服" ? Color.FromArgb(217, 78, 78) : ForgeColors.Muted);
        RectangleF badge = new RectangleF(23, 122, 66, 22);
        Plate(g, badge, 11f, ForgeColors.Blend(ForgeColors.Panel, tint, 0.7f),
            ForgeColors.Blend(ForgeColors.Recess, tint, 0.42f), ForgeColors.Amber, 1f);
        Caption(g, channel.Length == 0 ? "待识别" : channel, badgeFont, Color.White, badge, false);
        Pill(g, new RectangleF(95, 122, 100, 22),
            version.Length == 0 ? "版本待识别" : version, ForgeColors.Gold);
        Caption(g, baseName, smallFont, ForgeColors.Text, new RectangleF(20, 148, 178, 26), true);
    }

    private void DrawPlus(Graphics g)
    {
        Glow(g, 226, 96, 21, 22, ForgeColors.Amber, 78);
        Dot(g, ForgeColors.Recess, 226, 96, 12f);
        Ring(g, ForgeColors.Amber, 226, 96, 12f, 1.2f);
        Line(g, ForgeColors.Gold, 2.4f, 220, 96, 232, 96);
        Line(g, ForgeColors.Gold, 2.4f, 226, 90, 226, 102);
    }

    private void DrawScript(Graphics g)
    {
        bool active = state == ForgeState.Forging &&
            (stage == ForgeStage.FetchScript || stage == ForgeStage.InjectPatch);
        float breath = (1f + Wave(active ? 7.5 : 2.3)) / 2f;
        Color edge = active ? ForgeColors.Blend(ForgeColors.Cyan, ForgeColors.Gold, breath * 0.45f) :
            ForgeColors.Blend(ForgeColors.Border, ForgeColors.Cyan, 0.27f);
        Card(g, ScriptCard, "锻造物 · 工具箱脚本", edge, active);
        float y = 83f + Wave(2.3) * 2.1f;
        Glow(g, 330, y, 61, 43, ForgeColors.Cyan, (int)((active ? 115 : 48) + 28f * breath));
        GraphicsState saved = g.Save();
        g.TranslateTransform(330, y);
        g.RotateTransform(-7f);
        using (GraphicsPath paper = new GraphicsPath())
        {
            paper.AddBezier(-20, -25, -30, -25, -31, -13, -22, -12);
            paper.AddLine(-22, -12, -18, -12);
            paper.AddLine(-18, -12, -18, 19);
            paper.AddBezier(-18, 19, -18, 27, -12, 29, -7, 26);
            paper.AddLine(-7, 26, 21, 26);
            paper.AddBezier(21, 26, 29, 26, 30, 16, 22, 15);
            paper.AddLine(22, 15, 20, 15);
            paper.AddLine(20, 15, 20, -18);
            paper.AddBezier(20, -18, 20, -23, 17, -25, 12, -25);
            paper.CloseFigure();
            using (LinearGradientBrush ink = new LinearGradientBrush(
                new RectangleF(-30, -27, 60, 55), Color.FromArgb(37, 91, 96),
                Color.FromArgb(25, 48, 62), 35f))
            using (Pen rim = new Pen(ForgeColors.Cyan, 1.8f))
            {
                g.FillPath(ink, paper);
                g.DrawPath(rim, paper);
            }
        }
        Line(g, ForgeColors.Cyan, 1.4f, -16, -18, 13, -18);
        Line(g, ForgeColors.Cyan, 1.4f, -9, 18, 18, 18);
        Line(g, ForgeColors.Gold, 2.2f, -4, -7, -11, 0);
        Line(g, ForgeColors.Gold, 2.2f, -11, 0, -4, 7);
        Line(g, ForgeColors.Cyan, 2.2f, 6, -7, 13, 0);
        Line(g, ForgeColors.Cyan, 2.2f, 13, 0, 6, 7);
        Line(g, ForgeColors.Cyan, 1.8f, 4, -10, -1, 10);
        g.Restore(saved);
        Caption(g, scriptVersion.Length == 0 ? "GitHub 自动验签" : scriptVersion + " · 已验签",
            bodyFont, ForgeColors.Cyan, new RectangleF(252, 128, 157, 34), false);
    }

    private void Shield(Graphics g, float x, float y, bool product)
    {
        bool finished = product && state == ForgeState.Completed;
        bool molten = product && state == ForgeState.Forging;
        Color edge = product ? (finished ? ForgeColors.Jade :
            (molten ? ForgeColors.Amber : ForgeColors.ButtonBorder)) : Color.FromArgb(160, 176, 194);
        GraphicsState original = g.Save();
        g.TranslateTransform(x, y);
        using (GraphicsPath shield = new GraphicsPath())
        {
            shield.AddLines(new PointF[] { P(0, -30), P(28, -21), P(26, 4) });
            shield.AddBezier(26, 4, 24, 18, 10, 28, 0, 33);
            shield.AddBezier(0, 33, -12, 28, -24, 17, -26, 4);
            shield.AddLine(-26, 4, -28, -21);
            shield.CloseFigure();
            RectangleF bounds = new RectangleF(-30, -31, 60, 66);
            Color top = finished ? Color.FromArgb(44, 125, 103) :
                (product ? ForgeColors.Window : Color.FromArgb(94, 111, 132));
            using (LinearGradientBrush steel = new LinearGradientBrush(bounds, top, ForgeColors.Recess, 60f))
            using (Pen rim = new Pen(edge, finished ? 2.7f : 2f))
            {
                g.FillPath(steel, shield);
                if (molten && displayProgress > 0f)
                {
                    GraphicsState clip = g.Save();
                    g.SetClip(shield, CombineMode.Intersect);
                    float level = 33f - 64f * displayProgress;
                    using (LinearGradientBrush metal = new LinearGradientBrush(bounds,
                        ForgeColors.Gold, Color.FromArgb(170, 70, 27), 90f))
                        g.FillRectangle(metal, -30f, level, 60f, 35f - level);
                    Line(g, ForgeColors.Gold, 2f, -30, level, 30, level);
                    float glint = (float)((elapsed * 45.0) % 84.0) - 42f;
                    Line(g, Color.FromArgb(115, Color.White), 3f,
                        glint, level + 2, glint - 16, level + 22);
                    g.Restore(clip);
                }
                g.DrawPath(rim, shield);
            }
        }
        Color face = product && !finished ? Color.FromArgb(109, 127, 139) : ForgeColors.Text;
        Line(g, face, 1.6f, -8, -11, -12, -17);
        Line(g, face, 1.6f, 8, -11, 12, -17);
        using (SolidBrush android = new SolidBrush(face))
        {
            g.FillPie(android, -14, -13, 28, 24, 180f, 180f);
            g.FillRectangle(android, -14f, -1f, 28f, 5f);
        }
        Dot(g, ForgeColors.Recess, -6, -5, 1.5f);
        Dot(g, ForgeColors.Recess, 6, -5, 1.5f);
        if (finished)
        {
            Line(g, ForgeColors.Cyan, 2.4f, 3, 7, -4, 14);
            Line(g, ForgeColors.Cyan, 2.4f, -4, 14, 4, 14);
            Line(g, ForgeColors.Cyan, 2.4f, 4, 14, -2, 22);
        }
        else
            Line(g, edge, 2f, -7, 13, 7, 13);
        g.Restore(original);
    }

    private void DrawAnvil(Graphics g)
    {
        bool hot = state == ForgeState.Forging;
        Glow(g, 529, 149, 66, 23, ForgeColors.Amber, hot ? 144 : 51);
        Plate(g, new RectangleF(488, 140, 81, 18), 5, Color.FromArgb(87, 55, 42),
            ForgeColors.Window, Color.FromArgb(101, 75, 59), 1);
        for (int i = 0; i < 11; ++i)
        {
            float pulse = (float)(0.5 + 0.5 * Math.Sin(elapsed * 3.8 + i * 1.7));
            Color coal = ForgeColors.Blend(Color.FromArgb(102, 48, 34),
                hot ? ForgeColors.Gold : ForgeColors.Amber, pulse * (hot ? 1f : 0.53f));
            Line(g, coal, 3.3f, 494 + 7 * i, 151, 497 + 7 * i, 146);
        }

        GraphicsState block = g.Save();
        g.TranslateTransform(0, anvilRecoil);
        Polygon(g, Color.FromArgb(72, 86, 102), Color.FromArgb(125, 143, 158),
            P(463, 109), P(484, 108), P(489, 103), P(563, 103), P(567, 108),
            P(561, 117), P(546, 119), P(538, 130), P(541, 137), P(552, 140),
            P(552, 144), P(501, 144), P(503, 139), P(516, 135), P(515, 128),
            P(507, 119), P(488, 118), P(475, 115));
        Line(g, hot ? ForgeColors.Gold : Color.FromArgb(184, 194, 201),
            2.4f, 489, 105, 562, 105);
        Line(g, ForgeColors.Window, 2f, 509, 120, 546, 120);
        Line(g, Color.FromArgb(146, 157, 168), 1.2f, 506, 140, 547, 140);
        g.Restore(block);

        GraphicsState arm = g.Save();
        g.TranslateTransform(585, 92);
        g.RotateTransform(hammerAngle);
        Line(g, Color.FromArgb(66, 40, 30), 10f, -60, 0, 4, 0);
        Line(g, Color.FromArgb(161, 103, 60), 6.4f, -58, -1, 3, -1);
        Line(g, Color.FromArgb(224, 163, 96), 1.2f, -49, -3, -3, -3);
        Polygon(g, Color.FromArgb(108, 123, 141), Color.FromArgb(185, 199, 207),
            P(-71, -13), P(-66, -17), P(-52, -17), P(-47, -11),
            P(-49, 12), P(-54, 16), P(-69, 15), P(-72, 10));
        Line(g, Color.FromArgb(185, 198, 210), 1.6f, -66, -12, -53, -12);
        Line(g, hot ? ForgeColors.Gold : ForgeColors.Amber, 3f, -68, 13, -54, 14);
        Dot(g, ForgeColors.Gold, 1, 0, 3.4f);
        g.Restore(arm);

        string label;
        switch (state)
        {
            case ForgeState.Forging: label = Math.Round(displayProgress * 100f) + "%"; break;
            case ForgeState.Completed: label = "100%"; break;
            case ForgeState.Failed: label = "已中断"; break;
            case ForgeState.Inspecting: label = "验坯中"; break;
            case ForgeState.Acquiring: label = "获取中"; break;
            case ForgeState.Ready: label = "已就绪"; break;
            default: label = "待开炉"; break;
        }
        Color accent = state == ForgeState.Failed ? ForgeColors.Error :
            (state == ForgeState.Completed ? ForgeColors.Jade : ForgeColors.Gold);
        RectangleF tag = new RectangleF(482, 165, 93, 26);
        Plate(g, tag, 13f, ForgeColors.Panel, ForgeColors.Console,
            ForgeColors.Blend(ForgeColors.Border, accent, 0.48f), 1f);
        Caption(g, label, numberFont, accent, tag, false);
    }

    private void DrawProduct(Graphics g)
    {
        bool done = state == ForgeState.Completed;
        bool hot = state == ForgeState.Forging;
        bool failed = state == ForgeState.Failed;
        Color edge = done ? ForgeColors.Jade : (failed ? ForgeColors.Error :
            (hot ? ForgeColors.Blend(ForgeColors.Border, ForgeColors.Amber, displayProgress) :
            ForgeColors.Border));
        Card(g, ProductCard, "成品 · 注入后的 APK", edge, done || outputHover);
        if (done || hot)
            Glow(g, 767, 83, 75, 47, done ? ForgeColors.Jade : ForgeColors.Amber,
                done ? (outputHover ? 135 : 94) : (int)(35f + 65f * displayProgress));
        if (done && quench > 0.01f)
            Glow(g, 767, 83, 89, 60, ForgeColors.Gold, (int)(220f * quench));
        Shield(g, 767, 82, true);
        if (done)
        {
            Caption(g, outputName, smallFont, ForgeColors.Text,
                new RectangleF(672, 119, 189, 23), true);
            Pill(g, new RectangleF(677, 147, 179, 23), "已签名 · 24h 内免联网首启", ForgeColors.Jade);
        }
        else
        {
            Caption(g, failed ? "锻造中断" : (hot ? "成品铸造中" : "等待锻造成品"),
                bodyFont, failed ? ForgeColors.Error : (hot ? ForgeColors.Gold : ForgeColors.Muted),
                new RectangleF(671, 124, 191, 39), false);
        }
    }

    private static void DrawParticles(Graphics g, List<Particle> particles, bool rising)
    {
        foreach (Particle p in particles)
        {
            float life = Unit(p.Age / p.Life);
            Color middle = p.Jade ? ForgeColors.Jade : ForgeColors.Gold;
            Color end = p.Jade ? ForgeColors.Cyan : Color.FromArgb(209, 74, 36);
            Color tint = life < 0.36f ? ForgeColors.Blend(Color.White, middle, life / 0.36f) :
                ForgeColors.Blend(middle, end, (life - 0.36f) / 0.64f);
            int alpha = (int)((rising ? 158 : 245) * (1f - life));
            float tail = rising ? 0.031f : 0.047f;
            Line(g, Color.FromArgb(alpha / 2, tint), p.Size + 1.4f,
                p.X - p.VX * tail, p.Y - p.VY * tail, p.X, p.Y);
            Dot(g, Color.FromArgb(alpha, tint), p.X, p.Y, p.Size * (1f - life * 0.45f));
        }
    }

    private void DrawTimeline(Graphics g)
    {
        Plate(g, new RectangleF(12, 211, 856, 65), 8f, ForgeColors.Recess,
            ForgeColors.Console, ForgeColors.Border, 1f);
        const float start = 86f;
        const float gap = 177f;
        const float y = 229f;
        int current = (int)stage - 1;
        if (current < 0 && state == ForgeState.Failed)
            current = 0;
        Line(g, ForgeColors.ButtonBorder, 3f, start, y, start + 4 * gap, y);
        float track = state == ForgeState.Completed ? 1f :
            Math.Min(displayProgress, Math.Max(0, current) / 4f);
        if (track > 0f)
            Line(g, ForgeColors.Jade, 2.3f, start, y, start + 4 * gap * track, y);

        for (int i = 0; i < StageNames.Length; ++i)
        {
            float x = start + i * gap;
            bool complete = state == ForgeState.Completed || i < current;
            bool active = i == current && !complete;
            bool failed = active && state == ForgeState.Failed;
            Color color = complete ? ForgeColors.Jade :
                (failed ? ForgeColors.Error : (active ? ForgeColors.Gold : ForgeColors.ButtonBorder));
            if (active && !failed)
                Ring(g, Color.FromArgb((int)(95 + 42 * Wave(6.0)), color),
                    x, y, 10.3f + Wave(6.0), 1.4f);
            Dot(g, ForgeColors.Recess, x, y, 7.5f);
            Ring(g, color, x, y, 7.5f, 1.6f);
            if (complete)
            {
                Line(g, color, 1.7f, x - 3.7f, y, x - 1.1f, y + 2.7f);
                Line(g, color, 1.7f, x - 1.1f, y + 2.7f, x + 4f, y - 3f);
            }
            else if (failed)
            {
                Line(g, color, 1.7f, x - 3, y - 3, x + 3, y + 3);
                Line(g, color, 1.7f, x + 3, y - 3, x - 3, y + 3);
            }
            else if (active)
                Dot(g, color, x, y, 3f);
            Caption(g, StageNames[i], badgeFont, complete || active ? color : ForgeColors.Muted,
                new RectangleF(x - 52, 239, 104, 18), false);
        }
        Caption(g, statusText, smallFont, state == ForgeState.Failed ? ForgeColors.Error : ForgeColors.Muted,
            new RectangleF(24, 257, 832, 18), false);
    }
}