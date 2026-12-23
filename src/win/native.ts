import { createRequire } from 'node:module';
import { eventOf, INPUT_SIZE } from './inject.ts';

// All Win32 declarations. Handles are plain integers. Nothing is loaded before the first call.

export type Native = ReturnType<typeof load>;
let loaded: Native | null = null;
export function native(): Native {
  if (process.platform !== 'win32') throw new Error('the Windows layer runs only on Windows');
  return (loaded ??= load());
}

function load() {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi');
  const [user32, kernel32, dwm, wts] = ['user32.dll', 'kernel32.dll', 'dwmapi.dll', 'wtsapi32.dll'].map(n => koffi.load(n)) as
    [ReturnType<typeof koffi.load>, ReturnType<typeof koffi.load>, ReturnType<typeof koffi.load>, ReturnType<typeof koffi.load>];
  koffi.proto('bool __stdcall CuEnumProc(intptr_t hwnd, intptr_t l)');
  const HookProc = koffi.proto('intptr_t __stdcall CuHookProc(int code, uintptr_t w, void *l)');
  koffi.struct('CuPoint', { x: 'int32_t', y: 'int32_t' });
  const u = (sig: string) => user32.func(sig);
  const k = (sig: string) => kernel32.func(sig);
  const SendInput = u('uint32_t __stdcall SendInput(uint32_t n, const void *inputs, int size)');
  const GetTickCount = k('uint32_t __stdcall GetTickCount()');
  const GetLastInputInfo = u('bool __stdcall GetLastInputInfo(_Inout_ void *info)');
  const lastInput = Buffer.alloc(8);
  const EnumWindows = u('bool __stdcall EnumWindows(CuEnumProc *cb, intptr_t l)');
  const EnumChildWindows = u('bool __stdcall EnumChildWindows(intptr_t parent, CuEnumProc *cb, intptr_t l)');

  return {
    koffi, HookProc,
    /** Sends ready-made INPUT records and returns how many Windows accepted. */
    send: (events: Buffer): number => SendInput(events.length / INPUT_SIZE, events, INPUT_SIZE) as number,
    release: (code: number): boolean => SendInput(1, eventOf(code, false), INPUT_SIZE) === 1,
    tick: (): number => (GetTickCount() as number) | 0,
    lastInputTick(): number {
      lastInput.writeUInt32LE(8, 0);
      GetLastInputInfo(lastInput);
      return lastInput.readInt32LE(4);
    },
    enumWindows(cb: (hwnd: number) => void): void { EnumWindows((h: number) => { cb(Number(h)); return true; }, 0); },
    enumChildWindows(parent: number, cb: (hwnd: number) => boolean): void { EnumChildWindows(parent, (h: number) => cb(Number(h)), 0); },
    IsWindow: u('bool __stdcall IsWindow(intptr_t h)'),
    IsWindowVisible: u('bool __stdcall IsWindowVisible(intptr_t h)'),
    IsIconic: u('bool __stdcall IsIconic(intptr_t h)'),
    // Reads the stored title. GetWindowText would send a message to our own windows and could block on them.
    InternalGetWindowText: u('int __stdcall InternalGetWindowText(intptr_t h, _Out_ void *text, int max)'),
    GetClassNameW: u('int __stdcall GetClassNameW(intptr_t h, _Out_ void *text, int max)'),
    GetWindowThreadProcessId: u('uint32_t __stdcall GetWindowThreadProcessId(intptr_t h, _Out_ uint32_t *pid)'),
    GetWindowRect: u('bool __stdcall GetWindowRect(intptr_t h, _Out_ void *rect)'),
    DwmGetWindowAttribute: dwm.func('int32_t __stdcall DwmGetWindowAttribute(intptr_t h, uint32_t what, _Out_ void *out, uint32_t size)'),
    GetForegroundWindow: u('intptr_t __stdcall GetForegroundWindow()'),
    SetForegroundWindow: u('bool __stdcall SetForegroundWindow(intptr_t h)'),
    WindowFromPoint: u('intptr_t __stdcall WindowFromPoint(CuPoint p)'),
    PostMessageW: u('bool __stdcall PostMessageW(intptr_t h, uint32_t msg, uintptr_t w, intptr_t l)'),
    GetWindowRgnBox: u('int __stdcall GetWindowRgnBox(intptr_t h, _Out_ void *rect)'),
    IsWindowEnabled: u('bool __stdcall IsWindowEnabled(intptr_t h)'),
    GetWindowLongPtrW: u('intptr_t __stdcall GetWindowLongPtrW(intptr_t h, int index)'),
    GetAncestor: u('intptr_t __stdcall GetAncestor(intptr_t h, uint32_t which)'),
    ShowWindowAsync: u('bool __stdcall ShowWindowAsync(intptr_t h, int how)'),
    GetCursorPos: u('bool __stdcall GetCursorPos(_Out_ void *point)'),
    GetSystemMetrics: u('int __stdcall GetSystemMetrics(int what)'),
    GetAsyncKeyState: u('int16_t __stdcall GetAsyncKeyState(int vk)'),
    MapVirtualKeyW: u('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t type)'),
    GetKeyboardLayout: u('intptr_t __stdcall GetKeyboardLayout(uint32_t thread)'),
    VkKeyScanExW: u('int16_t __stdcall VkKeyScanExW(uint16_t c, intptr_t layout)'),
    SetThreadDpiAwarenessContext: u('intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t context)'),
    OpenInputDesktop: u('intptr_t __stdcall OpenInputDesktop(uint32_t flags, bool inherit, uint32_t access)'),
    CloseDesktop: u('bool __stdcall CloseDesktop(intptr_t desktop)'),
    GetUserObjectInformationW: u('bool __stdcall GetUserObjectInformationW(intptr_t o, int what, _Out_ void *out, uint32_t size, _Out_ uint32_t *needed)'),
    SetWindowsHookExW: u('intptr_t __stdcall SetWindowsHookExW(int kind, CuHookProc *cb, intptr_t module, uint32_t thread)'),
    UnhookWindowsHookEx: u('bool __stdcall UnhookWindowsHookEx(intptr_t hook)'),
    CallNextHookEx: u('intptr_t __stdcall CallNextHookEx(intptr_t hook, int code, uintptr_t w, void *l)'),
    MsgWaitForMultipleObjectsEx: u('uint32_t __stdcall MsgWaitForMultipleObjectsEx(uint32_t n, void *handles, uint32_t ms, uint32_t wake, uint32_t flags)'),
    PeekMessageW: u('bool __stdcall PeekMessageW(_Out_ void *msg, intptr_t h, uint32_t min, uint32_t max, uint32_t remove)'),
    Sleep: k('void __stdcall Sleep(uint32_t ms)'),
    GetCurrentThread: k('intptr_t __stdcall GetCurrentThread()'),
    SetThreadPriority: k('bool __stdcall SetThreadPriority(intptr_t thread, int priority)'),
    GetModuleHandleW: k('intptr_t __stdcall GetModuleHandleW(void *name)'),
    OpenProcess: k('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
    QueryFullProcessImageNameW: k('bool __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, _Out_ void *name, _Inout_ uint32_t *size)'),
    CloseHandle: k('bool __stdcall CloseHandle(intptr_t h)'),
    CreateToolhelp32Snapshot: k('intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t what, uint32_t pid)'),
    Process32FirstW: k('bool __stdcall Process32FirstW(intptr_t snapshot, _Inout_ void *entry)'),
    Process32NextW: k('bool __stdcall Process32NextW(intptr_t snapshot, _Inout_ void *entry)'),
    WTSQuerySessionInformationW: wts.func('bool __stdcall WTSQuerySessionInformationW(intptr_t server, uint32_t session, int what, _Out_ void **out, _Out_ uint32_t *size)'),
    WTSFreeMemory: wts.func('void __stdcall WTSFreeMemory(void *p)'),
  };
}
