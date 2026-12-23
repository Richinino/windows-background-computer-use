# Security

This program reads and controls a Windows computer. Please report anything that lets someone else do that, or lets an agent see what the privacy filter should hide.

**Report privately** through [Security → Report a vulnerability](https://github.com/Richinino/windows-background-computer-use/security/advisories/new), not in a public issue. Please leave out real tokens, addresses and pictures of your screen.

Only the latest release gets fixes.

## What it relies on

- The service listens on `127.0.0.1` only. Every request needs a token, and the host name has to be on the allowed list. Only a hash of the token is stored on the computer.
- **Whoever has the token controls the computer.** Never put the service on a public address.
- Text on the screen may try to give orders to the agent. The agent is told to treat it as data, but no model follows that every time.
- The service refuses any Cua Driver other than the version it was tested with, checked by SHA-256.
