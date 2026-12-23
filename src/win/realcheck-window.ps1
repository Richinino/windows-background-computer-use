# Test window for realcheck.ts. Opens without taking the foreground and closes by itself when its input ends.
# In:  one command per line, "say|topmost 0 or 1|colour|text", "ping" or "close" (UTF-8).
# Out: one JSON object per event. q is QueryPerformanceCounter in milliseconds, the same clock as process.hrtime in Node.
# Every mouse message of any control is logged raw (msg), with its number and the kind of control.
# -Side: a second, narrow window at the right edge, clear of the first one.
# Raw window messages are logged before Windows Forms handles them, so no button can get lost in between.
param([Parameter(Mandatory)][string]$Title, [switch]$Side)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System; using System.Diagnostics; using System.Drawing; using System.Globalization; using System.IO;
using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
public static class CuOut {
  static readonly Stream Raw = Console.OpenStandardOutput();
  public static string Quote(string s) {
    var b = new StringBuilder("\"");
    foreach (char c in s) if (c < ' ' || c > '~' || c == '"' || c == '\\') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c);
    return b.Append('"').ToString();
  }
  public static void Note(string e, string more) {
    string q = (Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency).ToString("F3", CultureInfo.InvariantCulture);
    byte[] line = Encoding.ASCII.GetBytes("{\"e\":\"" + e + "\",\"q\":" + q + more + "}\n");
    try { lock (Raw) { Raw.Write(line, 0, line.Length); Raw.Flush(); } } catch (IOException) { }
  }
}
public class CuAll : IMessageFilter {
  public bool PreFilterMessage(ref Message m) {
    int i = m.Msg; // client, non-client, touch and pen
    if ((i >= 0x200 && i <= 0x20E) || (i >= 0xA0 && i <= 0xAD) || (i >= 0x240 && i <= 0x257)) {
      Control c = Control.FromHandle(m.HWnd); CuOut.Note("msg", ",\"b\":\"" + i.ToString("x") + " " + (c == null ? "none" : c.GetType().Name) + "\"");
    }
    return false;
  }
}
public class CuArea : Panel {
  static readonly string[] Names = { "Left", "Right", "Middle" };
  protected override void WndProc(ref Message m) {
    int id = m.Msg, flags = (int)(m.WParam.ToInt64() & 0xffff);
    if (id >= 0x201 && id <= 0x209) {
      int kind = (id - 0x201) % 3; Point p = Cursor.Position;
      CuOut.Note(kind == 1 ? "up" : "down", ",\"b\":\"" + Names[(id - 0x201) / 3] + "\",\"x\":" + p.X + ",\"y\":" + p.Y + ",\"shift\":" + ((flags & 4) != 0 ? "true" : "false"));
    } else if (id == 0x200 && (flags & 0x13) != 0) CuOut.Note("move", ",\"b\":\"" + ((flags & 1) != 0 ? "Left" : (flags & 2) != 0 ? "Right" : "Middle") + "\"");
    else if (id == 0x20A) CuOut.Note("wheel", ",\"d\":" + (short)((m.WParam.ToInt64() >> 16) & 0xffff));
    base.WndProc(ref m);
  }
}
public class CuCheck : Form {
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  readonly Label says = new Label(); readonly TextBox box = new TextBox(); readonly CuArea area = new CuArea();
  protected override bool ShowWithoutActivation { get { return true; } }
  CuCheck(string title, bool side) {
    Rectangle s = Screen.PrimaryScreen.WorkingArea;
    Text = title; AutoScaleMode = AutoScaleMode.None; StartPosition = FormStartPosition.Manual; KeyPreview = true;
    Bounds = new Rectangle(s.X + s.Width / 20, s.Y + s.Height / 16, s.Width * 6 / 10, s.Height * 3 / 4);
    if (side) Bounds = new Rectangle(s.X + s.Width * 7 / 10, s.Y + s.Height / 4, s.Width / 4, s.Height / 2);
    says.Dock = DockStyle.Top; says.Height = ClientSize.Height * 3 / 10; says.TextAlign = ContentAlignment.MiddleCenter; says.UseMnemonic = false;
    box.Multiline = true; box.Dock = DockStyle.Top; box.Height = ClientSize.Height / 8; box.Font = new Font("Segoe UI", 28, GraphicsUnit.Pixel);
    area.Dock = DockStyle.Fill; area.BackColor = Color.LightSteelBlue;
    Controls.Add(area); Controls.Add(box); Controls.Add(says);
    KeyDown += delegate(object o, KeyEventArgs e) { Key("keydown", e); };
    KeyUp += delegate(object o, KeyEventArgs e) { Key("keyup", e); };
    box.MouseDown += delegate { CuOut.Note("boxdown", ""); };
    box.TextChanged += delegate { CuOut.Note("text", ",\"v\":" + CuOut.Quote(box.Text)); };
    Shown += delegate {
      CuOut.Note("ready", ",\"area\":" + Rect(area) + ",\"box\":" + Rect(box) + ",\"areaHandle\":" + area.Handle.ToInt64());
      var t = new Thread(Listen); t.IsBackground = true; t.Start();
    };
  }
  static string Rect(Control c) { Rectangle r = c.RectangleToScreen(c.ClientRectangle); return "[" + r.X + "," + r.Y + "," + r.Width + "," + r.Height + "]"; }
  // Only Shift is named. Any other key could be something the user types.
  static void Key(string e, KeyEventArgs k) { CuOut.Note(e, ",\"shift\":" + (k.KeyCode == Keys.ShiftKey ? "true" : "false")); }
  void Listen() {
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    string line;
    while ((line = input.ReadLine()) != null && line != "close") { string l = line; BeginInvoke(new Action(delegate { Obey(l); })); }
    BeginInvoke(new Action(Close));
  }
  void Obey(string line) {
    if (line == "ping") { CuOut.Note("pong", ""); return; }
    string[] a = line.Split(new[] { '|' }, 4);
    TopMost = a[1] == "1"; says.BackColor = Color.FromName(a[2]); says.ForeColor = says.BackColor.GetBrightness() > 0.45 ? Color.Black : Color.White;
    var room = new Size(says.Width - 60, says.Height - 20); int px = 110; Size need;
    for (;; px -= 4) {
      var f = new Font("Segoe UI", px, FontStyle.Bold, GraphicsUnit.Pixel);
      need = TextRenderer.MeasureText(a[3], f, new Size(room.Width, 10000), TextFormatFlags.WordBreak);
      if ((need.Width <= room.Width && need.Height <= room.Height) || px <= 40) { says.Font = f; break; }
      f.Dispose();
    }
    says.Text = a[3]; says.Update();
    CuOut.Note("says", ",\"px\":" + px + ",\"fits\":" + (need.Width <= room.Width && need.Height <= room.Height ? "true" : "false") + ",\"text\":" + CuOut.Quote(says.Text));
  }
  public static void Start(string title, bool side) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); // real pixels, like the Windows layer
    Application.AddMessageFilter(new CuAll());
    Application.Run(new CuCheck(title, side));
  }
}
'@
[CuCheck]::Start($Title, $Side)
