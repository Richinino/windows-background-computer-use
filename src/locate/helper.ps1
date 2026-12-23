# Finds and selects text in other programs through Windows UI Automation. Started by helper.ts, one per service.
# In:  one request per line: ID find|select HWND 0|1(browser) NTH(-1: first visible) LIMIT_MS BASE64(utf-8 text)
# Out: "ready", then for each request: ID STATUS MS RECTS NOTE      RECTS is x,y,w,h;x,y,w,h or -
# The text is only ever compared. Ends when its input ends. Opens no window, never sets focus or foreground itself.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Core -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.IO; using System.Linq;
using System.Runtime.InteropServices; using System.Text; using System.Threading;

// Only the methods in use have real names; the others keep the places in the interface tables of UIAutomationClient.h.
[StructLayout(LayoutKind.Sequential)] public struct Box { public int L, T, R, B; }
[ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IUia {
  void a0(); void a1(); void a2(); IElement ElementFromHandle(IntPtr hwnd); void a4(); void a5(); void a6(); void a7(); void a8(); void a9();
  void b0(); void b1(); void b2(); void b3(); void b4(); void b5(); void b6(); ICache CreateCacheRequest(); void b8(); void b9();
  [return: MarshalAs(UnmanagedType.IUnknown)] object CreatePropertyCondition(int property, [MarshalAs(UnmanagedType.Struct)] object value); void c1();
  [return: MarshalAs(UnmanagedType.IUnknown)] object CreateAndCondition([MarshalAs(UnmanagedType.IUnknown)] object a, [MarshalAs(UnmanagedType.IUnknown)] object b);
  void c3(); void c4(); void c5(); void c6(); void c7(); void c8(); void c9();
  void d0(); void d1(); void d2(); void d3(); void d4(); void d5(); void d6(); void d7(); void d8(); void d9();
  void e0(); void e1(); void e2(); void e3(); void e4(); void e5(); void e6(); void e7(); void e8(); void e9();
  void f0(); void f1(); void f2(); void f3(); void f4();
  int GetAutoSetFocus(); void SetAutoSetFocus(int on); uint GetConnectionTimeout(); void SetConnectionTimeout(uint ms); uint GetTransactionTimeout(); void SetTransactionTimeout(uint ms);
}
[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElement {
  void a0(); void a1(); IElement FindFirst(int scope, [MarshalAs(UnmanagedType.IUnknown)] object condition); IElements FindAll(int scope, [MarshalAs(UnmanagedType.IUnknown)] object condition);
  void a4(); IElements FindAllBuildCache(int scope, [MarshalAs(UnmanagedType.IUnknown)] object condition, ICache cache); void a6(); void a7(); void a8(); void a9();
  void b0(); void b1(); void b2(); [return: MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int id); void b4(); void b5(); void b6(); void b7(); void b8(); void b9();
  void c0(); void c1(); void c2(); void c3(); void c4(); void c5(); void c6(); void c7(); void c8(); void c9();
  void d0(); void d1(); int IsPassword(); void d3(); void d4(); void d5(); void d6(); void d7(); void d8(); void d9();
  Box Bounds(); void e1(); void e2(); void e3(); void e4(); void e5(); void e6(); void e7(); void e8(); void e9();
  void f0(); void f1(); [return: MarshalAs(UnmanagedType.BStr)] string CachedName(); void f3(); void f4(); void f5(); void f6(); void f7(); void f8(); void f9();
  void g0(); void g1(); void g2(); void g3(); int CachedIsPassword(); void g5(); void g6(); int CachedIsOffscreen(); void g8(); void g9();
  void h0(); void h1(); Box CachedBounds();
}
[ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElements { int Length(); IElement Get(int i); }
[ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICache { void AddProperty(int id); }
[ComImport, Guid("32eba289-3583-42c9-9c59-3b6d9a1e9b6a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IText { void a0(); void a1(); IRanges GetSelection(); void a3(); IRange Document(); }
[ComImport, Guid("ce4ae76a-e717-4c98-81ea-47371d028eb6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IRanges { int Length(); IRange Get(int i); }
[ComImport, Guid("a543cc6a-f4ae-494b-8239-c814481187a8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IRange {
  IRange Clone(); void a1(); int CompareEndpoints(int mine, IRange other, int theirs); void a3(); void a4(); IRange FindText([MarshalAs(UnmanagedType.BStr)] string text, int backward, int ignoreCase); void a6();
  [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_R8)] double[] Rectangles(); void a8();
  [return: MarshalAs(UnmanagedType.BStr)] string GetText(int max); void b0(); int MoveEndpointByUnit(int end, int unit, int count); void MoveEndpointByRange(int mine, IRange other, int theirs);
  void Select();
}

/// Text without whitespace and invisible characters, with the way back to the original positions.
class Plain {
  public readonly string S; readonly int[] at;
  public Plain(string raw) {
    var b = new StringBuilder(raw.Length); var p = new List<int>(raw.Length);
    for (int i = 0; i < raw.Length; i++) {
      char c = raw[i];
      if (char.IsWhiteSpace(c) || c == '\u00AD' || (c >= '\u200B' && c <= '\u200F') || c == '\u2060' || c == '\uFEFF' || c == '\uFFFC' || char.IsControl(c)) continue;
      string o = c >= '\u2018' && c <= '\u201B' || c == '\u2032' ? "'" : c >= '\u201C' && c <= '\u201F' || c == '\u2033' ? "\"" : c >= '\u2010' && c <= '\u2015' || c == '\u2212' ? "-" : c == '\u2026' ? "..." : null;
      if (o == null) { b.Append(c); p.Add(i); } else foreach (char x in o) { b.Append(x); p.Add(i); }
    }
    S = b.ToString(); at = p.ToArray();
  }
  public int From(int i) { return at[i]; }
  public int To(int i, int length) { return at[i + length - 1] + 1; }
}
class Area { public bool Whole; public IElement Element; public IText Text; public Box Clip; }
class Match { public Area Area; public IRange Range; public List<Box> Lines; }
class Late : Exception { }

/// A classic Windows edit control asked by its own messages. UI Automation gives no text for those with a renamed class, such as in Windows Forms.
/// Speaks the same language as the text of UI Automation, so everything below treats both alike. Never for RichEdit: its messages differ.
class Edit : IText {
  public string S = "";
  public void a0() { } public void a1() { } public void a3() { }
  public IRange Document() { return new EditRange(this, 0, S.Length); }
  public IRanges GetSelection() { int a, b; Selection(out a, out b); return new EditRange(this, a, b); }
  public virtual int Ask(uint message, int w, int l) { return 0; }
  public virtual void Selection(out int a, out int b) { a = b = 0; }
  public virtual string Read() { return S; }
  public virtual Box Inside() { return new Box(); } // where the text is drawn, in the control's own coordinates
  public virtual double[] Screen(Box b) { return new double[] { b.L, b.T, b.R - b.L, b.B - b.T }; }

  const uint LineIndex = 0xBB, LineFrom = 0xC9, PosFrom = 0xD6;
  bool Pos(int i, out int x, out int y) { int p = i < S.Length ? Ask(PosFrom, i, 0) : -1; x = (short)(p & 0xffff); y = (short)(p >> 16 & 0xffff); return p != -1; }
  int Height(int line, int y, int width) {
    int x, other, next = Ask(LineIndex, line + 1, 0), before = line > 0 ? Ask(LineIndex, line - 1, 0) : -1;
    if (next > 0 && Pos(next, out x, out other) && other > y) return other - y;
    if (before >= 0 && Pos(before, out x, out other) && y > other) return y - other;
    Box b = Inside(); return Math.Max(8, Math.Min(b.B - b.T, width * 13 / 5)); // a single line: a letter is about 0.5 em wide, a line 1.3 em high
  }
  public double[] Boxes(int a, int b) {
    var all = new List<double>();
    while (a < b) {
      int line = Ask(LineFrom, a, 0), start = Ask(LineIndex, line, 0), next = Ask(LineIndex, line + 1, 0), end = next > a ? Math.Min(b, next) : b, x, y, x2, y2;
      if (!Pos(a, out x, out y)) break;
      int last = end - 1; while (last > a && char.IsWhiteSpace(S[last])) last--; // the space or line end a line breaks at
      int sx, sy; int letters = last - start; int letter = letters > 0 && Pos(start, out sx, out sy) && Pos(last, out x2, out y2) ? Math.Max(1, (x2 - sx) / letters) : 8;
      int right = Pos(last + 1, out x2, out y2) && y2 == y ? x2 : Pos(last, out x2, out y2) ? x2 + letter : x + letter; // the very last letter has nothing after it to measure by
      if (right > x) all.AddRange(Screen(new Box { L = x, T = y, R = right, B = y + Height(line, y, letter) }));
      a = end;
    }
    return all.ToArray();
  }
}
class EditRange : IRange, IRanges {
  readonly Edit e; int A, B;
  public EditRange(Edit edit, int a, int b) { e = edit; A = Clip(a); B = Math.Max(A, Clip(b)); }
  int Clip(int i) { return Math.Max(0, Math.Min(i, e.S.Length)); }
  int End(int which) { return which == 0 ? A : B; }
  public int Length() { return 1; } public IRange Get(int i) { return this; }
  public IRange Clone() { return new EditRange(e, A, B); }
  public void a1() { } public void a3() { } public void a4() { } public void a6() { } public void a8() { } public void b0() { }
  public int CompareEndpoints(int mine, IRange other, int theirs) { return End(mine).CompareTo(((EditRange)other).End(theirs)); }
  public IRange FindText(string t, int backward, int ignoreCase) { int i = e.S.IndexOf(t, A, B - A, ignoreCase != 0 ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal); return i < 0 ? null : new EditRange(e, i, i + t.Length); }
  public double[] Rectangles() { return e.Boxes(A, B); }
  public string GetText(int max) { return e.S.Substring(A, B - A); }
  public int MoveEndpointByUnit(int end, int unit, int count) { Put(end, End(end) + count); return count; }
  public void MoveEndpointByRange(int mine, IRange other, int theirs) { Put(mine, ((EditRange)other).End(theirs)); }
  void Put(int end, int v) { v = Clip(v); if (end == 0) { A = v; B = Math.Max(A, B); } else { B = v; A = Math.Min(A, B); } }
  public void Select() { if (e.Read() != e.S) throw new InvalidOperationException("the text has changed"); e.Ask(0xB1, A, B); }
}
class EditWindow : Edit {
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, IntPtr l, uint how, uint ms, out IntPtr answer);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, StringBuilder l, uint how, uint ms, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, out int w, out int l, uint how, uint ms, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, out Box l, uint how, uint ms, out IntPtr answer);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out Box r);
  [DllImport("user32.dll")] static extern int MapWindowPoints(IntPtr from, IntPtr to, ref Box p, int n);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  readonly IntPtr h; Box client; double scale = 1;
  static void Must(IntPtr ok) { if (ok == IntPtr.Zero) throw new TimeoutException(); }
  public EditWindow(IntPtr window) {
    h = window; Box own; GetClientRect(h, out client);
    IntPtr mine = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(h)); GetClientRect(h, out own); SetThreadDpiAwarenessContext(mine);
    if (own.R > 0) scale = (double)client.R / own.R; // an old program counts in its own, larger pixels
    MapWindowPoints(h, IntPtr.Zero, ref client, 2); S = Read();
  }
  public bool Secret() { return Ask(0xD2, 0, 0) != 0; } // EM_GETPASSWORDCHAR
  public override int Ask(uint m, int w, int l) { IntPtr a; Must(SendMessageTimeoutW(h, m, new IntPtr(w), new IntPtr(l), 2, 500, out a)); return unchecked((int)a.ToInt64()); }
  public override void Selection(out int a, out int b) { IntPtr x; Must(SendMessageTimeoutW(h, 0xB0, out a, out b, 2, 500, out x)); }
  public override string Read() { int n = Ask(0xE, 0, 0); var b = new StringBuilder(n + 1); IntPtr x; Must(SendMessageTimeoutW(h, 0xD, new IntPtr(n + 1), b, 2, 500, out x)); return b.ToString(); }
  public override Box Inside() { Box b; IntPtr x; Must(SendMessageTimeoutW(h, 0xB2, IntPtr.Zero, out b, 2, 500, out x)); return b; }
  public override double[] Screen(Box b) { return new double[] { client.L + b.L * scale, client.T + b.T * scale, (b.R - b.L) * scale, (b.B - b.T) * scale }; }
}

public static class CuLocate {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int what, out Box r, int size);
  const int TextPattern = 10014, HasText = 30040, ControlType = 30003, Document = 50030, Name = 30005, Bounds = 30001, Offscreen = 30022, Password = 30019, Subtree = 7, Descendants = 4;
  static IUia uia; static Stream output; static readonly HashSet<long> awake = new HashSet<long>();

  internal class Request {
    public string Id; public bool Select, Browser; public IntPtr Window; public int Nth, Limit; public Plain Want; public Stopwatch Clock = Stopwatch.StartNew(); public string Note = "";
    public void Check() { if (Clock.ElapsedMilliseconds > Limit) throw new Late(); }
  }

  public static void Run() {
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    output = Console.OpenStandardOutput();
    var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
    var start = new Thread(delegate() {
      uia = (IUia)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("e22ad333-b25f-460c-83d0-0581107395c9")));
      uia.SetAutoSetFocus(0); uia.SetConnectionTimeout(1000); uia.SetTransactionTimeout(1200);
    });
    start.SetApartmentState(ApartmentState.MTA); start.Start(); start.Join();
    if (uia == null) return;
    Say("ready");
    string line;
    while ((line = input.ReadLine()) != null) {
      string[] a = line.Split(' '); if (a.Length != 7) continue;
      var r = new Request { Id = a[0], Select = a[1] == "select", Window = new IntPtr(long.Parse(a[2])), Browser = a[3] == "1", Nth = int.Parse(a[4]), Limit = int.Parse(a[5]), Want = new Plain(Encoding.UTF8.GetString(Convert.FromBase64String(a[6]))) };
      // An own thread each: a program that hangs holds up only its own search.
      var t = new Thread(delegate() { Answer(r); }); t.IsBackground = true; t.SetApartmentState(ApartmentState.MTA); t.Start();
    }
    Environment.Exit(0);
  }
  static void Say(string s) { byte[] b = Encoding.ASCII.GetBytes(s + "\n"); lock (output) { output.Write(b, 0, b.Length); output.Flush(); } }
  static void Answer(Request r) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    string status = r.Select ? "refused" : "none"; List<Box> lines = null;
    try {
      if (r.Want.S.Length > 0 && !IsIconic(r.Window)) { if (r.Select) status = Select(r, out lines); else { lines = Find(r); if (lines != null && lines.Count > 0) status = "found"; } }
    } catch (Late) { r.Note += " late"; } catch (Exception e) { r.Note += " " + e.GetType().Name + "_" + e.HResult.ToString("x"); }
    string boxes = lines == null || lines.Count == 0 ? "-" : string.Join(";", lines.Select(b => b.L + "," + b.T + "," + (b.R - b.L) + "," + (b.B - b.T)));
    Say(r.Id + " " + status + " " + r.Clock.ElapsedMilliseconds + " " + boxes + " " + (r.Note.Trim() == "" ? "-" : r.Note.Trim().Replace(' ', '/')));
  }

  // ---- where to look ----
  static string ClassOf(IntPtr h) { var b = new StringBuilder(128); GetClassNameW(h, b, 128); return b.ToString(); }
  static bool Is(IntPtr h, string cls) { return ClassOf(h) == cls; }
  internal static bool IsEdit(string cls) { return cls.Equals("Edit", StringComparison.OrdinalIgnoreCase) || cls.StartsWith("WindowsForms10.EDIT.", StringComparison.OrdinalIgnoreCase); }
  static Box Meet(Box a, Box b) { return new Box { L = Math.Max(a.L, b.L), T = Math.Max(a.T, b.T), R = Math.Min(a.R, b.R), B = Math.Min(a.B, b.B) }; }
  static bool Empty(Box b) { return b.R - b.L < 2 || b.B - b.T < 2; }
  static IText TextOf(IElement e) { return e == null ? null : e.GetCurrentPattern(TextPattern) as IText; }

  /// The parts of a window a match may lie in. Pages of Chromium programs have a window of their own, without tabs and address bar.
  static List<IElement> Roots(Request r, out bool page) {
    var pages = new List<KeyValuePair<long, IntPtr>>();
    EnumChildWindows(r.Window, delegate(IntPtr h, IntPtr l) {
      Box b; if (IsWindowVisible(h) && Is(h, "Chrome_RenderWidgetHostHWND") && GetWindowRect(h, out b) && !Empty(b)) pages.Add(new KeyValuePair<long, IntPtr>((long)(b.R - b.L) * (b.B - b.T), h));
      return true;
    }, IntPtr.Zero);
    page = pages.Count > 0;
    if (page) return pages.OrderByDescending(p => p.Key).Take(r.Browser ? 1 : 4).Select(p => uia.ElementFromHandle(p.Value)).ToList(); // a browser's side panels are smaller
    IElement all = uia.ElementFromHandle(r.Window);
    if (!r.Browser) return new List<IElement> { all };
    IElement doc = all.FindFirst(Descendants, uia.CreateAndCondition(uia.CreatePropertyCondition(ControlType, Document), uia.CreatePropertyCondition(Offscreen, false)));
    page = true;
    return doc == null ? new List<IElement>() : new List<IElement> { doc };
  }
  static Box Frame(IntPtr h) { Box b; if (DwmGetWindowAttribute(h, 9, out b, 16) != 0) GetWindowRect(h, out b); return b; }

  // ---- text ----
  static IEnumerable<Match> Matches(Request r, Area a, bool ignoreCase) {
    IRange doc = a.Text.Document(); if (doc == null) yield break;
    string raw = doc.GetText(-1) ?? ""; var plain = new Plain(raw);
    var how = ignoreCase ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
    for (int i = plain.S.IndexOf(r.Want.S, how); i >= 0; i = plain.S.IndexOf(r.Want.S, i + r.Want.S.Length, how)) {
      r.Check();
      int from = plain.From(i), to = plain.To(i, r.Want.S.Length);
      yield return new Match { Area = a, Range = RangeAt(r, doc, raw, from, to) };
    }
  }
  static bool Same(IRange x, string raw) { return x != null && new Plain(x.GetText(-1) ?? "").S == new Plain(raw).S; }
  /// The same letters may stand in several places. Then as much text must come before the match as we counted.
  static bool Right(IRange hit, IRange doc, string raw, int from, string piece) {
    if (!Same(hit, piece)) return false;
    if (raw.IndexOf(piece, StringComparison.Ordinal) == raw.LastIndexOf(piece, StringComparison.Ordinal)) return true;
    IRange before = doc.Clone(); before.MoveEndpointByRange(1, hit, 0);
    return Same(before, raw.Substring(0, from));
  }
  /// Some programs offer text but no search in it, and answer with an error.
  static IRange Seek(IRange x, string piece) { try { return x.FindText(piece, 0, 0); } catch (Exception) { return null; } }
  /// Moves a range to where our count says the piece is, by the text the program itself puts before it. Chromium's search
  /// answers one letter too far for every paragraph before the match; other programs count a line end as one character.
  static IRange Nudge(Request r, IRange hit, IRange doc, string raw, int from, string piece) {
    IRange good = null;
    try {
      for (int turn = 0; turn < 6; turn++) {
        r.Check();
        if (hit.GetText(-1) == piece && Right(hit, doc, raw, from, piece)) return hit;
        if (Right(hit, doc, raw, from, piece)) good = hit.Clone();
        IRange before = doc.Clone(); before.MoveEndpointByRange(1, hit, 0); int start = from - (before.GetText(-1) ?? "").Length;
        before = doc.Clone(); before.MoveEndpointByRange(1, hit, 1); int end = from + piece.Length - (before.GetText(-1) ?? "").Length;
        if (start == 0 && end == 0) break;
        if (start > 0) { if (end != 0) hit.MoveEndpointByUnit(1, 0, end); hit.MoveEndpointByUnit(0, 0, start); }
        else { if (start != 0) hit.MoveEndpointByUnit(0, 0, start); if (end != 0) hit.MoveEndpointByUnit(1, 0, end); }
      }
    } catch (Late) { throw; } catch (Exception e) { r.Note += " nudge_" + e.GetType().Name; }
    return good;
  }
  /// The program finds the exact characters it gave us itself; positions counted here would not fit its own way of counting.
  internal static IRange RangeAt(Request r, IRange doc, string raw, int from, int to) {
    string piece = raw.Substring(from, to - from);
    IRange rest = doc.Clone(), hit = null;
    for (int at = raw.IndexOf(piece, StringComparison.Ordinal); at >= 0 && at <= from; at = raw.IndexOf(piece, at + piece.Length, StringComparison.Ordinal)) {
      r.Check();
      hit = Seek(rest, piece); if (hit == null) break;
      if (at == from) { hit = Nudge(r, hit, doc, raw, from, piece); if (hit != null) return hit; break; }
      rest.MoveEndpointByRange(0, hit, 1);
    }
    r.Note += " by_character";
    try { hit = doc.Clone(); hit.MoveEndpointByRange(1, doc, 0); hit.MoveEndpointByUnit(1, 0, to); hit.MoveEndpointByUnit(0, 0, from); } catch (Exception) { return null; }
    return Nudge(r, hit, doc, raw, from, piece);
  }
  /// One box per visual line. Programs return one per run of equal letters, so a bold word splits a line.
  static List<Box> Lines(double[] d, Box clip) {
    var lines = new List<Box>();
    for (int i = 0; d != null && i + 3 < d.Length; i += 4) {
      var b = new Box { L = (int)Math.Round(d[i]), T = (int)Math.Round(d[i + 1]), R = (int)Math.Round(d[i] + d[i + 2]), B = (int)Math.Round(d[i + 1] + d[i + 3]) };
      if (b.R <= b.L || b.B <= b.T) continue;
      Box v = Meet(b, clip);
      if (v.R - v.L < 1 || (v.B - v.T) * 2 < b.B - b.T) continue; // more than half of the line is cut off
      if (lines.Count > 0) {
        Box p = lines[lines.Count - 1]; int height = Math.Min(p.B - p.T, v.B - v.T), common = Math.Min(p.B, v.B) - Math.Max(p.T, v.T);
        if (common * 2 >= height && v.L - p.R < 4 * height && p.L - v.R < 4 * height) { lines[lines.Count - 1] = new Box { L = Math.Min(p.L, v.L), T = Math.Min(p.T, v.T), R = Math.Max(p.R, v.R), B = Math.Max(p.B, v.B) }; continue; }
      }
      lines.Add(v);
    }
    return lines;
  }
  static IEnumerable<Area> Areas(Request r, List<IElement> roots, bool page) {
    Box frame = Frame(r.Window);
    foreach (IElement root in roots) {
      IElement whole = root; IText own = TextOf(root);
      if (own == null && page) { whole = root.FindFirst(Subtree, uia.CreatePropertyCondition(ControlType, Document)); own = TextOf(whole); } // Chromium: the window's own element has no text
      if (own != null) yield return new Area { Whole = true, Element = whole, Text = own, Clip = Meet(frame, root.Bounds()) };
      // Text boxes inside: a page keeps what is typed into a field out of its own text.
      IElements inner = root.FindAll(Descendants, uia.CreatePropertyCondition(HasText, true));
      int n = inner == null ? 0 : Math.Min(inner.Length(), 200);
      if (!page) r.Note += " text_" + (own == null ? 0 : 1) + "_" + n;
      for (int i = 0; i < n; i++) {
        r.Check();
        IElement e = inner.Get(i); if (e.IsPassword() != 0) continue;
        IText t = TextOf(e); if (t == null) continue;
        yield return new Area { Element = e, Text = t, Clip = Meet(Meet(frame, root.Bounds()), e.Bounds()) };
      }
    }
    if (page) yield break;
    var edits = new List<IntPtr>();
    EnumChildWindows(r.Window, delegate(IntPtr h, IntPtr l) { if (IsWindowVisible(h) && IsEdit(ClassOf(h))) edits.Add(h); return true; }, IntPtr.Zero);
    foreach (IntPtr h in edits) {
      r.Check(); EditWindow e = null;
      try { if (TextOf(uia.ElementFromHandle(h)) == null) { e = new EditWindow(h); if (e.Secret()) e = null; } } catch (Exception x) { e = null; r.Note += " edit_" + x.GetType().Name; }
      if (e == null) continue;
      double[] b = e.Screen(e.Inside()); r.Note += " edit";
      yield return new Area { Text = e, Clip = Meet(frame, new Box { L = (int)b[0], T = (int)b[1], R = (int)(b[0] + b[2]), B = (int)(b[1] + b[3]) }) };
    }
  }
  static Match FindText(Request r, List<IElement> roots, bool page, ref int count) {
    Match hidden = null; IElement whole = null;
    foreach (bool ignoreCase in new[] { false, true }) {
      foreach (IElement root in roots) foreach (Area a in Areas(r, new List<IElement> { root }, page)) {
       if (whole == root && r.Nth >= 0) break; // the elements inside would only repeat what the whole text has shown
       foreach (Match m in Matches(r, a, ignoreCase)) {
        if (a.Whole) whole = root;
        if (m.Range != null) m.Lines = Lines(m.Range.Rectangles(), a.Clip);
        if (r.Nth < 0 ? m.Lines != null && m.Lines.Count > 0 : count == r.Nth) return m;
        count++; if (hidden == null) hidden = m;
       }
      }
      if (count > 0) break;
    }
    return r.Nth < 0 ? hidden : null;
  }
  static List<Box> FindName(Request r, List<IElement> roots, int count) {
    ICache cache = uia.CreateCacheRequest(); foreach (int p in new[] { Name, Bounds, Offscreen, Password }) cache.AddProperty(p);
    Box frame = Frame(r.Window); var exact = new List<Box>(); var part = new List<Box>();
    foreach (IElement root in roots) {
      Box clip = Meet(frame, root.Bounds());
      IElements all = root.FindAllBuildCache(Descendants, uia.CreatePropertyCondition(30016, true), cache); // IsControlElement
      for (int i = 0, n = all == null ? 0 : all.Length(); i < n; i++) {
        r.Check();
        IElement e = all.Get(i); string s = new Plain(e.CachedName() ?? "").S;
        if (s.Length < r.Want.S.Length || s.IndexOf(r.Want.S, StringComparison.OrdinalIgnoreCase) < 0 || e.CachedIsOffscreen() != 0 || e.CachedIsPassword() != 0) continue;
        Box b = Meet(e.CachedBounds(), clip); if (!Empty(b)) (s.Length == r.Want.S.Length ? exact : part).Add(b);
      }
    }
    exact.AddRange(part.OrderBy(b => (long)(b.R - b.L) * (b.B - b.T))); // the smallest one that contains the text
    int want = Math.Max(0, r.Nth) - count;
    return want >= 0 && want < exact.Count ? new List<Box> { exact[want] } : null;
  }
  /// The first look at a Chromium program only wakes its page. Until it has answered once, "not there" may mean "not yet".
  static Match Search(Request r, out List<IElement> roots, out int count) {
    for (;;) {
      bool page; roots = Roots(r, out page); count = 0;
      Match m = FindText(r, roots, page, ref count);
      bool known; lock (awake) known = !page || awake.Contains(r.Window.ToInt64());
      if (m != null || count > 0) lock (awake) awake.Add(r.Window.ToInt64());
      if (m != null || count > 0 || known) return m;
      if (r.Clock.ElapsedMilliseconds + 400 > r.Limit) { lock (awake) if (roots.Any(x => { IText t = TextOf(x); return t != null && !string.IsNullOrEmpty(t.Document().GetText(20)); })) awake.Add(r.Window.ToInt64()); return null; }
      Thread.Sleep(80);
    }
  }
  static List<Box> Find(Request r) {
    List<IElement> roots; int count; Match m = Search(r, out roots, out count);
    if (m != null && m.Lines != null && m.Lines.Count > 0) return m.Lines;
    if (m != null && r.Nth >= 0) return null; // it is there, but scrolled away
    return FindName(r, roots, count);
  }

  // ---- selecting ----
  /// The one selected range, null when it cannot be read or there are several.
  static IRange Selected(IText t) {
    try { IRanges s = t.GetSelection(); return s != null && s.Length() == 1 ? s.Get(0) : null; } catch (Exception) { return null; }
  }
  /// The same place, not only the same letters. Programs may name one place by two different ends, then its boxes decide.
  static bool SamePlace(IRange a, IRange b) {
    if (a == null || b == null) return false;
    try {
      if (a.CompareEndpoints(0, b, 0) == 0 && a.CompareEndpoints(1, b, 1) == 0) return true;
      double[] x = a.Rectangles(), y = b.Rectangles();
      return x != null && y != null && x.Length > 0 && x.SequenceEqual(y) && Same(a, b.GetText(-1) ?? "");
    } catch (Exception) { return false; }
  }
  static string Select(Request r, out List<Box> lines) {
    lines = null; List<IElement> roots; int count; Match m = Search(r, out roots, out count);
    if (m == null || m.Range == null) { r.Note += " not_found"; return "refused"; }
    return Choose(r, m, out lines);
  }
  internal static string Choose(Request r, Match m, out List<Box> lines) {
    lines = m.Lines; IRange before = Selected(m.Area.Text), now = null;
    r.Check();
    // From here on the program may have changed something, whatever it answers.
    try { m.Range.Select(); } catch (Exception e) { r.Note += " select_" + e.GetType().Name; }
    bool done = false;
    for (int i = 0; i < 12 && !done; i++) {
      if (i > 0) Thread.Sleep(40);
      now = Selected(m.Area.Text); done = SamePlace(now, m.Range);
    }
    try { var after = Lines(m.Range.Rectangles(), m.Area.Clip); if (lines == null || after.Count != lines.Count || after.Count > 0 && after[0].T != lines[0].T) r.Note += " scrolled"; lines = after; } catch (Exception) { }
    if (done) return "verified";
    return SamePlace(now, before) ? "refused" : "unverified";
  }
}
'@
[CuLocate]::Run()
