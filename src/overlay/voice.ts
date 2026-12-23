import type { Stage, Surface } from './stage.ts';

export type VoiceInfo = { ok: true; name: string } | { ok: false; reason: string };
export type VoiceEntry = { name: string; lang: string; local: boolean };

/** Only a Slovak voice that lives on this computer: an online one would send the text away, another language would mangle it. */
export function pickVoice(all: VoiceEntry[]): VoiceEntry | null {
  const sk = all.filter(v => v.local && /^sk\b/i.test(v.lang.replace('_', '-')));
  return sk.find(v => /filip/i.test(v.name)) ?? sk[0] ?? null;
}

const MISSING = 'Slovenský hlas nie je vo Windows nainštalovaný. Text ukazujem len na obrazovke.';
const FAILED = 'Slovenský hlas sa nepodarilo spustiť. Text ukazujem len na obrazovke.';
const IDLE_MS = 60_000;

/** Speaks through a hidden window, which exists only while it is needed. Never throws: without a voice the text is still on screen. */
export class Speaker {
  private stage: Stage;
  private host: Promise<Surface> | null = null;
  private opened: Surface | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private failed = false;
  private stopNow: (() => void) | null = null;
  constructor(stage: Stage) { this.stage = stage; }

  async voice(): Promise<VoiceInfo> {
    try {
      const v = pickVoice(await this.call<VoiceEntry[]>('voices') ?? []);
      if (!v) return { ok: false, reason: MISSING };
      return this.failed ? { ok: false, reason: FAILED } : { ok: true, name: v.name };
    } catch { return { ok: false, reason: FAILED }; }
    finally { this.rest(); }
  }
  /** Ends when the sentence ends, when stop() is called, or after a time no sentence of that length needs. */
  async speak(text: string): Promise<void> {
    this.stop();
    let stopped = false, limit: ReturnType<typeof setTimeout> | undefined;
    const cut = new Promise<void>(r => {
      this.stopNow = () => { stopped = true; r(); };
      limit = setTimeout(() => { this.failed = true; this.stop(); }, 5000 + text.length * 150);
    });
    const mine = this.stopNow;
    const say = async () => {
      this.failed = false;
      const v = await this.voice();
      if (!v.ok || stopped) return;
      const r = await this.call<{ ok: boolean }>('speak', { text, name: v.name });
      if (!r?.ok && !stopped) this.failed = true;
    };
    await Promise.race([say().catch(() => { this.failed = true; }), cut]);
    clearTimeout(limit);
    if (this.stopNow === mine) this.stopNow = null;
    this.rest();
  }
  stop(): void {
    const s = this.stopNow; this.stopNow = null;
    if (!s) return;
    s();
    this.host?.then(h => h.call('stop')).catch(() => {});
  }
  dispose(): void {
    this.stop();
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.drop();
  }
  private drop(): void {
    // Still opening: close it as soon as it is there.
    if (this.opened) this.opened.close(); else this.host?.then(h => h.close()).catch(() => {});
    this.host = this.opened = null;
  }
  private async call<T>(fn: string, arg?: unknown): Promise<T> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const host = this.host ??= this.stage.open('voice');
    try {
      const h = await host;
      if (this.host === host) this.opened = h;
      return await h.call<T>(fn, arg);
    } catch (e) { if (this.host === host) this.drop(); throw e; }
  }
  private rest(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (!this.host || this.stopNow) return;
    this.idle = setTimeout(() => this.dispose(), IDLE_MS);
  }
}
