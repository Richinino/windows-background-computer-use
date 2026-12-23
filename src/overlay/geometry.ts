// Derived from screen-mcp-overlay (src/shared/geometry.ts, src/shared/layout.ts), Copyright 2026 XelQore, Apache-2.0.
// Changed: conversion works on the whole virtual desktop instead of one display, small windows instead of full-screen ones.
import type { Point, Rect } from '../contract.ts';

/** One monitor in both coordinate systems. `screen` is physical pixels (contract), `dip` and `work` are what Electron windows use. */
export type Display = { screen: Rect; dip: Rect; /** `dip` without the taskbar. */ work: Rect; scale: number };
export type Size = { width: number; height: number };

export const centre = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const inflate = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 });
export const contains = (r: Rect, p: Point): boolean => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
export const asRect = (at: Point | Rect): Rect => 'width' in at ? at : { x: at.x, y: at.y, width: 0, height: 0 };
export const clampPoint = (p: Point, r: Rect): Point => ({
  x: Math.max(r.x, Math.min(p.x, r.x + r.width)), y: Math.max(r.y, Math.min(p.y, r.y + r.height)),
});
export function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}
export function overlapArea(a: Rect, b: Rect): number {
  const i = intersection(a, b);
  return i ? i.width * i.height : 0;
}
/** Moves a box inside `view` without resizing it. */
export const clampBox = (b: Rect, view: Rect, margin = 0): Rect => ({
  ...b,
  x: Math.max(view.x + margin, Math.min(b.x, view.x + view.width - b.width - margin)),
  y: Math.max(view.y + margin, Math.min(b.y, view.y + view.height - b.height - margin)),
});
export function boundsOf(points: Point[]): Rect {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The monitor under a physical point, or null when nobody could see that point. */
export function displayAt(p: Point, displays: Display[]): Display | null {
  // Monitors share edges, so the half-open test decides first and the outer edge is accepted second.
  return displays.find(d => p.x >= d.screen.x && p.y >= d.screen.y && p.x < d.screen.x + d.screen.width && p.y < d.screen.y + d.screen.height)
    ?? displays.find(d => contains(d.screen, p)) ?? null;
}
export function pointToDip(p: Point, d: Display): Point {
  return { x: d.dip.x + (p.x - d.screen.x) / d.scale, y: d.dip.y + (p.y - d.screen.y) / d.scale };
}
export function pointToScreen(p: Point, d: Display): Point {
  return { x: d.screen.x + (p.x - d.dip.x) * d.scale, y: d.screen.y + (p.y - d.dip.y) * d.scale };
}
export function rectToDip(r: Rect, d: Display): Rect {
  return { ...pointToDip(r, d), width: r.width / d.scale, height: r.height / d.scale };
}

/** Electron takes whole DIPs only: the smallest whole box around a drawing. */
export function windowBox(r: Rect): Rect {
  const x = Math.floor(r.x), y = Math.floor(r.y);
  return { x, y, width: Math.ceil(r.x + r.width) - x, height: Math.ceil(r.y + r.height) - y };
}
export const move = <T extends Point>(r: T, by: Point): T => ({ ...r, x: r.x + by.x, y: r.y + by.y });
