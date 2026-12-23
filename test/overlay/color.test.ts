import { describe, expect, test } from 'vitest';
import { contrast, DEFAULT_COLOR, markerOpacity, mix, safeColor } from '../../src/overlay/color.ts';

const steps = ['00', '33', '66', '99', 'cc', 'ff'];
const every = [DEFAULT_COLOR, ...steps.flatMap(r => steps.flatMap(g => steps.map(b => `#${r}${g}${b}`)))];
/** What he sees: the marker lies over the page and over its text alike. */
const seen = (c: string, page: string, text: string) => { const a = markerOpacity(c); return contrast(mix(c, page, a), mix(c, text, a)); };

test('contrast is the WCAG one', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21); expect(contrast('#ffffff', '#777777')).toBeCloseTo(4.48, 1); expect(contrast('#123456', '#123456')).toBe(1);
});
describe('text under the marker stays readable in every colour', () => {
  test.each([['#ffffff', '#000000'], ['#ffffff', '#333333'], ['#f5f5f5', '#1f1f1f'], ['#1e1e1e', '#ffffff'], ['#121212', '#e0e0e0'], ['#1e1e1e', '#d4d4d4'], ['#2b2b2b', '#e8e8e8'], ['#000000', '#ffffff']])('body text on %s in %s: at least 4.5', (page, text) => {
    for (const c of every) expect(seen(c, page, text), c).toBeGreaterThanOrEqual(4.5);
  });
  test.each([['#ffffff', '#595959'], ['#1e1e1e', '#a6a6a6']])('grey side text on %s in %s: at least 3', (page, text) => {
    for (const c of every) expect(seen(c, page, text), c).toBeGreaterThanOrEqual(3);
  });
});
test('the marker is never so weak that it cannot be seen, nor so strong that it paints the text over', () => {
  for (const c of every) { expect(markerOpacity(c)).toBeGreaterThanOrEqual(0.2); expect(markerOpacity(c)).toBeLessThanOrEqual(0.45); }
});
test('only a plain colour passes', () => { expect(safeColor('red;}')).toBe(DEFAULT_COLOR); expect(safeColor('#ABCDEF')).toBe('#abcdef'); });
