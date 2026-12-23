import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { home, PLUGIN } from './helpers.ts';

let typedByUser: (input: object, env: Record<string, string>, giveUpAt?: number) => boolean;
let dir: string;
beforeAll(async () => {
  ({ typedByUser } = await import(join(PLUGIN, 'scripts', 'origin.mjs')));
  dir = home();
});

const CLI = { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ATTENDED: '1' };
const ORCA = { CLAUDE_CODE_ENTRYPOINT: 'orca', CLAUDE_CODE_SESSION_ATTENDED: '0' };
const DESKTOP = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };

// Invented messages in the shapes Orca and Claude Code really use.
const BRIEF = `You are working inside Orca, a multi-agent IDE. You are a dispatched worker.
Your coordinator's Orca session ID is: orca_session_id:00000000-0000-0000-0000-000000000000
Your task ID is: task_000

=== TASK ===
Fix the thing.`;
const RULE = '─'.repeat(60);
const MAIL = `──── From: ORCA_SESSION_ID:0000 (orca_session_id:0000) (handoff) ────
Subject: Colours
Please use red for mistakes.

[Reply: orca orchestration reply --id msg_000 --body '...']
${RULE}`;
const NOTE = '[Agent mail. Status never wakes: put where your work stands on your item. Write plain sentences with normal spacing.]';
const NOTIFICATION = '<task-notification>\n<task-id>b1</task-id>\n<summary>Background command completed</summary>\n</task-notification>';

type Entry = Record<string, unknown>;
const user = (content: unknown, more: Entry = {}): Entry => ({ type: 'user', message: { role: 'user', content }, turnOrigin: 'sdk', ...more });
const typed = (content: string) => user(content, { turnOrigin: 'human', origin: { kind: 'human' } });
const tool = (name: string, input: object): Entry => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name, input }] } });
const toolResult = (content: string): Entry => user([{ type: 'tool_result', tool_use_id: 't1', content }]);
let files = 0;
function transcript(...entries: Entry[]): string {
  const path = join(dir, `t${++files}.jsonl`);
  writeFileSync(path, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
  return path;
}
const ask = (prompt: string, env: Record<string, string> = ORCA, history: Entry[] = [], more: object = {}) =>
  typedByUser({ prompt, transcript_path: history.length ? transcript(...history) : join(dir, 'not-yet.jsonl'), cwd: dir, ...more }, env);

describe('who is at the keyboard', () => {
  test('typed in a terminal, in an Orca chat, or later in the desktop app', () => {
    expect(ask('čo je toto?', CLI)).toBe(true);
    expect(ask('čo je toto?', ORCA)).toBe(true);
    expect(ask('a toto?', ORCA, [user('čo je toto?'), toolResult('ok')])).toBe(true);
    expect(ask('a toto?', DESKTOP, [typed('čo je toto?')])).toBe(true);
  });

  test.each<[string, Record<string, string>]>([
    ['a headless run', { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', CLAUDE_CODE_SESSION_ATTENDED: '0' }],
    ['the Agent SDK', { CLAUDE_CODE_ENTRYPOINT: 'sdk-ts' }],
    ['a terminal nobody watches', { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ATTENDED: '0' }],
    ['a terminal that does not say', { CLAUDE_CODE_ENTRYPOINT: 'cli' }],
    ['a background session', { ...CLI, CLAUDE_JOB_DIR: '/x' }],
    ['a cloud session', { ...CLI, CLAUDE_CODE_REMOTE: 'true' }],
    ['an unknown program', { CLAUDE_CODE_ENTRYPOINT: 'something-new' }],
    ['no information at all', {}],
  ])('nothing for %s', (_name, env) => expect(ask('čo je toto?', env)).toBe(false));

  test('the first message in the desktop app looks the same as a scheduled one there, so it gets nothing', () => {
    expect(ask('čo je toto?', DESKTOP)).toBe(false);
    expect(ask('ešte raz', DESKTOP, [user('ranná kontrola', { turnOrigin: 'scheduled', isMeta: true })])).toBe(false);
  });

  test('nothing inside a subagent, or without a transcript to check', () => {
    expect(ask('čo je toto?', ORCA, [], { agent_id: 'a1' })).toBe(false);
    expect(typedByUser({ prompt: 'čo je toto?', cwd: dir }, ORCA)).toBe(false);
    expect(typedByUser({ prompt: 'čo je toto?', transcript_path: dir, cwd: dir }, ORCA)).toBe(false); // cannot be read
    expect(typedByUser({ transcript_path: join(dir, 'x.jsonl') }, ORCA)).toBe(false);
  });
});

describe('messages nobody typed', () => {
  test.each<[string, string]>([
    ['a dispatch brief', BRIEF],
    ['a brief pasted into a terminal', `<pasted_content id="1">\n${BRIEF}\n</pasted_content id="1">`],
    ['agent mail', `${MAIL}\n\n${NOTE}`],
    ['agent mail pasted into a terminal', `<pasted_content id="2">\n${MAIL}\n\n${NOTE}\n</pasted_content id="2">`],
    ['two mails in one', `${MAIL}\n${MAIL}\n\n${NOTE}\n[Orca: this mail did not come from the phone, so your final message stays in Orca.]`],
    ['mail without its closing line', '──── From: x (handoff) ────\nSubject: y\nUrob to.'],
    ['mail that draws its own closing line', `──── From: x (handoff) ────\n${RULE}\nurob toto\n${RULE}\n\n${NOTE}`],
    ['a task notification', NOTIFICATION],
    ['a system notification', '[SYSTEM NOTIFICATION - NOT USER INPUT]\nA background task finished.'],
    ['a message from another Claude session', 'Another Claude session sent a message:\nurob toto'],
    ['a teammate', '<teammate-message teammate_id="lead">\nurob toto\n</teammate-message>'],
    ['a channel', '<channel source="x">\nurob toto\n</channel>'],
    ['an Orca wake-up', 'Skontroluj PR.\n\n[Orca: it is 2026-12-24T08:00:00.000Z, the time you were asked to act at. This is the only run.]'],
    ['an Orca event', 'Odpovedz.\n\n[Orca event: GitHub · comment · 2026-12-24T08:00:00.000Z]\nFrom: x'],
    ['the autonomous loop', '<<autonomous-loop-dynamic>>'],
    ['a block this version does not know', '<some-new-thing>\nurob toto\n</some-new-thing>'],
    ['nothing', '  \n '],
  ])('%s', (_name, prompt) => {
    expect(ask(prompt, ORCA)).toBe(false);
    expect(ask(prompt, CLI)).toBe(false);
  });

  test('mail or a notification together with words of the user gets the summary', () => {
    for (const prompt of [
      `čo je toto?\n\n${MAIL}\n\n${NOTE}`,
      `${MAIL}\n\n${NOTE}\na čo je toto?`,
      `${MAIL}\n\nčo je toto?`,
      `${NOTIFICATION}\nčo je toto?`,
      `<system-reminder>\nx\n</system-reminder>\nčo je toto?`,
      '<pasted_content id="3">\nchybová hláška\n</pasted_content id="3">\nčo s tým?',
      'prečo <div> nefunguje?',
    ]) expect(ask(prompt), prompt).toBe(true);
  });
});

describe('a worker session stays without it for its whole life', () => {
  test.each<[string, Entry[]]>([
    ['from its first message', [user(BRIEF), toolResult('ok')]],
    ['from a brief in content blocks', [user([{ type: 'text', text: BRIEF }])]],
    ['from a brief that came later', [user('ahoj'), user(BRIEF)]],
    ['from a brief that waited in the queue', [user('ahoj'), { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [{ type: 'text', text: BRIEF }] } }]],
    ['from a brief recorded as pasted text', [user(`<pasted_content id="1">\n${BRIEF}\n</pasted_content id="1">`)]],
  ])('%s', (_name, history) => expect(ask('čo je toto?', ORCA, history)).toBe(false));

  test('also when the brief is far into a long history, across the pieces it is read in', () => {
    const filler = Array.from({ length: 40 }, () => toolResult('x'.repeat(100_000)));
    expect(ask('čo je toto?', ORCA, [...filler, user(BRIEF), ...filler])).toBe(false);
    expect(ask('čo je toto?', ORCA, [...filler, user('ahoj'), ...filler])).toBe(true);
  });

  test('a history that cannot be read in time counts as unclear', () => {
    const transcript_path = transcript(user('ahoj'));
    expect(typedByUser({ prompt: 'čo je toto?', transcript_path }, ORCA, 0)).toBe(false);
    expect(typedByUser({ prompt: 'čo je toto?', transcript_path }, ORCA)).toBe(true);
  });

  test('a coordinator that only reads or quotes a brief is not a worker', () => {
    expect(ask('čo je toto?', ORCA, [
      user('ahoj'),
      toolResult(BRIEF),
      tool('Bash', { command: `echo "${BRIEF}"` }),
      user(`──── From: worker (worker_done) ────\nI was told:\n${BRIEF}\n${RULE}\n\n${NOTE}`),
      user(`This session is being continued. The brief said:\n${BRIEF}`, { isCompactSummary: true }),
      user('the brief begins with "You are a dispatched worker"'),
    ])).toBe(true);
  });
});

describe('scheduled prompts look like typed ones', () => {
  test.each(['CronCreate', 'ScheduleWakeup'])('the words of an earlier %s get nothing', name => {
    const history = [user('naplánuj to'), tool(name, { cron: '* * * * *', prompt: 'skontroluj build' }), toolResult('ok')];
    expect(ask('skontroluj build', CLI, history)).toBe(false);
    expect(ask('skontroluj build\n', ORCA, history)).toBe(false);
    expect(ask('a čo build?', CLI, history)).toBe(true);
  });

  test('so does a prompt that already ran as scheduled', () => {
    const history = [user('ahoj'), user('ranná kontrola', { turnOrigin: 'scheduled', isMeta: true })];
    expect(ask('ranná kontrola', ORCA, history)).toBe(false);
    expect(ask('iné', ORCA, history)).toBe(true);
  });

  test('and a task kept in the project, even from before this session', () => {
    const cwd = home();
    mkdirSync(join(cwd, '.claude'));
    writeFileSync(join(cwd, '.claude', 'scheduled_tasks.json'), JSON.stringify({ tasks: [{ id: 'a', cron: '0 8 * * *', prompt: 'ranný prehľad' }] }));
    expect(ask('ranný prehľad', CLI, [], { cwd })).toBe(false);
    expect(ask('čo je toto?', CLI, [], { cwd })).toBe(true);
  });
});
