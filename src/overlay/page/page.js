// Derived from screen-mcp-overlay (src/renderer/overlay/overlay.ts), Copyright 2026 XelQore, Apache-2.0.
// Changed: a plain painter for strokes and texts prepared by the main process; it decides nothing about places.
// Plain JavaScript on purpose: the browser cannot load TypeScript and this project has no build step.
'use strict';
const DARK = '#17171a', LIGHT = '#ffffff';
/** Clicks in the first moments were meant for whatever was here before the question appeared. */
const TOO_SOON_MS = 400;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const size = e => { const r = e.getBoundingClientRect(); return { width: Math.ceil(r.width), height: Math.ceil(r.height) }; };
let chip = null, said = null;

window.overlay = {
  /** strokes in global DIP, box = this window; lines of a text have their own delay and time. Each path is a dark band, a light band and the colour, so it shows on any background.
   *  Does not wait for the animation: a covered window gets no frames, and the main process keeps the time. */
  draw({ strokes, bands = [], opacity, box, ms, color }) {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
    // Sized by the drawing and not by the window: Windows makes very flat windows higher than asked.
    svg.setAttribute('width', box.width); svg.setAttribute('height', box.height);
    for (const { d, width, fill, band = 1, delay = 0, ms: own = ms } of strokes) {
      for (const [extra, colour] of [[4 * band, DARK], [2 * band, LIGHT], [0, color]]) {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', d); p.setAttribute('stroke-width', width + extra + (fill ? 0.5 * band : 0)); p.setAttribute('stroke', colour);
        if (fill) { p.style.fill = colour; if (ms) p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 80, delay: ms, fill: 'backwards' }); }
        else if (ms) {
          p.setAttribute('pathLength', 1);
          p.animate([{ strokeDasharray: '1 2', strokeDashoffset: 1.01 }, { strokeDasharray: '1 2', strokeDashoffset: 0 }], { duration: own, delay, fill: 'backwards' });
        }
        svg.append(p);
      }
    }
    if (bands.length) marker(svg, bands, box, ms, color, opacity);
    document.body.replaceChildren(svg);
  },
  /** caption: { text, widths } gives one size per width; label: { text }; question: { message, options }. */
  measure({ text, widths, message, options, color }) {
    document.documentElement.style.setProperty('--agent', color);
    if (options) return size(question(message, options));
    chip = el('div', `chip ${widths ? 'caption' : 'label'}`);
    chip.append(widths ? el('p', '', text) : text);
    document.body.replaceChildren(chip);
    return widths ? widths.map(w => { chip.style.maxWidth = `${w}px`; return size(chip); }) : size(chip);
  },
  caption({ width }) { chip.style.maxWidth = `${width}px`; },
  answer() { const t = performance.now(); return new Promise(done => { said = i => { if (performance.now() - t >= TOO_SOON_MS) done(i); }; }); },

  async voices() {
    const s = window.speechSynthesis;
    if (!s.getVoices().length) await new Promise(r => { s.addEventListener('voiceschanged', r, { once: true }); setTimeout(r, 1500); });
    return s.getVoices().map(v => ({ name: v.name, lang: v.lang, local: v.localService }));
  },
  speak({ text, name, volume = 1 }) {
    const s = window.speechSynthesis, voice = s.getVoices().find(v => v.name === name && v.localService);
    if (!voice) return { ok: false, error: 'voice-unavailable' };
    // The page keeps the sentence, otherwise the browser may throw it away before it ends.
    const u = window.sentence = new SpeechSynthesisUtterance(text);
    Object.assign(u, { voice, lang: voice.lang, volume });
    return new Promise(done => {
      u.onend = () => done({ ok: true }); u.onerror = e => done({ ok: false, error: e.error });
      s.cancel(); s.speak(u);
    });
  },
  stop() { window.speechSynthesis.cancel(); },
};

/** The see-through colour over each line, and around all of them a thin dark and light edge for pages of the same colour.
 *  The mask keeps the edge out of every band, so no line ever runs through the words. */
function marker(svg, bands, box, ms, color, opacity) {
  const add = (to, tag, at) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); to.append(e); return e; };
  const place = ({ x, y, width, height }) => ({ x, y, width, height, 'shape-rendering': 'crispEdges' });
  const mask = add(svg, 'mask', { id: 'outside', maskUnits: 'userSpaceOnUse', ...place(box) });
  add(mask, 'rect', { ...place(box), fill: '#fff' });
  for (const b of bands) add(mask, 'rect', { ...place(b), fill: '#000' });
  for (const b of bands) {
    const line = add(svg, 'g', {}), edge = add(line, 'g', { mask: 'url(#outside)', opacity: 0.5 });
    add(edge, 'rect', { ...place(b), fill: 'none', stroke: DARK, 'stroke-width': 3 }); add(edge, 'rect', { ...place(b), fill: 'none', stroke: LIGHT, 'stroke-width': 1.5 });
    add(line, 'rect', { ...place(b), fill: color, 'fill-opacity': opacity });
    const left = b.x - box.x - 2, right = box.x + box.width - b.x - b.width - 2, cut = r => `inset(0px ${r}px 0px ${left}px) view-box`;
    if (ms) line.animate([{ clipPath: cut(right + b.width + 4) }, { clipPath: cut(right) }], { duration: b.ms ?? ms, delay: b.delay ?? 0, fill: 'backwards' });
  }
}

function question(message, options) {
  const box = el('div', 'chip ask'), row = el('div'), close = el('button', 'close', '✕');
  close.setAttribute('aria-label', 'Zavrieť'); close.onclick = () => said?.(null);
  options.forEach((o, i) => { const b = el('button', '', o); b.onclick = () => said?.(i); row.append(b); });
  box.append(el('p', '', message), close, row);
  document.body.replaceChildren(box);
  return box;
}
