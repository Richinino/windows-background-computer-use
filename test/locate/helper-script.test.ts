// The C# inside helper.ps1, with a made-up program in place of Windows. Needs PowerShell: any Windows has it, elsewhere set CU_PWSH.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const exe = process.env.CU_PWSH ?? (process.platform === 'win32' ? 'powershell.exe' : '');

test.skipIf(!exe)('select tells the truth about the selection, and a match is the one that was asked for', () => {
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'helper-check.ps1')], { encoding: 'utf8', env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: '1' } });
  expect(r.stderr).toBe('');
  expect(Object.fromEntries(r.stdout.trim().split(/\r?\n/).map(l => l.split('=')))).toEqual({
    'selected': 'verified',
    'ignored': 'refused',
    'failed, nothing changed': 'refused',
    'timeout after selecting': 'verified',
    'timeout, selection unreadable': 'unverified',
    'selected, unreadable': 'unverified',
    'same word elsewhere, ignored': 'refused',
    'same word elsewhere, failed': 'refused',
    'already selected': 'verified',
    'selected, other names for its ends': 'verified',
    'same word elsewhere, other names for its ends': 'refused',
    'search drifts by paragraphs': '30-44',
    'search drifts, second of two': '45-59',
    'no search, line ends count as one': '48-62',
    'no search, text over line ends': '3-9',
    'edit, inside a line': '10,0,40,20',
    'edit, over two lines': '40,0,60,20,0,20,40,20',
    'edit, broken at a space': '40,0,50,20,0,20,40,20',
    'edit, one letter': '0,0,8,20',
    'edit, second of two selected': 'verified 3-5',
    'edit, text changed meanwhile': 'refused 0-0',
    'edit classes': 'True True False False',
    'first word': '0-5',
    'second word': '8-13',
    'first word the search does not see': '0-5',
  });
}, 60_000);
