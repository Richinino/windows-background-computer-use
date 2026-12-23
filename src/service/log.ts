// What the agents did, for the user. Slovak, one line per call, without images and without typed text.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

const MAX_BYTES = 1_000_000;
export type ActionLog = { add(client: string, line: string): void; recent(): string[] };

export function createActionLog(o: { path?: string; now?: () => Date } = {}): ActionLog {
  const recent: string[] = [];
  if (o.path) mkdirSync(dirname(o.path), { recursive: true });
  return {
    add(client, line) {
      const at = (o.now ?? (() => new Date()))();
      const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
      const row = `${day} ${at.toTimeString().slice(0, 8)} [${client}] ${line.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').slice(0, 400)}`;
      recent.push(row);
      if (recent.length > 200) recent.shift();
      if (!o.path) return;
      try {
        try { if (statSync(o.path).size > MAX_BYTES) renameSync(o.path, `${o.path}.old`); } catch { /* no file yet */ }
        appendFileSync(o.path, `${row}\n`, { mode: 0o600 });
      } catch { /* a full disk must not stop the work */ }
    },
    recent: () => [...recent],
  };
}
