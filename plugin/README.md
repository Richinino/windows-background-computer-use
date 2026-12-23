# computer-use plugin for Claude Code

[Slovenská verzia](README.sk.md)

Adds three things to Claude Code:

1. **Screen context** with the messages you type, at most 600 characters. If the computer sleeps or the service is off, the message goes without it and without an error, at most half a second later.
2. **The tools** of the service, as the MCP server `laptop`.
3. **A guide** (skill) that teaches Claude to use them well. It is written in Slovak; Claude answers in your language.

It needs Node.js 24 or newer as the command `node`, and the running service from [this repository](https://github.com/Richinino/windows-background-computer-use). It has no other dependencies.

## Install

```
claude plugin marketplace add Richinino/windows-background-computer-use
claude plugin install computer-use@windows-background-computer-use
```

For one session only, from a local copy: `claude --plugin-dir /path/to/repo/plugin`.

## Settings

The address and token are in `~/.config/computer-use/client.json`, on Windows `%USERPROFILE%\.config\computer-use\client.json`. The service creates the file when you connect the laptop from its menu:

```json
{ "url": "http://127.0.0.1:7820", "token": "TOKEN_FROM_THE_SERVICE" }
```

- On another computer, use the address of the service in your tailnet.
- On Linux run `chmod 600 ~/.config/computer-use/client.json`. Keep the token out of chats and git.
- `COMPUTER_USE_URL` and `COMPUTER_USE_TOKEN` take precedence over the file.

## When the context is added

Only to messages you type yourself, and it **stays in the history of the conversation**. It is not added to messages from other agents, scheduled runs, system notices, `claude -p`, or when the origin of a message is unclear.

- To add it to every message, put `"contextAlways": true` into `client.json`.
- To turn the plugin off in one project, put this into its `.claude/settings.local.json`:

```json
{ "enabledPlugins": { "computer-use@windows-background-computer-use": false } }
```
