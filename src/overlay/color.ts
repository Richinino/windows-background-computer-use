/** Magenta occurs almost nowhere in app windows. The dark and light lines around every stroke carry the contrast, not the colour. */
export const DEFAULT_COLOR = '#ff2d95';
/** The colour comes from an agent and ends in SVG and CSS, so exactly '#rrggbb' passes and nothing else. */
export const safeColor = (c: unknown): string => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : DEFAULT_COLOR);

const rgb = (c: string): number[] => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const luminance = (c: string): number => {
  const [r, g, b] = rgb(c).map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
/** WCAG contrast of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** `top` with opacity `a` over `under`, the way Windows puts a see-through window over what is below. */
export const mix = (top: string, under: string, a: number): string => {
  const u = rgb(under);
  return `#${rgb(top).map((v, i) => Math.round(v * a + u[i]! * (1 - a)).toString(16).padStart(2, '0')).join('')}`;
};

/** [page, text, least contrast under the marker]. We do not know what is below, so a colour has to work on all of them. */
const PAGES: [string, string, number][] = [
  ['#ffffff', '#000000', 4.5], ['#ffffff', '#333333', 4.5], ['#f5f5f5', '#1f1f1f', 4.5], ['#ffffff', '#595959', 3],
  ['#000000', '#ffffff', 4.5], ['#1e1e1e', '#ffffff', 4.5], ['#121212', '#e0e0e0', 4.5], ['#1e1e1e', '#d4d4d4', 4.5], ['#2b2b2b', '#e8e8e8', 4.5], ['#1e1e1e', '#a6a6a6', 3],
];
/** Opacity of the highlighter: the strongest one, 0.2 to 0.45, with which text stays readable on light and dark pages. */
export function markerOpacity(color: string): number {
  for (let a = 45; a > 20; a--) if (PAGES.every(([page, text, least]) => contrast(mix(color, page, a / 100), mix(color, text, a / 100)) >= least)) return a / 100;
  return 0.2;
}
