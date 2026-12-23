// Where the service is and which token to use. Read from outside the plugin, never stored in it.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_URL = 'http://127.0.0.1:7820';
const text = v => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/**
 * ~/.config/computer-use/client.json ({"url", "token"}), or the file named in COMPUTER_USE_CLIENT_FILE, overridden by COMPUTER_USE_URL and COMPUTER_USE_TOKEN.
 * `always` ("contextAlways": true, or COMPUTER_USE_CONTEXT_ALWAYS=1) adds the screen summary to every message.
 * @returns {{ url: URL, token: string, always: boolean } | null} null when there is no usable token or URL. Never throws.
 */
export function loadSettings(env = process.env) {
  let file;
  try {
    file = JSON.parse(readFileSync(text(env.COMPUTER_USE_CLIENT_FILE) ?? join(homedir(), '.config', 'computer-use', 'client.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {}
  const token = text(env.COMPUTER_USE_TOKEN) ?? text(file?.token);
  // Visible ASCII only: anything else cannot go into a header.
  if (!token || !/^[\x21-\x7e]+$/.test(token)) return null;
  const always = env.COMPUTER_USE_CONTEXT_ALWAYS === '1' || file?.contextAlways === true;
  try {
    const url = new URL(text(env.COMPUTER_USE_URL) ?? text(file?.url) ?? DEFAULT_URL);
    return url.protocol === 'http:' || url.protocol === 'https:' ? { url, token, always } : null;
  } catch {
    return null;
  }
}

/** A path of the service under the base URL, which may have a path of its own. */
export function endpoint(base, path) {
  const url = new URL(base);
  url.pathname = url.pathname.replace(/\/+$/, '') + path;
  return url;
}
