// Classic Windows text fields (Edit, RichEdit and their relatives): read and typed into through window messages. No focus, no real keyboard.
// The driver types into a field that it is given through UIA, which such fields accept without taking the text.
import { createRequire } from 'node:module';

/** One field of a window. */
export interface Field {
  /** What stands in it now, null when it does not say. */
  text(): string | null;
  /** How many characters are selected; typing would replace them. */
  selected(): number;
  /** Puts the text where typing would put it. false: the field does not take it, and nothing was sent. */
  insert(text: string): boolean;
}
/** Finds the field with this automation id in a window, or without an id the one that has the focus there. null: none, or not certain which. */
export type Fields = (windowId: number, id?: string) => Field | null;
/** Whether the window has such fields at all. */
export const hasFields = (windowId: number): boolean => process.platform === 'win32' && (native ??= load()).children(windowId).some(h => CLASSIC.test(native!.className(h)));

const CLASSIC = /edit|memo/i, MAX_CHILDREN = 3000, WAIT_MS = 1000, MAX_CHARS = 200_000, MAX_SEL = 0xffff /* Windows says a longer selection in no usable way */;
const ES_MULTILINE = 4, ES_PASSWORD = 0x20, ES_READONLY = 0x800, GWL_STYLE = -16, ABORT_IF_HUNG = 2;
const WM_GETTEXT = 0xD, WM_GETTEXTLENGTH = 0xE, EM_GETSEL = 0xB0, EM_SETSEL = 0xB1, EM_REPLACESEL = 0xC2;

/** Whether typing continues behind the text: a field nobody has been in yet, or whose value was just set, has its caret at the very start. */
export const atEnd = (o: { length: number; from: number; to: number; named: boolean }) => o.named && o.length > 0 && o.from === 0 && o.to === 0;
/** The text as the field needs it, null when the field cannot hold it. */
export const lines = (text: string, multiline: boolean): string | null => !/[\r\n]/.test(text) ? text : multiline ? text.replace(/\r\n|\r|\n/g, '\r\n') : null;

type Native = ReturnType<typeof load>;
let native: Native | undefined;
export const windowsFields: Fields = (windowId, id) => {
  if (process.platform !== 'win32') return null;
  const n = native ??= load(), found = id === undefined ? [n.focus(windowId)].filter(h => h && n.inside(windowId, h)) : n.children(windowId).filter(h => n.id(h) === id || String(h) === id);
  const h = found[0];
  if (!h || found.length > 1 || !CLASSIC.test(n.className(h)) || !n.usable(h) || n.style(h) & ES_PASSWORD) return null;
  return {
    text: () => n.text(h),
    selected() { const s = n.selection(h); return s ? s.to - s.from : 0; },
    insert(text) {
      const style = n.style(h), t = lines(text, !!(style & ES_MULTILINE)), length = n.send(h, WM_GETTEXTLENGTH, 0, 0) ?? MAX_SEL, sel = n.selection(h);
      if (t === null || style & (ES_READONLY | ES_PASSWORD) || !n.usable(h) || length >= MAX_SEL || !sel) return false;
      if (atEnd({ length, ...sel, named: id !== undefined }) && n.send(h, EM_SETSEL, length, length) === null) return false;
      n.replace(h, t);
      return true;
    },
  };
};

function load() {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi'), user = koffi.load('user32.dll');
  const FindWindowExW = user.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, intptr_t cls, intptr_t title)');
  const GetDlgCtrlID = user.func('int __stdcall GetDlgCtrlID(intptr_t h)'), GetClassNameW = user.func('int __stdcall GetClassNameW(intptr_t h, _Out_ void *s, int n)');
  const GetWindowLongW = user.func('int32_t __stdcall GetWindowLongW(intptr_t h, int i)'), IsChild = user.func('bool __stdcall IsChild(intptr_t parent, intptr_t h)');
  const IsWindowVisible = user.func('bool __stdcall IsWindowVisible(intptr_t h)'), IsWindowEnabled = user.func('bool __stdcall IsWindowEnabled(intptr_t h)');
  const GetWindowThreadProcessId = user.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t h, intptr_t pid)'), GetGUIThreadInfo = user.func('bool __stdcall GetGUIThreadInfo(uint32_t thread, _Inout_ void *info)');
  const params = 'uint32_t flags, uint32_t ms, _Out_ void *result)';
  const sendNumber = user.func(`intptr_t __stdcall SendMessageTimeoutW(intptr_t h, uint32_t m, intptr_t w, intptr_t l, ${params}`);
  const sendText = user.func(`intptr_t __stdcall SendMessageTimeoutW(intptr_t h, uint32_t m, intptr_t w, str16 l, ${params}`);
  const readText = user.func(`intptr_t __stdcall SendMessageTimeoutW(intptr_t h, uint32_t m, intptr_t w, _Out_ void *l, ${params}`);
  const out = Buffer.alloc(8);
  const send = (h: number, m: number, w: number, l: number): number | null => Number(sendNumber(h, m, w, l, ABORT_IF_HUNG, WAIT_MS, out)) ? Number(out.readBigInt64LE(0)) : null;
  return {
    send,
    replace: (h: number, text: string) => { sendText(h, EM_REPLACESEL, 1, text, ABORT_IF_HUNG, WAIT_MS, out); }, // 1: he can undo it
    selection(h: number) { const v = send(h, EM_GETSEL, 0, 0); return v === null ? null : { from: v & 0xffff, to: (v >>> 16) & 0xffff }; },
    text(h: number): string | null {
      const length = send(h, WM_GETTEXTLENGTH, 0, 0);
      if (length === null || length > MAX_CHARS) return null;
      const b = Buffer.alloc((length + 2) * 2);
      return Number(readText(h, WM_GETTEXT, length + 1, b, ABORT_IF_HUNG, WAIT_MS, out)) ? b.toString('utf16le', 0, Number(out.readBigInt64LE(0)) * 2) : null;
    },
    children(windowId: number): number[] {
      const all: number[] = [], todo = [windowId];
      while (todo.length && all.length < MAX_CHILDREN) {
        const parent = todo.pop()!;
        for (let h = Number(FindWindowExW(parent, 0, 0, 0)); h && all.length < MAX_CHILDREN; h = Number(FindWindowExW(parent, h, 0, 0))) { all.push(h); todo.push(h); }
      }
      return all;
    },
    id: (h: number) => String(GetDlgCtrlID(h)),
    className(h: number) { const b = Buffer.alloc(200); return b.toString('utf16le', 0, GetClassNameW(h, b, 99) * 2); },
    style: (h: number) => Number(GetWindowLongW(h, GWL_STYLE)),
    usable: (h: number) => !!IsWindowVisible(h) && !!IsWindowEnabled(h),
    inside: (windowId: number, h: number) => !!IsChild(windowId, h),
    focus(windowId: number): number {
      const b = Buffer.alloc(72); // GUITHREADINFO on 64-bit Windows
      b.writeUInt32LE(72, 0);
      return GetGUIThreadInfo(GetWindowThreadProcessId(windowId, 0), b) ? Number(b.readBigInt64LE(16)) : 0;
    },
  };
}
