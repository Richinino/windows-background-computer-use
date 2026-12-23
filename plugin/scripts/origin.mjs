// Did the user type this message himself? The screen summary goes only with such messages: never with agent mail,
// into a dispatched worker session, a scheduled run, a headless run or a system notification.
// Anything that cannot be told apart counts as "no".
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';

const MAX_TRANSCRIPT = 512 * 1024 * 1024;

// The first line of the brief Orca gives a worker.
const BRIEF = /^[ \t]*You are working inside Orca, a multi-agent IDE\. You are a dispatched worker\./m;
// A prompt that holds one of these was sent by a program, whatever else it says.
const AUTOMATED = [
  BRIEF,
  /^\[Orca event: /m,
  /^\[Orca: (?:it is|the deadline|nothing you were waiting)/m, // Orca's own wake-ups
  /\[SYSTEM NOTIFICATION/,
  /^\[MESSAGE FROM NON/m,
  /<<autonomous-loop/,
];
const BLOCKS = /<(task-notification|teammate-message|agent-message|cross-session-message|channel|system-reminder)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/g;

/** The prompt without what other agents and Claude Code itself put into it. */
function withoutAgentBlocks(prompt) {
  // Terminals mark pasted text; Orca delivers mail and briefs that way too, so the marks go and the text stays.
  const lines = prompt.replace(/\r\n?/g, '\n').replace(/<\/?pasted_content\b[^>\n]*>/g, '').split('\n');
  const mail = lines.findIndex(l => /^\s*──── From: /.test(l));
  if (mail >= 0) {
    // Orca ends mail with its note. Without one: the last ruled line, and without that either, everything.
    let end = lines.findLastIndex((l, i) => i > mail && l.startsWith('[Agent mail.'));
    if (end < 0) end = lines.findLastIndex((l, i) => i > mail && /^─{20,}\s*$/.test(l));
    lines.splice(mail, end < 0 ? lines.length : end - mail + 1);
  }
  return lines
    .filter(l => !/^\[Agent mail\.|^\[Orca: this mail /.test(l))
    .join('\n')
    .replace(BLOCKS, '')
    .replace(/^Another Claude session sent[\s\S]*/m, '')
    .trim();
}

/** Is there anything in the prompt that a person wrote? */
function hasOwnWords(prompt) {
  const own = withoutAgentBlocks(prompt);
  // A leading tag or Orca note that is not known here may well be a new kind of automatic message.
  return own !== '' && !AUTOMATED.some(re => re.test(own)) && !/^<[a-z]+[-_][\w-]*[\s>]|^\[Orca\b/i.test(own);
}

/** The text of a user's message; '' for tool results. */
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.some(b => b?.type === 'tool_result')) return '';
  return content.filter(b => b?.type === 'text').map(b => b.text).join('\n');
}

/** The lines of a file that contain one of the needles, read piece by piece: transcripts grow to many megabytes. */
function* linesWith(path, needles, giveUpAt) {
  let fd;
  try {
    fd = openSync(path, 'r');
  } catch (e) {
    if (e.code === 'ENOENT') return; // the first message of a session: nothing has been written yet
    throw e;
  }
  try {
    if (fstatSync(fd).size > MAX_TRANSCRIPT) throw new Error('transcript too large to check');
    const chunk = Buffer.allocUnsafe(1 << 20);
    let unfinished = [];
    for (;;) {
      const n = readSync(fd, chunk, 0, chunk.length, null);
      if (process.uptime() * 1000 > giveUpAt) throw new Error('no time to check the whole transcript');
      const data = chunk.subarray(0, n);
      const end = data.lastIndexOf(10);
      if (n && end < 0) {
        unfinished.push(Buffer.from(data));
        continue;
      }
      const block = Buffer.concat([...unfinished, data.subarray(0, end + 1)]);
      unfinished = [Buffer.from(data.subarray(end + 1))];
      const starts = new Set();
      for (const needle of needles)
        for (let at = block.indexOf(needle); at >= 0; at = block.indexOf(needle, at + 1)) {
          starts.add(block.lastIndexOf(10, at) + 1);
          const next = block.indexOf(10, at);
          if (next < 0) break;
          at = next;
        }
      for (const start of [...starts].sort((a, b) => a - b)) {
        const stop = block.indexOf(10, start);
        yield block.toString('utf8', start, stop < 0 ? block.length : stop);
      }
      if (!n) return;
    }
  } finally {
    closeSync(fd);
  }
}

/** What the session so far says: is it a worker's, which prompts were scheduled, who started it. */
function readHistory(path, wantFirstOrigin, giveUpAt) {
  if (typeof path !== 'string') throw new Error('no transcript to check');
  const needles = ['You are a dispatched worker', '"name":"CronCreate"', '"name":"ScheduleWakeup"', '"turnOrigin":"scheduled"'];
  if (wantFirstOrigin) needles.push('"turnOrigin":"');
  const history = { worker: false, scheduled: new Set(), firstOrigin: undefined };
  for (const line of linesWith(path, needles, giveUpAt)) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // the last line may still be being written
    }
    if (entry.isSidechain) continue;
    if (entry.type === 'assistant' && Array.isArray(entry.message?.content))
      for (const b of entry.message.content)
        if (b?.type === 'tool_use' && (b.name === 'CronCreate' || b.name === 'ScheduleWakeup') && typeof b.input?.prompt === 'string')
          history.scheduled.add(b.input.prompt.trim());
    let prompt = '';
    if (entry.type === 'user' && !entry.isCompactSummary) {
      history.firstOrigin ??= entry.turnOrigin;
      if (!entry.isMeta || entry.turnOrigin === 'scheduled') prompt = textOf(entry.message?.content);
    } else if (entry.type === 'attachment' && entry.attachment?.type === 'queued_command') prompt = textOf(entry.attachment.prompt);
    if (!prompt) continue;
    if (BRIEF.test(withoutAgentBlocks(prompt))) history.worker = true;
    if (entry.turnOrigin === 'scheduled') history.scheduled.add(prompt.trim());
  }
  return history;
}

/** Prompts of scheduled tasks kept in the project, which may come from an earlier session. */
function savedTasks(dir) {
  const prompts = new Set();
  if (typeof dir !== 'string') return prompts;
  let raw;
  try {
    raw = readFileSync(join(dir, '.claude', 'scheduled_tasks.json'), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return prompts;
    throw e;
  }
  JSON.parse(raw, (key, value) => {
    if (key === 'prompt' && typeof value === 'string') prompts.add(value.trim());
    return value;
  });
  return prompts;
}

/**
 * @param input the hook's stdin JSON
 * @param env the hook's environment
 * @param giveUpAt process uptime in ms after which an unread history counts as unclear (a cold disk is slow)
 * @returns true only when the message is certainly from the person at the keyboard. Never throws.
 */
export function typedByUser(input, env, giveUpAt = Infinity) {
  try {
    if (input.agent_id || env.CLAUDE_JOB_DIR || env.CLAUDE_CODE_REMOTE === 'true') return false;
    // Where a person types: a watched terminal, an Orca chat, the desktop app. `claude -p` and the SDKs say sdk-*.
    const desktop = env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop';
    const terminal = env.CLAUDE_CODE_ENTRYPOINT === 'cli' && env.CLAUDE_CODE_SESSION_ATTENDED === '1';
    if (!desktop && !terminal && env.CLAUDE_CODE_ENTRYPOINT !== 'orca') return false;
    if (!hasOwnWords(input.prompt)) return false;
    const history = readHistory(input.transcript_path, desktop, giveUpAt);
    if (history.worker) return false;
    // The desktop app starts a scheduled task as a new session that looks typed, so its first message stays unclear.
    if (desktop && history.firstOrigin !== 'human') return false;
    // A scheduled prompt arrives as plain text; only its words give it away.
    const said = input.prompt.trim();
    return ![history.scheduled, savedTasks(input.cwd), savedTasks(env.CLAUDE_PROJECT_DIR)].some(s => s.has(said));
  } catch {
    return false;
  }
}
