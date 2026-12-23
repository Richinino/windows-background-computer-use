// A program with one text, for the C# part of src/locate/helper.ps1. Compiled together with it by helper-check.ps1.
class FakeDoc : IText {
  public string S; public int From, To; public bool Unreadable; public int BlindUntil;
  /// What the program does when asked to select: null does it, otherwise the error; Moves says whether it selected before failing.
  public Exception Fails; public bool Moves = true, Ignores;
  /// Two names for one place: comparing ends never says equal.
  public int Skew;
  /// Chromium: every paragraph before a match moves the answer of its search one letter further, and counting letters skips the paragraph ends. NoSearch: it answers with an error.
  public bool Drifts, NoSearch;
  public FakeDoc(string s) { S = s; }
  public FakeRange At(int from, int to) { return new FakeRange { D = this, A = from, B = to }; }
  public void a0() { } public void a1() { } public void a3() { }
  public IRange Document() { return At(0, S.Length); }
  public IRanges GetSelection() { if (Unreadable) throw new TimeoutException(); return new FakeRanges { R = At(From, To) }; }
}
class FakeRanges : IRanges { public FakeRange R; public int Length() { return 1; } public IRange Get(int i) { return R; } }
class FakeRange : IRange {
  public FakeDoc D; public int A, B;
  public IRange Clone() { return D.At(A, B); }
  public void a1() { } public void a3() { } public void a4() { } public void a6() { } public void a8() { } public void b0() { }
  int End(int which) { return which == 0 ? A : B; }
  public int CompareEndpoints(int mine, IRange other, int theirs) { return End(mine).CompareTo(((FakeRange)other).End(theirs)) + D.Skew; }
  /// Blind: the program's own search does not see the beginning of its text, for example an embedded object.
  public IRange FindText(string t, int backward, int ignoreCase) { int s = Math.Max(A, D.BlindUntil); int i = s > B ? -1 : D.S.IndexOf(t, s, B - s, StringComparison.Ordinal); if (D.NoSearch) throw new NotImplementedException(); int off = i > 0 && D.Drifts ? D.S.Substring(0, i).Split('\n').Length - 1 : 0; return i < 0 ? null : D.At(Math.Min(i + off, D.S.Length), Math.Min(i + t.Length + off, D.S.Length)); }
  public double[] Rectangles() { return B > A ? new double[] { A * 10, 0, (B - A) * 10, 20 } : new double[0]; }
  public string GetText(int max) { return D.S.Substring(A, B - A); }
  /// Counts the two characters of a line end as one, as many programs do.
  public int MoveEndpointByUnit(int end, int unit, int count) {
    int v = End(end); for (int n = 0; n < Math.Abs(count); n++) { v += Math.Sign(count); if (v > 0 && v < D.S.Length && D.S[v] == '\n' && (D.Drifts || D.S[v - 1] == '\r')) v += Math.Sign(count); }
    v = Math.Max(0, Math.Min(v, D.S.Length)); if (end == 0) { A = v; B = Math.Max(A, B); } else { B = v; A = Math.Min(A, B); } return count;
  }
  public void MoveEndpointByRange(int mine, IRange other, int theirs) { int v = ((FakeRange)other).End(theirs); if (mine == 0) { A = v; B = Math.Max(A, B); } else { B = v; A = Math.Min(A, B); } }
  public void Select() { if (D.Moves && !D.Ignores) { D.From = A; D.To = B; } if (D.Fails != null) throw D.Fails; }
}
/// An edit control with letters 10 wide, lines 20 high and a break after `Wide` letters.
class FakeEdit : Edit {
  public int Wide = 10, From, To; public string Now;
  public FakeEdit(string s) { S = Now = s; }
  public override string Read() { return Now; }
  public override void Selection(out int a, out int b) { a = From; b = To; }
  public override Box Inside() { return new Box { L = 0, T = 0, R = 200, B = 60 }; }
  public override int Ask(uint m, int w, int l) {
    if (m == 0xB1) { From = w; To = l; return 1; }
    if (m == 0xC9) return w / Wide;
    if (m == 0xBB) return w * Wide < S.Length ? w * Wide : -1;
    if (m == 0xD6) return w >= S.Length ? -1 : (w / Wide * 20 << 16) | (w % Wide * 10);
    return 0;
  }
}
public static class Checks {
  static string Boxes(string s, string find) { var e = new FakeEdit(s); int i = s.IndexOf(find, StringComparison.Ordinal); return string.Join(",", e.Boxes(i, i + find.Length)); }
  static string Edited(string s, string now, int from, int to) {
    var e = new FakeEdit(s) { Now = now }; var a = new Area { Text = e, Clip = new Box { R = 999, B = 999 } }; List<Box> lines;
    IRange x = CuLocate.RangeAt(new CuLocate.Request { Limit = 60000 }, e.Document(), s, from, to);
    return CuLocate.Choose(new CuLocate.Request { Limit = 60000 }, new Match { Area = a, Range = x, Lines = new List<Box>() }, out lines) + " " + e.From + "-" + e.To;
  }
  static string Choose(FakeDoc d, int from, int to) {
    var a = new Area { Text = d, Clip = new Box { L = 0, T = 0, R = 9999, B = 9999 } }; List<Box> lines;
    return CuLocate.Choose(new CuLocate.Request { Limit = 60000 }, new Match { Area = a, Range = d.At(from, to), Lines = new List<Box>() }, out lines);
  }
  static string Place(FakeDoc d, string piece, int from) {
    var x = (FakeRange)CuLocate.RangeAt(new CuLocate.Request { Limit = 60000 }, d.Document(), d.S, from, from + piece.Length);
    return x == null ? "null" : x.A + "-" + x.B;
  }
  static void Say(string name, Func<string> f) { string s; try { s = f(); } catch (Exception e) { s = "threw " + e.GetType().Name; } Console.WriteLine(name + "=" + s); }
  public static void Run() {
    const string T = "slovo a slovo";
    Say("selected", () => Choose(new FakeDoc(T), 8, 13));
    Say("ignored", () => Choose(new FakeDoc(T) { Ignores = true }, 8, 13));
    Say("failed, nothing changed", () => Choose(new FakeDoc(T) { Moves = false, Fails = new COMException("no") }, 8, 13));
    Say("timeout after selecting", () => Choose(new FakeDoc(T) { Fails = new TimeoutException() }, 8, 13));
    Say("timeout, selection unreadable", () => Choose(new FakeDoc(T) { Unreadable = true, Fails = new TimeoutException() }, 8, 13));
    Say("selected, unreadable", () => Choose(new FakeDoc(T) { Unreadable = true }, 8, 13));
    Say("same word elsewhere, ignored", () => Choose(new FakeDoc(T) { From = 0, To = 5, Ignores = true }, 8, 13));
    Say("same word elsewhere, failed", () => Choose(new FakeDoc(T) { From = 0, To = 5, Moves = false, Fails = new InvalidOperationException() }, 8, 13));
    Say("already selected", () => Choose(new FakeDoc(T) { From = 8, To = 13, Ignores = true }, 8, 13));
    Say("selected, other names for its ends", () => Choose(new FakeDoc(T) { Skew = 5 }, 8, 13));
    Say("same word elsewhere, other names for its ends", () => Choose(new FakeDoc(T) { From = 0, To = 5, Skew = 5, Ignores = true }, 8, 13));
    const string P = "nadpis\nprvy odsek\ndruhy odsek\nVeta s textom. Veta s textom.";
    Say("search drifts by paragraphs", () => Place(new FakeDoc(P) { Drifts = true }, "Veta s textom.", 30));
    Say("search drifts, second of two", () => Place(new FakeDoc(P) { Drifts = true }, "Veta s textom.", 45));
    Say("no search, line ends count as one", () => Place(new FakeDoc(P.Replace("\n", "\r\n")) { NoSearch = true }, "Veta s textom.", 48));
    Say("no search, text over line ends", () => Place(new FakeDoc("a\r\nbb\r\ncc\r\ndd") { NoSearch = true }, "bb\r\ncc", 3));
    Say("edit, inside a line", () => Boxes("abc def ghi jkl", "bc d"));
    Say("edit, over two lines", () => Boxes("abc def ghijkl", "def ghijkl"));
    Say("edit, broken at a space", () => Boxes("abc defgh ijkl m", "defgh ijkl"));
    Say("edit, one letter", () => Boxes("a", "a"));
    Say("edit, second of two selected", () => Edited("ab ab", "ab ab", 3, 5));
    Say("edit, text changed meanwhile", () => Edited("ab ab", "xab ab", 3, 5));
    Say("edit classes", () => CuLocate.IsEdit("Edit") + " " + CuLocate.IsEdit("WindowsForms10.EDIT.app.0.1") + " " + CuLocate.IsEdit("WindowsForms10.RichEdit20W.app.0.1") + " " + CuLocate.IsEdit("RICHEDIT50W"));
    Say("first word", () => Place(new FakeDoc(T), "slovo", 0));
    Say("second word", () => Place(new FakeDoc(T), "slovo", 8));
    Say("first word the search does not see", () => Place(new FakeDoc(T) { BlindUntil = 3 }, "slovo", 0));
  }
}
