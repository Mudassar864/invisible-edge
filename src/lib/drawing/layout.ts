/**
 * Screen layout of every drawing tool: the primitives to paint plus the edit handles.
 * The same layout is painted and hit-tested, so what you click is what you see.
 */
import type { DrawingItem } from '@/types/trading';
import type { Handle, Layout, Prim, Projector, TextPrim } from './engine';
import { SHAPE_TEXT, TOOL_DEFS, defaultTextAlign } from './tools';

type XY = { x: number; y: number };

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];
export const FIB_EXT_LEVELS = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618, 2, 2.618];
const FIB_EXT_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#9c27b0', '#e91e63'];
const FIB_CHANNEL_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];
const FIB_CHANNEL_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86', '#2962ff', '#9c27b0'];
const FIB_TIME_SEQ = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144];
const FAN_LEVELS = [0.25, 0.382, 0.5, 0.618, 0.75, 1];
const FAN_COLORS = ['#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];
const GANN_LEVELS = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
const GANN_COLORS = ['#787b86', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#787b86'];
const GANN_FAN: [number, number][] = [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]];
const GANN_FAN_COLORS = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#2962ff', '#4caf50', '#ffeb3b', '#ff9800', '#f23645'];

const BOX_HANDLES: { code: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'; fx: number; fy: number; cursor: string }[] = [
  { code: 'nw', fx: 0, fy: 0, cursor: 'nwse-resize' },
  { code: 'n', fx: 0.5, fy: 0, cursor: 'ns-resize' },
  { code: 'ne', fx: 1, fy: 0, cursor: 'nesw-resize' },
  { code: 'e', fx: 1, fy: 0.5, cursor: 'ew-resize' },
  { code: 'se', fx: 1, fy: 1, cursor: 'nwse-resize' },
  { code: 's', fx: 0.5, fy: 1, cursor: 'ns-resize' },
  { code: 'sw', fx: 0, fy: 1, cursor: 'nesw-resize' },
  { code: 'w', fx: 0, fy: 0.5, cursor: 'ew-resize' },
];

/** Font of drawing labels (the inline text editor uses it too) */
export const DRAWING_FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/** End of the ray from a through b, clipped just outside the pane */
export function rayEnd(a: XY, b: XY, w: number, h: number): XY {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (!dx && !dy) return b;
  let t = Infinity;
  if (dx > 0) t = Math.min(t, (w + 50 - a.x) / dx);
  else if (dx < 0) t = Math.min(t, (-50 - a.x) / dx);
  if (dy > 0) t = Math.min(t, (h + 50 - a.y) / dy);
  else if (dy < 0) t = Math.min(t, (-50 - a.y) / dy);
  if (!Number.isFinite(t) || t < 1) t = 1;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

export const fmtDuration = (sec: number) => {
  const s = Math.abs(Math.round(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
};

/** 1234 -> 1.23K, 4500000 -> 4.5M */
export const fmtVolume = (v: number) => {
  const units: [number, string][] = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [n, u] of units) if (v >= n) return `${Number((v / n).toFixed(2))}${u}`;
  return String(Number(v.toFixed(2)));
};

const signed = (v: string, n: number) => `${n >= 0 ? '+' : ''}${v}`;
const ratio = (num: number, den: number) => (den ? Math.abs(num / den).toFixed(3) : '—');

/** Quadratic curve from a to b that passes through m at its middle */
function curveThrough(a: XY, b: XY, m: XY, steps = 40): XY[] {
  const cx = 2 * m.x - (a.x + b.x) / 2;
  const cy = 2 * m.y - (a.y + b.y) / 2;
  const out: XY[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
  }
  return out;
}

export const shapeTextFont = (d: DrawingItem) =>
  `${d.italic ? 'italic ' : ''}${d.bold ? 700 : 400} ${d.fontSize || 14}px ${DRAWING_FONT}`;

/**
 * Text written on a line or box: along the line (or upright in the box), at the drawing's
 * alignment. Null for tools without text or points outside the chart's data.
 */
export function shapeTextPrim(d: DrawingItem, p: Projector): TextPrim | null {
  const kind = SHAPE_TEXT[d.type];
  if (!kind || !d.points[0]) return null;
  const pts: XY[] = [];
  for (const q of d.points) {
    const x = p.x(q.time);
    const y = p.y(q.price);
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    pts.push({ x, y });
  }
  const def = defaultTextAlign(d.type);
  const h = d.hAlign ?? def.hAlign;
  const v = d.vAlign ?? def.vAlign;
  const ax = h === 'left' ? 0 : h === 'right' ? 1 : 0.5;
  const base = { k: 'text' as const, text: d.text || '', font: shapeTextFont(d), fg: d.textColor || d.color || '#2962ff' };
  const off = 5 + (d.width || 2) / 2;

  if (d.type === 'vline') {
    // Reads upwards beside the line; left / right choose the side, top / bottom the place
    const at = v === 'top' || v === 'above' ? 1 : v === 'middle' ? 0.5 : 0;
    return {
      ...base,
      x: pts[0].x + (h === 'left' ? -off : h === 'right' ? off : 0),
      y: at === 1 ? 10 : at === 0 ? p.h - 10 : p.h / 2,
      angle: -Math.PI / 2,
      ax: at,
      ay: 1 - ax,
      cut: h === 'center',
    };
  }

  if (kind === 'line') {
    let from = pts[0];
    let to = pts[1];
    if (d.type === 'hline' || d.type === 'hray') {
      // Stay clear of the price tag at the right edge
      const right = p.w - 16 - p.formatPrice(d.points[0].price).length * 7;
      from = { x: d.type === 'hline' ? 0 : Math.max(0, pts[0].x), y: pts[0].y };
      to = { x: Math.max(from.x + 20, right), y: pts[0].y };
    }
    if (!to) return null;
    // Always read left to right, whichever way the line was drawn
    if (from.x > to.x || (from.x === to.x && from.y < to.y)) [from, to] = [to, from];
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    const along = ax === 0 ? 10 : ax === 1 ? len - 10 : len / 2;
    const middle = v === 'middle';
    const side = middle ? 0 : v === 'top' || v === 'above' ? -off : off;
    return {
      ...base,
      x: from.x + Math.cos(angle) * along - Math.sin(angle) * side,
      y: from.y + Math.sin(angle) * along + Math.cos(angle) * side,
      angle,
      ax,
      ay: middle ? 0.5 : side < 0 ? 1 : 0,
      cut: middle,
    };
  }

  // Outer box of the shape, and the part of it where text stays inside the outline
  let x1: number, y1: number, x2: number, y2: number;
  if (d.type === 'circle') {
    if (!pts[1]) return null;
    const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    [x1, y1, x2, y2] = [pts[0].x - r, pts[0].y - r, pts[0].x + r, pts[0].y + r];
  } else {
    if (pts.length < (d.type === 'triangle' ? 3 : 2)) return null;
    x1 = Math.min(...pts.map(q => q.x));
    x2 = Math.max(...pts.map(q => q.x));
    y1 = Math.min(...pts.map(q => q.y));
    y2 = Math.max(...pts.map(q => q.y));
  }
  const outside = v === 'above' || v === 'below';
  let cx = (x1 + x2) / 2;
  let cy = (y1 + y2) / 2;
  let hw = (x2 - x1) / 2;
  let hh = (y2 - y1) / 2;
  if (!outside && d.type !== 'rect') {
    const k = d.type === 'triangle' ? 0.4 : Math.SQRT1_2;
    hw *= k;
    hh *= k;
    if (d.type === 'triangle') {
      cx = (pts[0].x + pts[1].x + pts[2].x) / 3;
      cy = (pts[0].y + pts[1].y + pts[2].y) / 3;
    }
  }
  const padX = d.type === 'rect' && !outside ? 8 : 0;
  const padY = d.type === 'rect' ? 6 : 0;
  const place = {
    above: { y: y1 - 6, ay: 1 },
    top: { y: cy - hh + padY, ay: 0 },
    middle: { y: cy, ay: 0.5 },
    bottom: { y: cy + hh - padY, ay: 1 },
    below: { y: y2 + 6, ay: 0 },
  }[v];
  return {
    ...base,
    x: ax === 0 ? cx - hw + padX : ax === 1 ? cx + hw - padX : cx,
    y: place.y,
    ay: place.ay,
    ax,
    angle: 0,
  };
}

/**
 * Layout of one drawing in screen space. `preview` is true while it is being drawn.
 * `text`: 'add' offers "+ Add text" on an empty line or box, 'editing' keeps the text's
 * room but leaves it unpainted (the text field sits there).
 */
export function layoutDrawing(d: DrawingItem, p: Projector, preview = false, text?: 'add' | 'editing'): Layout {
  const prims: Prim[] = [];
  const handles: Handle[] = [];
  const pts = d.points.map(q => ({ ...q, x: p.x(q.time), y: p.y(q.price) }));
  const ok = (q?: { x: number | null | undefined; y: number | null | undefined }): q is { x: number; y: number } =>
    !!q && q.x != null && q.y != null && Number.isFinite(q.x) && Number.isFinite(q.y);
  const all = pts.every(ok);
  const xy = pts.map(q => ({ x: q.x as number, y: q.y as number }));
  const [a, b, c] = pts;
  const pointHandles = (count = pts.length) => {
    for (let i = 0; i < Math.min(count, pts.length); i++)
      if (ok(pts[i])) handles.push({ x: pts[i].x!, y: pts[i].y!, role: i, cursor: 'move' });
  };
  const color = d.color || '#2962ff';
  const fill = d.fillOpacity ?? 0.18;
  const muted = p.isDark ? '#d1d4dc' : '#131722';
  const labelBg = p.isDark ? 'rgba(19,23,34,0.92)' : 'rgba(255,255,255,0.95)';
  const smallFont = `11px ${DRAWING_FONT}`;
  const def = TOOL_DEFS[d.type];

  /** Name tag next to a pattern point: above a peak, below a trough */
  const pointTag = (i: number, text: string) => {
    const q = xy[i];
    if (!q) return;
    const prev = xy[i - 1] ?? xy[i + 1];
    const next = xy[i + 1] ?? xy[i - 1];
    const peak = !prev || !next ? true : q.y <= Math.min(prev.y, next.y) + 0.5;
    prims.push({ k: 'label', x: q.x, y: peak ? q.y - 22 : q.y + 6, anchor: 'center', text, bg: color, fg: '#fff', font: `600 11px ${DRAWING_FONT}` });
  };
  const dashed = (u: XY, v: XY, text?: string) => {
    prims.push({ k: 'seg', x1: u.x, y1: u.y, x2: v.x, y2: v.y, dash: [4, 4], width: 1 });
    if (text) prims.push({ k: 'label', x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 - 8, anchor: 'center', text, bg: labelBg, fg: muted, font: smallFont, pad: 3 });
  };

  // Still being placed: a polyline through the points so far
  const need = def?.create === 'n' ? def.count ?? 0 : 0;
  if (need && pts.length < need && d.type !== 'fibext') {
    if (all && xy.length > 1) prims.push({ k: 'poly', pts: xy });
    if (d.type === 'xabcd' || d.type === 'abcd' || d.type === 'trianglepattern') def.pointNames?.forEach((n, i) => i < xy.length && pointTag(i, n));
    pointHandles();
    return { prims, handles };
  }

  switch (d.type) {
    case 'hline': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: 0, y1: a.y, x2: p.w, y2: a.y });
      prims.push({ k: 'label', x: p.w - 4, y: a.y - 10, text: p.formatPrice(a.price), anchor: 'right', bg: color, fg: '#fff' });
      handles.push({ x: Math.min(Math.max(a.x, 12), p.w - 12), y: a.y, role: 0, cursor: 'ns-resize' });
      break;
    }
    case 'hray': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: p.w + 50, y2: a.y });
      prims.push({ k: 'label', x: p.w - 4, y: a.y - 10, text: p.formatPrice(a.price), anchor: 'right', bg: color, fg: '#fff' });
      pointHandles(1);
      break;
    }
    case 'vline': {
      if (a?.x == null) break;
      prims.push({ k: 'seg', x1: a.x, y1: -50, x2: a.x, y2: p.h + 50 });
      handles.push({ x: a.x, y: p.h / 2, role: 0, cursor: 'ew-resize' });
      break;
    }
    case 'crossline': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: 0, y1: a.y, x2: p.w, y2: a.y });
      prims.push({ k: 'seg', x1: a.x, y1: -50, x2: a.x, y2: p.h + 50 });
      pointHandles(1);
      break;
    }
    case 'trend':
    case 'arrowMarker':
    case 'infoline':
    case 'trendangle': {
      if (!ok(a) || !ok(b)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      const deg = (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
      if (d.type === 'arrowMarker') prims.push({ k: 'arrow', x: b.x, y: b.y, fromX: a.x, fromY: a.y });
      if (d.type === 'infoline') {
        const delta = b.price - a.price;
        const pct = a.price ? (delta / a.price) * 100 : 0;
        const la = p.logical(a.time);
        const lb = p.logical(b.time);
        const bars = la != null && lb != null ? Math.round(Math.abs(lb - la)) : 0;
        prims.push({
          k: 'label',
          x: (a.x + b.x) / 2,
          y: Math.min(a.y, b.y) - 44,
          anchor: 'center',
          text: `${signed(p.formatPrice(delta), delta)} (${signed(pct.toFixed(2), pct)}%)\n${bars} bars, ${fmtDuration(b.time - a.time)}\n${deg.toFixed(1)}°`,
          bg: labelBg,
          fg: muted,
          border: color,
        });
      }
      if (d.type === 'trendangle') {
        const len = Math.max(40, Math.min(90, Math.abs(b.x - a.x)));
        const dir = b.x >= a.x ? 1 : -1;
        prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: a.x + len * dir, y2: a.y, dash: [4, 4], width: 1 });
        const r = len * 0.6;
        const end = Math.atan2(b.y - a.y, b.x - a.x);
        const start = dir > 0 ? 0 : Math.PI;
        const arc: XY[] = [];
        let span = end - start;
        while (span > Math.PI) span -= Math.PI * 2;
        while (span < -Math.PI) span += Math.PI * 2;
        for (let i = 0; i <= 16; i++) {
          const t = start + (span * i) / 16;
          arc.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t) });
        }
        prims.push({ k: 'poly', pts: arc, width: 1 });
        prims.push({ k: 'label', x: a.x + (len + 6) * dir, y: a.y - 8, anchor: dir > 0 ? 'left' : 'right', text: `${(dir > 0 ? deg : 180 - deg).toFixed(2)}°`, fg: color, font: `600 12px ${DRAWING_FONT}` });
      }
      pointHandles(2);
      break;
    }
    case 'ray': {
      if (!ok(a) || !ok(b)) break;
      const e = rayEnd(a, b, p.w, p.h);
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: e.x, y2: e.y });
      pointHandles(2);
      break;
    }
    case 'extline': {
      if (!ok(a) || !ok(b)) break;
      const e1 = rayEnd(a, b, p.w, p.h);
      const e2 = rayEnd(b, a, p.w, p.h);
      prims.push({ k: 'seg', x1: e2.x, y1: e2.y, x2: e1.x, y2: e1.y });
      pointHandles(2);
      break;
    }
    case 'channel': {
      if (!ok(a) || !ok(b)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      // Parallel line: the base line shifted by (point 3 price − point 1 price)
      if (d.points[2]) {
        const off = d.points[2].price - d.points[0].price;
        const ya2 = p.y(d.points[0].price + off);
        const yb2 = p.y(d.points[1].price + off);
        if (ya2 != null && yb2 != null) {
          prims.push({ k: 'seg', x1: a.x, y1: ya2, x2: b.x, y2: yb2 });
          prims.push({ k: 'seg', x1: a.x, y1: (a.y + ya2) / 2, x2: b.x, y2: (b.y + yb2) / 2, dash: [4, 4], width: 1 });
          prims.push({ k: 'poly', pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }, { x: b.x, y: yb2 }, { x: a.x, y: ya2 }], closed: true, fill, width: 0 });
          handles.push({ x: (a.x + b.x) / 2, y: (ya2 + yb2) / 2, role: 'offset', cursor: 'ns-resize' });
        }
      }
      pointHandles(2);
      break;
    }
    case 'flatchannel': {
      if (!all || xy.length < 3) break;
      const [A, B] = xy;
      const yf = xy[2].y;
      prims.push({ k: 'seg', x1: A.x, y1: A.y, x2: B.x, y2: B.y });
      prims.push({ k: 'seg', x1: A.x, y1: yf, x2: B.x, y2: yf });
      prims.push({ k: 'poly', pts: [A, B, { x: B.x, y: yf }, { x: A.x, y: yf }], closed: true, fill, width: 0 });
      pointHandles(2);
      handles.push({ x: (A.x + B.x) / 2, y: yf, role: 2, cursor: 'ns-resize' });
      break;
    }
    case 'disjoint': {
      if (!all || xy.length < 3) break;
      const [A, B, C] = xy;
      // Second line starts at C and mirrors the first line's slope
      const D = { x: B.x, y: C.y - (B.y - A.y) };
      prims.push({ k: 'seg', x1: A.x, y1: A.y, x2: B.x, y2: B.y });
      prims.push({ k: 'seg', x1: A.x, y1: C.y, x2: D.x, y2: D.y });
      prims.push({ k: 'poly', pts: [A, B, D, { x: A.x, y: C.y }], closed: true, fill, width: 0 });
      pointHandles(2);
      handles.push({ x: A.x, y: C.y, role: 2, cursor: 'ns-resize' });
      break;
    }
    case 'pitchfork':
    case 'schiff':
    case 'modschiff': {
      if (!all || xy.length < 3) break;
      const [A, B, C] = xy;
      const O =
        d.type === 'pitchfork'
          ? A
          : d.type === 'schiff'
            ? { x: A.x, y: (A.y + B.y) / 2 }
            : { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      const M = { x: (B.x + C.x) / 2, y: (B.y + C.y) / 2 };
      const v = { x: M.x - O.x, y: M.y - O.y };
      if (!v.x && !v.y) break;
      const med = rayEnd(O, M, p.w, p.h);
      const up = rayEnd(B, { x: B.x + v.x, y: B.y + v.y }, p.w, p.h);
      const dn = rayEnd(C, { x: C.x + v.x, y: C.y + v.y }, p.w, p.h);
      prims.push({ k: 'poly', pts: [B, up, dn, C], closed: true, fill, width: 0 });
      prims.push({ k: 'seg', x1: O.x, y1: O.y, x2: med.x, y2: med.y });
      prims.push({ k: 'seg', x1: B.x, y1: B.y, x2: up.x, y2: up.y });
      prims.push({ k: 'seg', x1: C.x, y1: C.y, x2: dn.x, y2: dn.y });
      prims.push({ k: 'seg', x1: B.x, y1: B.y, x2: C.x, y2: C.y, width: 1 });
      if (O !== A) prims.push({ k: 'seg', x1: A.x, y1: A.y, x2: O.x, y2: O.y, dash: [4, 4], width: 1 });
      pointHandles(3);
      break;
    }
    case 'fib': {
      if (!ok(a) || !ok(b)) break;
      const x1 = Math.min(a.x, b.x);
      const x2 = Math.max(a.x, b.x);
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, dash: [3, 4], width: 1 });
      let prevY: number | null = null;
      FIB_LEVELS.forEach((lvl, i) => {
        const price = b.price + (a.price - b.price) * lvl;
        const y = p.y(price);
        if (y == null) return;
        if (prevY != null) prims.push({ k: 'rect', x: x1, y: Math.min(prevY, y), w: x2 - x1, h: Math.abs(y - prevY), fill: fill * 0.6, fillColor: FIB_COLORS[i], stroke: false });
        prims.push({ k: 'seg', x1, y1: y, x2, y2: y, color: FIB_COLORS[i], width: 1 });
        prims.push({ k: 'label', x: x1 - 4, y: y - 7, anchor: 'right', text: `${lvl} (${p.formatPrice(price)})`, fg: FIB_COLORS[i], font: smallFont });
        prevY = y;
      });
      pointHandles(2);
      break;
    }
    case 'fibext': {
      if (!ok(a) || !ok(b)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, dash: [3, 4], width: 1 });
      if (ok(c)) {
        prims.push({ k: 'seg', x1: b.x, y1: b.y, x2: c.x, y2: c.y, dash: [3, 4], width: 1 });
        const span = Math.max(Math.abs(b.x - a.x), 40);
        const x1 = c.x;
        const x2 = c.x + span;
        const move = b.price - a.price;
        let prevY: number | null = null;
        FIB_EXT_LEVELS.forEach((lvl, i) => {
          const price = c.price + move * lvl;
          const y = p.y(price);
          if (y == null) return;
          if (prevY != null) prims.push({ k: 'rect', x: x1, y: Math.min(prevY, y), w: x2 - x1, h: Math.abs(y - prevY), fill: fill * 0.5, fillColor: FIB_EXT_COLORS[i], stroke: false });
          prims.push({ k: 'seg', x1, y1: y, x2, y2: y, color: FIB_EXT_COLORS[i], width: 1 });
          prims.push({ k: 'label', x: x1 - 4, y: y - 7, anchor: 'right', text: `${lvl} (${p.formatPrice(price)})`, fg: FIB_EXT_COLORS[i], font: smallFont });
          prevY = y;
        });
      }
      pointHandles(3);
      break;
    }
    case 'fibchannel': {
      if (!ok(a) || !ok(b) || !d.points[2]) break;
      const off = d.points[2].price - d.points[0].price;
      let prev: [number, number] | null = null;
      FIB_CHANNEL_LEVELS.forEach((lvl, i) => {
        const ya = p.y(d.points[0].price + off * lvl);
        const yb = p.y(d.points[1].price + off * lvl);
        if (ya == null || yb == null) return;
        if (prev) prims.push({ k: 'poly', pts: [{ x: a.x, y: prev[0] }, { x: b.x, y: prev[1] }, { x: b.x, y: yb }, { x: a.x, y: ya }], closed: true, fill: fill * 0.5, width: 0, color: FIB_CHANNEL_COLORS[i] });
        prims.push({ k: 'seg', x1: a.x, y1: ya, x2: b.x, y2: yb, color: FIB_CHANNEL_COLORS[i], width: lvl === 0 ? undefined : 1 });
        prims.push({ k: 'label', x: Math.min(a.x, b.x) - 4, y: (a.x < b.x ? ya : yb) - 7, anchor: 'right', text: String(lvl), fg: FIB_CHANNEL_COLORS[i], font: smallFont });
        prev = [ya, yb];
      });
      const ya1 = p.y(d.points[0].price + off);
      const yb1 = p.y(d.points[1].price + off);
      if (ya1 != null && yb1 != null) handles.push({ x: (a.x + b.x) / 2, y: (ya1 + yb1) / 2, role: 'offset', cursor: 'ns-resize' });
      pointHandles(2);
      break;
    }
    case 'fibtimezone': {
      if (!ok(a) || !ok(b)) break;
      const la = p.logical(a.time);
      const lb = p.logical(b.time);
      if (la == null || lb == null) break;
      const unit = Math.round(lb - la) || 1;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, dash: [4, 4], width: 1 });
      FIB_TIME_SEQ.forEach((n, i) => {
        const t = p.timeAt(Math.round(la) + unit * n);
        const x = t != null ? p.x(t) : null;
        if (x == null || x < -50 || x > p.w + 50) return;
        prims.push({ k: 'seg', x1: x, y1: -50, x2: x, y2: p.h + 50, color: FIB_EXT_COLORS[i % FIB_EXT_COLORS.length], width: 1 });
        prims.push({ k: 'label', x: x + 3, y: 6, anchor: 'left', text: String(n), fg: FIB_EXT_COLORS[i % FIB_EXT_COLORS.length], font: smallFont });
      });
      pointHandles(2);
      break;
    }
    case 'fibfan': {
      if (!ok(a) || !ok(b)) break;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      prims.push({ k: 'rect', x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(dx), h: Math.abs(dy), stroke: true, color: p.isDark ? '#434651' : '#d1d4dc' });
      const ends: XY[] = [];
      FAN_LEVELS.forEach((lvl, i) => {
        // Price fan: from a through the level on b's vertical; time fan: through the level on b's horizontal
        const ep = rayEnd(a, { x: b.x, y: a.y + dy * lvl }, p.w, p.h);
        ends.push(ep);
        prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: ep.x, y2: ep.y, color: FAN_COLORS[i], width: 1 });
        prims.push({ k: 'label', x: b.x + (dx >= 0 ? 4 : -4), y: a.y + dy * lvl - 7, anchor: dx >= 0 ? 'left' : 'right', text: String(lvl), fg: FAN_COLORS[i], font: smallFont });
        if (lvl < 1) {
          const et = rayEnd(a, { x: a.x + dx * lvl, y: b.y }, p.w, p.h);
          prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: et.x, y2: et.y, color: FAN_COLORS[i], width: 1, dash: [3, 3] });
        }
      });
      for (let i = 1; i < ends.length; i++) prims.push({ k: 'poly', pts: [{ x: a.x, y: a.y }, ends[i - 1], ends[i]], closed: true, fill: fill * 0.4, width: 0, color: FAN_COLORS[i] });
      pointHandles(2);
      break;
    }
    case 'gannbox': {
      if (!ok(a) || !ok(b)) break;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      // Level labels only where they fit (the 0.382 / 0.5 / 0.618 levels sit close together)
      let lastTop = -Infinity;
      let lastSide = -Infinity;
      GANN_LEVELS.forEach((lvl, i) => {
        const gy = a.y + (b.y - a.y) * lvl;
        const gx = a.x + (b.x - a.x) * lvl;
        if (i > 0) {
          const py = a.y + (b.y - a.y) * GANN_LEVELS[i - 1];
          prims.push({ k: 'rect', x, y: Math.min(py, gy), w, h: Math.abs(gy - py), fill: fill * 0.45, fillColor: GANN_COLORS[i], stroke: false });
        }
        prims.push({ k: 'seg', x1: x, y1: gy, x2: x + w, y2: gy, color: GANN_COLORS[i], width: 1 });
        prims.push({ k: 'seg', x1: gx, y1: y, x2: gx, y2: y + h, color: GANN_COLORS[i], width: 1 });
        if (Math.abs(gy - lastSide) >= 13) {
          prims.push({ k: 'label', x: x - 4, y: gy - 7, anchor: 'right', text: String(lvl), fg: GANN_COLORS[i], font: smallFont });
          lastSide = gy;
        }
        if (Math.abs(gx - lastTop) >= 34) {
          prims.push({ k: 'label', x: gx, y: y - 16, anchor: 'center', text: String(lvl), fg: GANN_COLORS[i], font: smallFont });
          lastTop = gx;
        }
      });
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, dash: [4, 4], width: 1 });
      pointHandles(2);
      break;
    }
    case 'gannfan': {
      if (!ok(a) || !ok(b)) break;
      const dx = b.x - a.x || 1;
      const dy = b.y - a.y;
      const ends: XY[] = [];
      GANN_FAN.forEach(([pr, tm], i) => {
        const tgt = { x: a.x + dx, y: a.y + (dy * pr) / tm };
        const e = rayEnd(a, tgt, p.w, p.h);
        ends.push(e);
        prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: e.x, y2: e.y, color: GANN_FAN_COLORS[i], width: pr === tm ? undefined : 1 });
        prims.push({ k: 'label', x: tgt.x + (dx > 0 ? 4 : -4), y: tgt.y - 7, anchor: dx > 0 ? 'left' : 'right', text: `${pr}/${tm}`, fg: GANN_FAN_COLORS[i], font: smallFont });
      });
      for (let i = 1; i < ends.length; i++) prims.push({ k: 'poly', pts: [{ x: a.x, y: a.y }, ends[i - 1], ends[i]], closed: true, fill: fill * 0.35, width: 0, color: GANN_FAN_COLORS[i] });
      pointHandles(2);
      break;
    }
    case 'xabcd': {
      if (!all || xy.length < 5) break;
      const [X, A, B, C, D] = xy;
      const [pX, pA, pB, pC, pD] = d.points.map(q => q.price);
      prims.push({ k: 'poly', pts: [X, A, B], closed: true, fill, width: 0 });
      prims.push({ k: 'poly', pts: [B, C, D], closed: true, fill, width: 0 });
      prims.push({ k: 'poly', pts: xy });
      dashed(X, B, ratio(pB - pA, pA - pX));
      dashed(A, C, ratio(pC - pB, pB - pA));
      dashed(B, D, ratio(pD - pC, pC - pB));
      dashed(X, D, ratio(pD - pA, pA - pX));
      def.pointNames!.forEach((n, i) => pointTag(i, n));
      pointHandles();
      break;
    }
    case 'abcd': {
      if (!all || xy.length < 4) break;
      const [A, B, C, D] = xy;
      const [pA, pB, pC, pD] = d.points.map(q => q.price);
      prims.push({ k: 'poly', pts: xy });
      dashed(A, C, ratio(pC - pB, pB - pA));
      dashed(B, D, ratio(pD - pC, pC - pB));
      def.pointNames!.forEach((n, i) => pointTag(i, n));
      pointHandles();
      break;
    }
    case 'trianglepattern': {
      if (!all || xy.length < 4) break;
      const [A, B, C, D] = xy;
      const ac = rayEnd(A, C, p.w, p.h);
      const bd = rayEnd(B, D, p.w, p.h);
      prims.push({ k: 'poly', pts: [A, C, D, B], closed: true, fill, width: 0 });
      prims.push({ k: 'poly', pts: xy });
      prims.push({ k: 'seg', x1: A.x, y1: A.y, x2: ac.x, y2: ac.y, dash: [4, 4], width: 1 });
      prims.push({ k: 'seg', x1: B.x, y1: B.y, x2: bd.x, y2: bd.y, dash: [4, 4], width: 1 });
      def.pointNames!.forEach((n, i) => pointTag(i, n));
      pointHandles();
      break;
    }
    case 'hs': {
      if (!all || xy.length < 7) break;
      const n1 = xy[2];
      const n2 = xy[4];
      const k = n2.x !== n1.x ? (n2.y - n1.y) / (n2.x - n1.x) : 0;
      const at = (x: number) => ({ x, y: n1.y + (x - n1.x) * k });
      prims.push({ k: 'poly', pts: [at(xy[0].x), ...xy.slice(1, 6), at(xy[6].x)], closed: true, fill, width: 0 });
      prims.push({ k: 'poly', pts: xy });
      const l0 = at(xy[0].x);
      const l1 = at(xy[6].x);
      prims.push({ k: 'seg', x1: l0.x, y1: l0.y, x2: l1.x, y2: l1.y, dash: [5, 4] });
      pointTag(1, 'Left Shoulder');
      pointTag(3, 'Head');
      pointTag(5, 'Right Shoulder');
      pointHandles();
      break;
    }
    case 'elliott5':
    case 'elliott3': {
      if (!all || xy.length < 2) break;
      prims.push({ k: 'poly', pts: xy });
      const names = d.type === 'elliott5' ? ['', '(1)', '(2)', '(3)', '(4)', '(5)'] : ['', '(A)', '(B)', '(C)'];
      names.forEach((n, i) => n && pointTag(i, n));
      pointHandles();
      break;
    }
    case 'rect':
    case 'ellipse': {
      if (!ok(a) || !ok(b)) break;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      if (d.type === 'rect') prims.push({ k: 'rect', x, y, w, h, fill, stroke: true });
      else prims.push({ k: 'ellipse', cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, fill });
      if (preview) break;
      for (const bh of BOX_HANDLES) handles.push({ x: x + w * bh.fx, y: y + h * bh.fy, role: bh.code, cursor: bh.cursor });
      break;
    }
    case 'circle': {
      if (!ok(a) || !ok(b)) break;
      const r = Math.hypot(b.x - a.x, b.y - a.y);
      prims.push({ k: 'ellipse', cx: a.x, cy: a.y, rx: r, ry: r, fill });
      handles.push({ x: a.x, y: a.y, role: 0, cursor: 'move' });
      handles.push({ x: b.x, y: b.y, role: 1, cursor: 'nwse-resize' });
      break;
    }
    case 'triangle': {
      if (!all || xy.length < 3) break;
      prims.push({ k: 'poly', pts: xy, closed: true, fill });
      pointHandles();
      break;
    }
    case 'arc':
    case 'curve': {
      if (!all || xy.length < 3) break;
      const line = curveThrough(xy[0], xy[1], xy[2]);
      prims.push({ k: 'poly', pts: line, closed: d.type === 'arc', fill: d.type === 'arc' ? fill : 0 });
      pointHandles();
      break;
    }
    case 'measure':
    case 'datepricerange':
    case 'daterange':
    case 'pricerange': {
      if (!ok(a) || !ok(b)) break;
      // TradingView's measurers: blue when price rose, red when it fell
      const up = b.price >= a.price;
      const col = d.type === 'daterange' ? color : up ? (d.type === 'measure' ? '#2962ff' : color) : '#f23645';
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      const midX = x + w / 2;
      const midY = y + h / 2;
      const showPrice = d.type !== 'daterange';
      const showTime = d.type !== 'pricerange';
      prims.push({ k: 'rect', x, y, w, h, fill: d.type === 'measure' ? 0.2 : fill, fillColor: col, stroke: false });
      if (showPrice) {
        prims.push({ k: 'seg', x1: midX, y1: a.y, x2: midX, y2: b.y, color: col, width: 1 });
        prims.push({ k: 'arrow', x: midX, y: b.y, fromX: midX, fromY: a.y, size: 7 });
      }
      if (showTime) {
        prims.push({ k: 'seg', x1: a.x, y1: midY, x2: b.x, y2: midY, color: col, width: 1 });
        prims.push({ k: 'arrow', x: b.x, y: midY, fromX: a.x, fromY: midY, size: 7 });
      }
      if (d.type === 'daterange') {
        prims.push({ k: 'seg', x1: a.x, y1: y, x2: a.x, y2: y + h, color: col, width: 1 });
        prims.push({ k: 'seg', x1: b.x, y1: y, x2: b.x, y2: y + h, color: col, width: 1 });
      }
      if (d.type === 'pricerange') {
        prims.push({ k: 'seg', x1: x, y1: a.y, x2: x + w, y2: a.y, color: col, width: 1 });
        prims.push({ k: 'seg', x1: x, y1: b.y, x2: x + w, y2: b.y, color: col, width: 1 });
      }

      // Label lines exactly as TradingView: "−3.290 (−0.08%) −3,290" / "45 bars, 45m" / "Vol 1.23K"
      const delta = b.price - a.price;
      const pct = a.price ? (delta / a.price) * 100 : 0;
      const ticks = p.minMove ? Math.round(delta / p.minMove) : null;
      const la = p.logical(a.time);
      const lb = p.logical(b.time);
      const bars = la != null && lb != null ? Math.round(lb - la) : 0;
      const lines: string[] = [];
      if (showPrice) {
        lines.push(
          `${signed(p.formatPrice(Math.abs(delta)), delta).replace(/^\+?/, delta < 0 ? '−' : '')} (${signed(Math.abs(pct).toFixed(2), pct).replace(/^\+?/, pct < 0 ? '−' : '')}%)` +
            (ticks != null ? ` ${ticks < 0 ? '−' : ''}${Math.abs(ticks).toLocaleString('en-US')}` : '')
        );
      }
      if (showTime) {
        lines.push(`${bars < 0 ? '−' : ''}${Math.abs(bars)} bars, ${b.time < a.time ? '−' : ''}${fmtDuration(b.time - a.time)}`);
        const vol = p.volumeBetween?.(a.time, b.time);
        if (vol != null && vol > 0) lines.push(`Vol ${fmtVolume(vol)}`);
      }
      const text = lines.join('\n');
      const lineCount = lines.length;
      // Under the box when the move went down (or for a date range), above it otherwise
      const below = d.type === 'daterange' ? true : !up;
      const labelH = lineCount * 16 + 4;
      prims.push({
        k: 'label',
        x: midX,
        y: below ? y + h + 6 : y - labelH - 6,
        anchor: 'center',
        text,
        bg: col,
        fg: '#fff',
        pad: 8,
      });
      pointHandles(2);
      break;
    }
    case 'arrowup':
    case 'arrowdown': {
      if (!ok(a)) break;
      const s = d.type === 'arrowup' ? 1 : -1;
      const shape = [
        [0, 0], [10, 11], [4, 11], [4, 26], [-4, 26], [-4, 11], [-10, 11],
      ].map(([dx, dy]) => ({ x: a.x + dx, y: a.y + dy * s }));
      prims.push({ k: 'poly', pts: shape, closed: true, fill: 1, width: 1 });
      if (d.text) prims.push({ k: 'label', x: a.x, y: s > 0 ? a.y + 30 : a.y - 46, anchor: 'center', text: d.text, fg: color, font: `600 12px ${DRAWING_FONT}` });
      pointHandles(1);
      break;
    }
    case 'flag': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: a.x, y2: a.y - 28, width: 1.6 });
      prims.push({ k: 'poly', pts: [{ x: a.x, y: a.y - 28 }, { x: a.x + 16, y: a.y - 28 }, { x: a.x + 12, y: a.y - 22.5 }, { x: a.x + 16, y: a.y - 17 }, { x: a.x, y: a.y - 17 }], closed: true, fill: 1, width: 1 });
      pointHandles(1);
      break;
    }
    case 'text': {
      if (!ok(a)) break;
      const fs = d.fontSize || 14;
      // No anchor dot: a selected note shows only its frame and moves by dragging the text
      prims.push({ k: 'label', x: a.x, y: a.y, text: d.text || 'Text', anchor: 'left', fg: color, font: `600 ${fs}px ${DRAWING_FONT}`, pad: 2 });
      break;
    }
    case 'callout': {
      if (!ok(a)) break;
      // Two points: a = what it points at, b = where the note sits (old one-point callouts sit at a)
      const box = ok(b) ? b : { x: a.x, y: a.y };
      const fs = d.fontSize || 13;
      if (ok(b)) prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: box.x, y2: box.y });
      prims.push({ k: 'label', x: box.x, y: box.y - 12, text: d.text || 'Note', anchor: 'left', bg: color, fg: '#fff', font: `600 ${fs}px ${DRAWING_FONT}`, pad: 6 });
      if (ok(b)) pointHandles(2);
      break;
    }
    case 'pricelabel': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: a.x + 10, y2: a.y - 12, width: 1 });
      prims.push({ k: 'label', x: a.x + 10, y: a.y - 24, text: p.formatPrice(a.price), anchor: 'left', bg: color, fg: '#fff' });
      pointHandles(1);
      break;
    }
    case 'pricenote': {
      if (!ok(a) || !ok(b)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, width: 1 });
      prims.push({ k: 'ellipse', cx: a.x, cy: a.y, rx: 3, ry: 3, fill: 1 });
      prims.push({ k: 'label', x: b.x, y: b.y - 10, text: `${d.text ? d.text + '  ' : ''}${p.formatPrice(a.price)}`, anchor: b.x >= a.x ? 'left' : 'right', bg: labelBg, fg: muted, border: color, pad: 6 });
      pointHandles(2);
      break;
    }
    case 'brush':
    case 'highlighter': {
      if (xy.length > 1 && all) {
        prims.push({
          k: 'poly',
          pts: xy,
          width: d.type === 'highlighter' ? 14 : undefined,
          alpha: d.type === 'highlighter' ? 0.35 : undefined,
        });
      }
      break;
    }
    case 'path':
    case 'polyline': {
      const line = xy.filter((_, i) => ok(pts[i]));
      if (line.length > 1) {
        const closed = d.type === 'polyline' && !preview && line.length > 2;
        prims.push({ k: 'poly', pts: line, closed, fill: closed ? fill : 0 });
        if (d.type === 'path') {
          const end = line[line.length - 1];
          const prev = line[line.length - 2];
          prims.push({ k: 'arrow', x: end.x, y: end.y, fromX: prev.x, fromY: prev.y });
        }
      }
      pointHandles();
      break;
    }
  }

  const written = preview ? null : shapeTextPrim(d, p);
  if (written && d.text?.trim()) {
    prims.push(text === 'editing' ? { ...written, fg: 'transparent' } : written);
  } else if (written && text === 'add') {
    // Keep a small box free to grab: the prompt goes above it
    const box = SHAPE_TEXT[d.type] === 'box' ? handles : [];
    const span = (of: 'x' | 'y') => Math.max(...box.map(q => q[of])) - Math.min(...box.map(q => q[of]));
    const small = box.length > 2 && (span('x') < 110 || span('y') < 40);
    prims.push({
      ...((small && shapeTextPrim({ ...d, hAlign: 'center', vAlign: 'above' }, p)) || written),
      text: '+ Add text',
      font: `400 ${Math.min(d.fontSize || 14, 14)}px ${DRAWING_FONT}`,
      prompt: true,
    });
  }
  return { prims, handles };
}
