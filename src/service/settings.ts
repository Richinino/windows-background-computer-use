// Settings the user may change by hand or from the tray, and the tokens of clients. Two small JSON files.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

const word = z.string().trim().min(1).max(200), words = z.array(word).max(500).default([]);
const schema = z.object({
  port: z.number().int().min(1).max(65535).default(7820),
  /** Names under which `tailscale serve` passes requests on, e.g. "laptop.example.ts.net". Loopback is always allowed. */
  allowedHosts: words,
  askBeforeMouse: z.boolean().default(false),
  /** Added to the built-in privacy lists, which cannot be shortened. */
  privateApps: words, privateDomains: words, privateTitles: words,
  /** Extra program names that turn the engine off while they run. */
  games: words,
  driverPath: z.string().default(''),
});
export type Settings = z.infer<typeof schema>;
/** These protect him, so a list with a mistake keeps everything it had and also takes its good entries. */
const GUARDS: (keyof Settings)[] = ['privateApps', 'privateDomains', 'privateTitles', 'games'];

/** Never throws and never empties a list: a wrong value keeps the old one, and `problems` says so for the user. */
export function parseSettings(raw: unknown, old?: Settings): { settings: Settings; problems: string[] } {
  const base = old ?? schema.parse({}), problems: string[] = [], keeps = old ? 'Platí doterajšia hodnota.' : 'Platí predvolená hodnota.';
  if (raw === undefined && !old) return { settings: base, problems };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { settings: base, problems: [`Súbor s nastaveniami nemá správny tvar. ${old ? 'Platia doterajšie nastavenia.' : 'Platia predvolené nastavenia.'}`] };
  const given = raw as Record<string, unknown>, out: Record<string, unknown> = {};
  for (const [name, type] of Object.entries(schema.shape)) {
    const key = name as keyof Settings, r = type.safeParse(given[key]);
    if (r.success) { out[key] = r.data; continue; }
    if (!GUARDS.includes(key)) { out[key] = base[key]; problems.push(`Nastavenie ${key} má chybnú hodnotu. ${keeps}`); continue; }
    const v = given[key], good = (Array.isArray(v) ? v : [v]).flatMap(x => { const w = word.safeParse(x); return w.success ? [w.data] : []; });
    out[key] = [...new Set([...base[key] as string[], ...good])];
    problems.push(`Zoznam ${key} má chybný zápis. Platia ${old ? 'doterajšie položky aj ' : ''}správne napísané položky, chybné sa vynechali.`);
  }
  // A misspelled name would otherwise protect nothing without a word.
  for (const name of Object.keys(given)) if (!(name in schema.shape)) problems.push(`Nastavenie „${name.slice(0, 40)}“ nepoznám, preto sa nepoužíva.`);
  return { settings: out as Settings, problems };
}

/** Where a small JSON file lives. In memory when there is no path (tests). */
export function jsonFile(path?: string): { read(): unknown; write(v: unknown): void } {
  let memory: unknown;
  if (!path) return { read: () => memory, write(v) { memory = structuredClone(v); } };
  return {
    read() {
      let text: string;
      try { text = readFileSync(path, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw e; }
      return JSON.parse(text.replace(/^\uFEFF/, '')); // Notepad may add a byte order mark
    },
    write(v) {
      mkdirSync(dirname(path), { recursive: true });
      const next = `${path}.new`;
      writeFileSync(next, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
      renameSync(next, path); // never half a file
    },
  };
}
type JsonFile = ReturnType<typeof jsonFile>;

export function createSettings(file: JsonFile): { get(): Settings; /** In Slovak, for the tray: what is wrong in the file. */ problems(): string[]; update(p: Partial<Settings>): void; reload(): void; onChange(cb: (s: Settings) => void): void } {
  let { settings: now, problems } = parseSettings(file.read());
  const listeners: ((s: Settings) => void)[] = [];
  const set = (s: Settings) => { now = s; for (const cb of listeners) cb(now); };
  return {
    get: () => now,
    problems: () => problems,
    update(p) { const s = schema.parse({ ...now, ...p }); file.write(s); set(s); },
    /** Throws when the file is not JSON; the settings in use then stay. */
    reload() { const r = parseSettings(file.read(), now); problems = r.problems; set(r.settings); },
    onChange(cb) { listeners.push(cb); },
  };
}
export type SettingsStore = ReturnType<typeof createSettings>;

export type Client = { id: string; name: string; hash: string; createdAt: string };
const clientSchema = z.array(z.object({ id: z.string(), name: z.string(), hash: z.string().regex(/^[0-9a-f]{64}$/), createdAt: z.string() }));
const digest = (token: string) => createHash('sha256').update(token).digest(); // the token is 256 random bits, so a slow hash adds nothing

export function createClients(file: JsonFile): {
  list(): Omit<Client, 'hash'>[]; add(name: string): { id: string; token: string }; revoke(id: string): void;
  verify(token: string): Client | null; onRevoke(cb: (id: string) => void): void;
} {
  let all: Client[] = clientSchema.parse(file.read() ?? []);
  const listeners: ((id: string) => void)[] = [];
  return {
    list: () => all.map(({ hash: _, ...c }) => c),
    /** The token is returned here once and stored only as a hash. */
    add(name) {
      const token = `cu_${randomBytes(32).toString('base64url')}`, id = randomBytes(6).toString('hex');
      const next = [...all, { id, name: name.trim().slice(0, 60) || 'klient', hash: digest(token).toString('hex'), createdAt: new Date().toISOString() }];
      file.write(next); all = next;
      return { id, token };
    },
    revoke(id) {
      const next = all.filter(c => c.id !== id);
      file.write(next); all = next;
      for (const cb of listeners) cb(id);
    },
    verify(token) {
      const got = digest(token);
      let found: Client | null = null;
      for (const c of all) if (timingSafeEqual(Buffer.from(c.hash, 'hex'), got)) found = c; // always looks at every client
      return found;
    },
    onRevoke(cb) { listeners.push(cb); },
  };
}
export type Clients = ReturnType<typeof createClients>;
/** An entry of allowedHosts as the browser and the client write it: people also paste the whole address. */
export const hostOf = (entry: string): string => entry.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
