# Classic Windows text box for the laptop check. Opens without activation, prints where its own text really is, closes when its input ends.
param([Parameter(Mandatory)][string]$Title)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Core -TypeDefinition @'
using System; using System.Drawing; using System.IO; using System.Linq; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
public class CuBox : Form {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  readonly TextBox box = new TextBox(); protected override bool ShowWithoutActivation { get { return true; } }
  static readonly Stream Raw = Console.OpenStandardOutput();
  static void Say(string s) { byte[] b = Encoding.ASCII.GetBytes(s + "\n"); lock (Raw) { Raw.Write(b, 0, b.Length); Raw.Flush(); } }
  CuBox(string title) {
    Text = title; AutoScaleMode = AutoScaleMode.None; StartPosition = FormStartPosition.Manual; Bounds = new Rectangle(120, 120, 1100, 500);
    var ok = new Button { Text = "Potvrdi\u0165 objedn\u00E1vku", Bounds = new Rectangle(40, 380, 420, 60), TabIndex = 0 };
    box.Multiline = true; box.HideSelection = false; box.TabIndex = 1; box.ScrollBars = ScrollBars.Vertical; box.Font = new Font("Segoe UI", 28, GraphicsUnit.Pixel); box.Bounds = new Rectangle(40, 30, 1000, 320);
    Controls.Add(ok); Controls.Add(box);
    Shown += delegate { var t = new Thread(Listen); t.IsBackground = true; t.Start(); Say("ready"); };
  }
  void Listen() {
    var i = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII); string l;
    while ((l = i.ReadLine()) != null) { string c = l; Invoke(new Action(delegate { Obey(c); })); }
    BeginInvoke(new Action(Close));
  }
  int Wide(string s) { return TextRenderer.MeasureText(s, box.Font, Size.Empty, TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix).Width; }
  void Obey(string c) {
    string arg = Encoding.UTF8.GetString(Convert.FromBase64String(c.Substring(c.IndexOf(' ') + 1)));
    if (c.StartsWith("set")) { box.Text = arg; box.Select(0, 0); Say("ok"); }
    else if (c.StartsWith("state")) Say("state " + box.SelectionStart + " " + box.SelectionLength + " " + box.Focused + " " + box.GetPositionFromCharIndex(0).Y);
    else { // rect of every line of a text: left of its first and of the character after its last one
      int s = box.Text.IndexOf(arg, StringComparison.Ordinal), e = s + arg.Length; var b = new StringBuilder("where");
      while (s < e) {
        int line = box.GetLineFromCharIndex(s), next = box.GetFirstCharIndexFromLine(line + 1), end = next < 0 ? e : Math.Min(e, next);
        Point a = box.PointToScreen(box.GetPositionFromCharIndex(s));
        string part = box.Text.Substring(s, end - s).TrimEnd(); // measured by drawing, so not by the messages the helper uses; "|" takes out the padding
        b.Append(' ').Append(a.X + "," + a.Y + "," + (Wide(part + "|") - Wide("|")) + "," + box.Font.Height); s = end;
      }
      Say(b.ToString());
    }
  }
  public static void Start(string title) { SetProcessDpiAwarenessContext(new IntPtr(-4)); Application.Run(new CuBox(title)); }
}
'@
[CuBox]::Start($Title)
