# Windows Background Computer Use

**An MCP server that lets Claude Code and other AI agents see and control Windows apps in the background, while you keep using your mouse and keyboard.**

[![Release](https://img.shields.io/github/v/release/Richinino/windows-background-computer-use)](https://github.com/Richinino/windows-background-computer-use/releases)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2011-0078D4)
![MCP](https://img.shields.io/badge/protocol-MCP-6E56CF)

[Slovenská verzia](README.sk.md)

Most computer use tools work in a loop: screenshot, one click, another screenshot. This one reads the text and controls of a window directly, sends a whole sequence of steps in one call, checks the result and reports only what changed.

- **Works in the background.** The agent clicks and types straight into a window. The window does not have to be in front and your pointer does not move.
- **Many steps, one call.** Six clicks in Calculator including the check of the result took 0.8 s.
- **Honest results.** Every step comes back as *verified*, *unverified* or *refused*. "Sent" is never reported as "done".
- **Points and draws on your screen.** The agent has its own pointer and can underline, highlight, circle and label things while it explains them. You can keep working under the drawing.
- **Real mouse only when needed.** For 3D views and drawing apps it waits until you are idle, and lets go as soon as you touch the mouse or keyboard.
- **Knows what "this" means.** With the Claude Code plugin, a short summary of your screen goes along with the messages you type.
- **Private by default.** Password fields, incognito windows, password managers and banking sites are kept from the agent.

> [!IMPORTANT]
> **Early version (0.1).** Developed and measured on one Windows 11 laptop. The tray menu and the texts the tools return are **in Slovak** for now. Tool descriptions are in English and Claude works with it fine, but you will see Slovak in the menu. The menu items you need are translated below.

## What you can ask for

- "Fill in this form for me, stop before sending."
- "What is weak about this model?" with a CAD program open. A script for checking STL and 3MF files is included.
- "I don't get this exercise." The agent underlines what is given, circles what is asked and waits for you.
- "Test the app you just built." The agent opens it, goes through it and reports what broke.

## How it works

```mermaid
flowchart LR
  A["Claude Code<br/>or another MCP client"] -->|"MCP, token"| S["Service<br/>Electron, tray icon"]
  S --> P["Privacy filter"]
  P --> E["Cua Driver<br/>reads and controls windows"]
  S --> M["Real mouse<br/>only when you are idle"]
  S --> O["Overlay<br/>pointer, drawing, captions"]
```

Reading and background input are done by [Cua Driver](https://github.com/trycua/cua), which you download separately. This project adds the service around it: step sequences with checks, the privacy filter, screen context, sharing the mouse with you, drawing and the Claude Code plugin.

### Tools

| Tool | What it does |
|---|---|
| `context` | what is on the screen now: active program, document, selection, open windows |
| `look` | reads a window as text, or takes a picture or a sharp crop of it |
| `act` | runs up to 64 steps in one window in the background and checks them |
| `script` | runs JavaScript next to a window, for loops and conditions |
| `page` | reads and controls a web page in a separate agent browser |
| `open` | opens a program, document or address without taking the foreground |
| `use_mouse` | uses the real mouse and keyboard, for 3D views and drawing |
| `point` | shows places on the screen: pointer, underline, highlight, circle, arrow, box |
| `wait_user` | waits for the user to press a button, or for a change in a window |

One `act` call looks like this:

```json
{
  "steps": [
    { "do": "set", "on": { "name": "Full name" }, "text": "Jane Doe" },
    { "do": "click", "on": { "name": "I agree to the terms" } },
    { "do": "click", "on": { "name": "Next" }, "expect": { "text": "Summary" } }
  ]
}
```

### Measured

On one laptop (Windows 11 Pro, 2880 × 1800). Your numbers will differ.

| | |
|---|---|
| screen summary | 0.13 s |
| reading a window as text | 0.2 to 0.25 s |
| picture of a window | 0.24 to 0.9 s |
| click with a check, web page / native app | 390 ms (median) / 306 ms |
| Calculator, 12 × 7, six steps with a check | 0.82 s |
| real mouse given back after you touch it | about 3 ms |

## Quick start

You need Windows 11, [Node.js 24 or newer](https://nodejs.org) and Git. No administrator rights are needed; do not run it as administrator.

**1. Get the code.** In PowerShell:

```powershell
git clone https://github.com/Richinino/windows-background-computer-use.git
cd windows-background-computer-use
npm ci
node node_modules\electron\install.js
```

The last line downloads Electron, which newer versions of npm no longer do by themselves.

**2. Get Cua Driver 0.84.1** from its official release. The service refuses any other version.

```powershell
$zip = "cua-driver-rs-0.84.1-windows-x86_64-cli.zip"
Invoke-WebRequest "https://github.com/trycua/cua/releases/download/cua-driver-rs-v0.84.1/$zip" -OutFile $zip
(Get-FileHash $zip).Hash -eq "31780f43beae61b25a8f20d0af99fb7e19c0fcfd016c5ff9d08211d3a161f4a7"
```

If the last line says `False`, delete the file and stop. If it says `True`, unpack it where the service looks for it:

```powershell
$dir = "$env:APPDATA\Computer Use\driver"
Expand-Archive $zip . -Force
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item "cua-driver-rs-0.84.1-windows-x86_64-cli\*" $dir
```

**3. Start it** by double-clicking `src\service\start.cmd`. A dot appears next to the clock. It does not start with Windows.

| Dot | Meaning |
|---|---|
| grey | off, nothing is read |
| green | on, agents can work in the background |
| orange | an agent is holding the real mouse and keyboard |
| red | you stopped all control |

**`Ctrl+Shift+X` stops everything at once.** The same shortcut allows control again.

**4. Connect Claude Code.** Click the dot and choose **Pripojené počítače → Pripojiť tento notebook** (Connected computers → Connect this laptop). Then:

```
claude plugin marketplace add Richinino/windows-background-computer-use
claude plugin install computer-use@windows-background-computer-use
```

Start a new Claude Code session and ask "What do I have on my screen?" More about the plugin is in [plugin/README.md](plugin/README.md).

### Other MCP clients

The service speaks MCP over Streamable HTTP at `http://127.0.0.1:7820/mcp` with a bearer token. A client that starts local servers over stdio can run `node plugin/scripts/mcp-bridge.mjs`. Both take the token from `~/.config/computer-use/client.json`, which step 4 creates. So far only Claude Code has been tested.

### An agent on another computer

The service listens only on `127.0.0.1`. To reach it from your own server, use [Tailscale](https://tailscale.com):

1. On the laptop run `tailscale serve --bg --https=7820 http://127.0.0.1:7820`. Only your tailnet can reach it. Do not use Tailscale Funnel or any other public address: whoever has the token controls your computer.
2. In the menu choose **Otvoriť nastavenia** (Open settings), add the name to `"allowedHosts": ["laptop.example.ts.net:7820"]`, then choose **Načítať nastavenia znova** (Reload settings).
3. Choose **Pripojiť iný počítač…** (Connect another computer), and save the copied text on the server as `~/.config/computer-use/client.json` with `chmod 600`.

Only a hash of the token stays on the laptop. **Zrušiť prístup** (Revoke access) in the menu takes effect at once.

## Privacy and safety

**What an agent does not get:** titles of other browser tabs, bookmarks, values of password fields, the part of an address after `?`, incognito windows, password managers, payment pages and the Czech and Slovak banks on the built-in list. Add your own with `privateApps`, `privateDomains` and `privateTitles`.

**What leaves your computer:** everything an agent reads or photographs goes to the AI provider that agent uses, and stays in the history of that conversation. With the plugin that includes a short screen summary with each message you type.

**What is kept locally:** a log of what agents did, without pictures and typed text. The history of the last ten minutes is only in memory.

Terminals, code editors with a terminal and the agent apps themselves are read-only for agents. When a game with an anti-cheat runs (VALORANT, Fortnite, Rocket League and others), the engine turns itself off.

Asking you before sending, deleting or paying is an **instruction to the agent**, not something the service can enforce in every program. A model can make mistakes or be misled by text on a page. Do not leave it alone with anything you could not undo. See [SECURITY.md](SECURITY.md) for reporting problems.

## Known limits

- Not supported: the lock screen, windows running as administrator, games, macOS and Linux.
- Chrome, Edge and Samsung Browser stop drawing when they are fully covered, so a picture may be old; the tool says so. The Windows policy `WindowOcclusionEnabled = 0` of that browser turns this off.
- One agent controls at a time. Others can read and draw meanwhile.
- `use_mouse` was tested with its own test program, not yet end to end through the service. Opening documents by path has not been tested on a real computer.
- Spoken explanations need a Slovak voice installed in Windows and have not been heard yet.
- Your bank may not be on the list. Add its address to `privateDomains`.

The full list and all settings are in the [Slovak README](README.sk.md#známe-limity).

## Development

```
npm ci
npx tsc --noEmit
npx vitest run
python3 -m unittest discover -s tools/model-check
```

The tests also run on Linux, without Windows and without the driver. The shared interface of all parts is in `src/contract.ts`. `node tools/cu/cu.mjs tools` calls the running service from a command line.

Issues and pull requests are welcome. The most useful ones right now: an English interface, reports from other computers and other MCP clients, and bank lists for other countries.

If this is useful to you, a star helps others find it.

## Credits and license

[Apache-2.0](LICENSE). Window reading and background input: [Cua Driver](https://github.com/trycua/cua) (MIT, not included here). Parts of the overlay come from [Screen MCP Overlay](https://github.com/abdallah913/screen-mcp-overlay) (Apache-2.0), see [NOTICE](NOTICE). Inspired by computer use in ChatGPT Skydive. Not affiliated with OpenAI, Anthropic or Microsoft.
