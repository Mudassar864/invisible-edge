/**
 * Drawing-tools engine (TradingView-style).
 *
 * Every tool is laid out as a list of primitives (segments, polygons, boxes, labels…)
 * plus its edit handles. The same layout is used to paint the drawing AND to hit-test it,
 * so what you click is exactly what you see. Points are stored as (time, price), and all
 * pixel positions come from the chart through the Projector, so drawings stay anchored to
 * the market when the chart is panned, zoomed or switched to another timeframe.
 */
import type { DrawingItem, DrawingPoint } from '@/types/trading';

export interface Projector {
  /** pixel x of a unix time (works between bars and in the future area) */
  x: (time: number) => number | null;
  /** pixel y of a price */
  y: (price: number) => number | null;
  /** inverse: chart point at a pixel */
  toPoint: (x: number, y: number) => DrawingPoint | null;
  /** fractional bar index of a time, and back (for moving drawings bar-by-bar) */
  logical: (time: number) => number | null;
  timeAt: (logical: number) => number | null;
  w: number;
  h: number;
  formatPrice: (p: number) => string;
  barSeconds: number;
  isDark: boolean;
}

export type BoxCode = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
/** point index, a box resize handle, or a channel's width handle */
export type HandleRole = number | BoxCode | 'offset';

export interface Handle {
  x: number;
  y: number;
  role: HandleRole;
  cursor: string;
}

export type Prim =
  | { k: 'seg'; x1: number; y1: number; x2: number; y2: number; width?: number; color?: string; dash?: number[] }
  | { k: 'poly'; pts: { x: number; y: number }[]; closed?: boolean; fill?: number; color?: string; width?: number; alpha?: number }
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill?: number; fillColor?: string; stroke?: boolean; color?: string }
  | { k: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill?: number }
  | { k: 'arrow'; x: number; y: number; fromX: number; fromY: number; size?: number }
  | {
      k: 'label';
      x: number;
      y: number;
      text: string;
      /** where (x, y) sits on the label box */
      anchor?: 'left' | 'center' | 'right';
      bg?: string;
      fg?: string;
      border?: string;
      font?: string;
      /** extra px padding */
      pad?: number;
    };

export interface Layout {
  prims: Prim[];
  handles: Handle[];
}

export type CreateMode = 'one' | 'text' | 'two' | 'three' | 'multi' | 'free' | 'rr';

export interface ToolSpec {
  create: CreateMode;
  /** keyboard shortcut, matched on KeyboardEvent.code */
  key?: { code: string; alt?: boolean; shift?: boolean };
}

export const TOOL_SPECS: Record<string, ToolSpec> = {
  trend: { create: 'two', key: { code: 'KeyT', alt: true } },
  ray: { create: 'two' },
  infoline: { create: 'two' },
  extline: { create: 'two' },
  hline: { create: 'one', key: { code: 'KeyH', alt: true } },
  hray: { create: 'one', key: { code: 'KeyJ', alt: true } },
  vline: { create: 'one', key: { code: 'KeyV', alt: true } },
  crossline: { create: 'one', key: { code: 'KeyC', alt: true } },
  channel: { create: 'three' },
  fib: { create: 'two', key: { code: 'KeyF', alt: true } },
  fibext: { create: 'three', key: { code: 'KeyE', alt: true, shift: true } },
  brush: { create: 'free', key: { code: 'KeyB', alt: true, shift: true } },
  highlighter: { create: 'free' },
  rect: { create: 'two', key: { code: 'KeyR', alt: true, shift: true } },
  ellipse: { create: 'two', key: { code: 'KeyO', alt: true, shift: true } },
  path: { create: 'multi', key: { code: 'KeyP', alt: true, shift: true } },
  polyline: { create: 'multi' },
  arrowMarker: { create: 'two' },
  text: { create: 'text', key: { code: 'KeyT', alt: true, shift: true } },
  callout: { create: 'text' },
  pricelabel: { create: 'one' },
  measure: { create: 'two' },
  longpos: { create: 'rr', key: { code: 'KeyL', alt: true, shift: true } },
  shortpos: { create: 'rr', key: { code: 'KeyS', alt: true, shift: true } },
};

/** Human-readable shortcut, e.g. "Alt+Shift+R" */
export function shortcutLabel(tool: string): string {
  const k = TOOL_SPECS[tool]?.key;
  if (!k) return '';
  return `${k.alt ? 'Alt+' : ''}${k.shift ? 'Shift+' : ''}${k.code.replace(/^Key|^Digit/, '')}`;
}

/** Tool matching a keydown, if any */
export function toolForShortcut(e: { code: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): string | null {
  if (e.ctrlKey || e.metaKey) return null;
  for (const [tool, spec] of Object.entries(TOOL_SPECS)) {
    const k = spec.key;
    if (k && k.code === e.code && !!k.alt === e.altKey && !!k.shift === e.shiftKey) return tool;
  }
  return null;
}

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];
export const FIB_EXT_LEVELS = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618, 2, 2.618];
const FIB_EXT_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#9c27b0', '#e91e63'];

const BOX_HANDLES: { code: BoxCode; fx: number; fy: number; cursor: string }[] = [
  { code: 'nw', fx: 0, fy: 0, cursor: 'nwse-resize' },
  { code: 'n', fx: 0.5, fy: 0, cursor: 'ns-resize' },
  { code: 'ne', fx: 1, fy: 0, cursor: 'nesw-resize' },
  { code: 'e', fx: 1, fy: 0.5, cursor: 'ew-resize' },
  { code: 'se', fx: 1, fy: 1, cursor: 'nwse-resize' },
  { code: 's', fx: 0.5, fy: 1, cursor: 'ns-resize' },
  { code: 'sw', fx: 0, fy: 1, cursor: 'nesw-resize' },
  { code: 'w', fx: 0, fy: 0.5, cursor: 'ew-resize' },
];

/** End of the ray from a through b, clipped to the pane */
function rayEnd(a: { x: number; y: number }, b: { x: number; y: number }, w: number, h: number) {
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

const fmtDuration = (sec: number) => {
  const s = Math.abs(sec);
  if (s >= 86400) return `${(s / 86400).toFixed(s % 86400 ? 1 : 0)}d`;
  if (s >= 3600) return `${(s / 3600).toFixed(s % 3600 ? 1 : 0)}h`;
  return `${Math.round(s / 60)}m`;
};

/**
 * Layout of one drawing in screen space. `preview` is true while it is being drawn.
 */
export function layoutDrawing(d: DrawingItem, p: Projector, preview = false): Layout {
  const prims: Prim[] = [];
  const handles: Handle[] = [];
  const pts = d.points.map(q => ({ ...q, x: p.x(q.time), y: p.y(q.price) }));
  const ok = (q?: { x: number | null | undefined; y: number | null | undefined }): q is { x: number; y: number } =>
    !!q && q.x != null && q.y != null && Number.isFinite(q.x) && Number.isFinite(q.y);
  const a = pts[0];
  const b = pts[1];
  const c = pts[2];
  const pointHandles = (count = pts.length) => {
    for (let i = 0; i < count; i++) if (ok(pts[i])) handles.push({ x: pts[i].x!, y: pts[i].y!, role: i, cursor: 'move' });
  };
  const fill = d.fillOpacity ?? 0.18;
  const muted = p.isDark ? '#d1d4dc' : '#131722';
  const labelBg = p.isDark ? 'rgba(19,23,34,0.92)' : 'rgba(255,255,255,0.95)';

  switch (d.type) {
    case 'hline': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: 0, y1: a.y, x2: p.w, y2: a.y });
      prims.push({ k: 'label', x: p.w - 4, y: a.y - 10, text: p.formatPrice(a.price), anchor: 'right', bg: d.color || '#2962ff', fg: '#fff' });
      handles.push({ x: Math.min(Math.max(a.x, 12), p.w - 12), y: a.y, role: 0, cursor: 'ns-resize' });
      break;
    }
    case 'hray': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: p.w + 50, y2: a.y });
      prims.push({ k: 'label', x: p.w - 4, y: a.y - 10, text: p.formatPrice(a.price), anchor: 'right', bg: d.color || '#2962ff', fg: '#fff' });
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
    case 'infoline': {
      if (!ok(a) || !ok(b)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      if (d.type === 'arrowMarker') prims.push({ k: 'arrow', x: b.x, y: b.y, fromX: a.x, fromY: a.y });
      if (d.type === 'infoline') {
        const delta = b.price - a.price;
        const pct = a.price ? (delta / a.price) * 100 : 0;
        const la = p.logical(a.time);
        const lb = p.logical(b.time);
        const bars = la != null && lb != null ? Math.round(Math.abs(lb - la)) : 0;
        const deg = (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
        prims.push({
          k: 'label',
          x: (a.x + b.x) / 2,
          y: Math.min(a.y, b.y) - 26,
          anchor: 'center',
          text: `${delta >= 0 ? '+' : ''}${p.formatPrice(delta)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${bars} bars, ${fmtDuration(b.time - a.time)} · ${deg.toFixed(1)}°`,
          bg: labelBg,
          fg: muted,
          border: d.color || '#2962ff',
        });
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
          prims.push({
            k: 'poly',
            pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }, { x: b.x, y: yb2 }, { x: a.x, y: ya2 }],
            closed: true,
            fill,
            width: 0,
          });
          handles.push({ x: (a.x + b.x) / 2, y: (ya2 + yb2) / 2, role: 'offset', cursor: 'ns-resize' });
        }
      }
      pointHandles(2);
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
        prims.push({ k: 'label', x: x1 - 4, y: y - 9, anchor: 'right', text: `${lvl} (${p.formatPrice(price)})`, fg: FIB_COLORS[i], font: '11px sans-serif' });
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
        const span = Math.abs(b.x - a.x) || 1;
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
          prims.push({ k: 'label', x: x1 - 4, y: y - 9, anchor: 'right', text: `${lvl} (${p.formatPrice(price)})`, fg: FIB_EXT_COLORS[i], font: '11px sans-serif' });
          prevY = y;
        });
      }
      pointHandles(3);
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
    case 'measure': {
      if (!ok(a) || !ok(b)) break;
      const up = b.price >= a.price;
      const col = up ? '#2962ff' : '#f23645';
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      prims.push({ k: 'rect', x, y, w, h, fill: 0.16, fillColor: col, stroke: false });
      const midX = x + w / 2;
      const midY = y + h / 2;
      prims.push({ k: 'seg', x1: midX, y1: a.y, x2: midX, y2: b.y, color: col, width: 1 });
      prims.push({ k: 'arrow', x: midX, y: b.y, fromX: midX, fromY: a.y, size: 7 });
      prims.push({ k: 'seg', x1: a.x, y1: midY, x2: b.x, y2: midY, color: col, width: 1 });
      prims.push({ k: 'arrow', x: b.x, y: midY, fromX: a.x, fromY: midY, size: 7 });
      const delta = b.price - a.price;
      const pct = a.price ? (delta / a.price) * 100 : 0;
      const la = p.logical(a.time);
      const lb = p.logical(b.time);
      const bars = la != null && lb != null ? Math.round(lb - la) : 0;
      prims.push({
        k: 'label',
        x: midX,
        y: (up ? y : y + h) + (up ? -26 : 8),
        anchor: 'center',
        text: `${delta >= 0 ? '+' : ''}${p.formatPrice(delta)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)\n${bars} bars, ${fmtDuration(b.time - a.time)}`,
        bg: col,
        fg: '#fff',
      });
      pointHandles(2);
      break;
    }
    case 'text': {
      if (!ok(a)) break;
      prims.push({ k: 'label', x: a.x, y: a.y, text: d.text || 'Text', anchor: 'left', fg: d.color || muted, font: 'bold 14px -apple-system, "Segoe UI", sans-serif', pad: 2 });
      break;
    }
    case 'callout': {
      if (!ok(a)) break;
      // Two points: a = what it points at, b = where the note sits (old one-point callouts sit at a)
      const box = ok(b) ? b : { x: a.x, y: a.y };
      if (ok(b)) prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: box.x, y2: box.y });
      prims.push({ k: 'label', x: box.x, y: box.y - 12, text: d.text || 'Note', anchor: 'left', bg: d.color || '#2962ff', fg: '#fff', font: '600 12.5px -apple-system, "Segoe UI", sans-serif', pad: 4 });
      if (ok(b)) pointHandles(1);
      break;
    }
    case 'pricelabel': {
      if (!ok(a)) break;
      prims.push({ k: 'seg', x1: a.x, y1: a.y, x2: a.x + 10, y2: a.y - 12, width: 1 });
      prims.push({ k: 'label', x: a.x + 10, y: a.y - 24, text: p.formatPrice(a.price), anchor: 'left', bg: d.color || '#2962ff', fg: '#fff' });
      pointHandles(1);
      break;
    }
    case 'brush':
    case 'highlighter': {
      const line = pts.filter(ok).map(q => ({ x: q.x as number, y: q.y as number }));
      if (line.length > 1) {
        prims.push({
          k: 'poly',
          pts: line,
          color: d.type === 'highlighter' ? d.color || '#f2b94b' : undefined,
          width: d.type === 'highlighter' ? 14 : undefined,
          alpha: d.type === 'highlighter' ? 0.35 : undefined,
        });
      }
      break;
    }
    case 'path':
    case 'polyline': {
      const line = pts.filter(ok).map(q => ({ x: q.x as number, y: q.y as number }));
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
  return { prims, handles };
}

/** Distance from (px, py) to segment ab */
function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function insidePolygon(px: number, py: number, poly: { x: number; y: number }[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Screen box of a label (needs the canvas to measure text) */
export function labelBox(ctx: CanvasRenderingContext2D, l: Extract<Prim, { k: 'label' }>) {
  ctx.save();
  ctx.font = l.font || '600 11px -apple-system, "Segoe UI", sans-serif';
  const lines = l.text.split('\n');
  const tw = Math.max(...lines.map(t => ctx.measureText(t).width));
  ctx.restore();
  const pad = l.pad ?? (l.bg ? 6 : 0);
  const w = tw + pad * 2;
  const lineH = l.font?.includes('14px') ? 18 : 15;
  const h = lines.length * lineH + (l.bg ? 4 : 0);
  const x = l.anchor === 'center' ? l.x - w / 2 : l.anchor === 'right' ? l.x - w : l.x;
  return { x, y: l.y, w, h, pad, lineH, lines };
}

/** Whether a layout is under the pointer (tolerance in px) */
export function hitLayout(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  x: number,
  y: number,
  tol: number
): boolean {
  for (const pr of layout.prims) {
    switch (pr.k) {
      case 'seg':
        if (distToSeg(x, y, pr.x1, pr.y1, pr.x2, pr.y2) <= tol) return true;
        break;
      case 'poly': {
        const n = pr.pts.length;
        const tolPx = Math.max(tol, (pr.width || 0) / 2);
        for (let i = 1; i < n; i++) {
          if (distToSeg(x, y, pr.pts[i - 1].x, pr.pts[i - 1].y, pr.pts[i].x, pr.pts[i].y) <= tolPx) return true;
        }
        if (pr.closed && n > 2) {
          if (distToSeg(x, y, pr.pts[n - 1].x, pr.pts[n - 1].y, pr.pts[0].x, pr.pts[0].y) <= tolPx) return true;
          if ((pr.fill ?? 0) > 0 && insidePolygon(x, y, pr.pts)) return true;
        }
        break;
      }
      case 'rect': {
        const inside = x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h;
        if ((pr.fill ?? 0) > 0 && inside) return true;
        if (pr.stroke !== false) {
          const near =
            x >= pr.x - tol && x <= pr.x + pr.w + tol && y >= pr.y - tol && y <= pr.y + pr.h + tol;
          if (near && !(x > pr.x + tol && x < pr.x + pr.w - tol && y > pr.y + tol && y < pr.y + pr.h - tol)) return true;
        }
        break;
      }
      case 'ellipse': {
        if (pr.rx < 1 || pr.ry < 1) {
          if (Math.hypot(x - pr.cx, y - pr.cy) <= tol) return true;
          break;
        }
        const v = ((x - pr.cx) / pr.rx) ** 2 + ((y - pr.cy) / pr.ry) ** 2;
        if ((pr.fill ?? 0) > 0 && v <= 1) return true;
        const edge = Math.abs(Math.sqrt(v) - 1) * Math.min(pr.rx, pr.ry);
        if (edge <= tol) return true;
        break;
      }
      case 'label': {
        const b = labelBox(ctx, pr);
        if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2) return true;
        break;
      }
    }
  }
  return false;
}

export function hitHandle(layout: Layout, x: number, y: number, tol: number): Handle | null {
  for (const h of layout.handles) if (Math.hypot(x - h.x, y - h.y) <= tol) return h;
  return null;
}

const rgba = (hex: string, a: number) => {
  const h = hex.replace('#', '');
  if (h.length !== 6) return `rgba(41,98,255,${a})`;
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
};

/** Paints a layout */
export function paintLayout(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  style: { color: string; width: number; dash?: 'solid' | 'dashed' | 'dotted'; preview?: boolean; selected?: boolean; isDark: boolean }
) {
  const baseDash = style.preview ? [5, 4] : style.dash === 'dashed' ? [7, 5] : style.dash === 'dotted' ? [2, 4] : [];
  for (const pr of layout.prims) {
    ctx.save();
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.setLineDash(baseDash);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    switch (pr.k) {
      case 'seg':
        if (pr.color) ctx.strokeStyle = pr.color;
        if (pr.width != null) ctx.lineWidth = pr.width;
        if (pr.dash) ctx.setLineDash(pr.dash);
        ctx.beginPath();
        ctx.moveTo(pr.x1, pr.y1);
        ctx.lineTo(pr.x2, pr.y2);
        ctx.stroke();
        break;
      case 'poly':
        if (pr.pts.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(pr.pts[0].x, pr.pts[0].y);
        for (let i = 1; i < pr.pts.length; i++) ctx.lineTo(pr.pts[i].x, pr.pts[i].y);
        if (pr.closed) ctx.closePath();
        if ((pr.fill ?? 0) > 0) {
          ctx.fillStyle = rgba(style.color, pr.fill!);
          ctx.fill();
        }
        if (pr.width !== 0) {
          if (pr.color) ctx.strokeStyle = pr.color;
          if (pr.width) ctx.lineWidth = pr.width;
          if (pr.alpha != null) ctx.globalAlpha = pr.alpha;
          ctx.stroke();
        }
        break;
      case 'rect':
        if ((pr.fill ?? 0) > 0) {
          ctx.fillStyle = rgba(pr.fillColor || style.color, pr.fill!);
          ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
        }
        if (pr.stroke !== false) {
          if (pr.color) ctx.strokeStyle = pr.color;
          ctx.strokeRect(pr.x, pr.y, pr.w, pr.h);
        }
        break;
      case 'ellipse':
        ctx.beginPath();
        ctx.ellipse(pr.cx, pr.cy, Math.max(0.5, pr.rx), Math.max(0.5, pr.ry), 0, 0, Math.PI * 2);
        if ((pr.fill ?? 0) > 0) {
          ctx.fillStyle = rgba(style.color, pr.fill!);
          ctx.fill();
        }
        ctx.stroke();
        break;
      case 'arrow': {
        const size = pr.size ?? 11;
        const ang = Math.atan2(pr.y - pr.fromY, pr.x - pr.fromX);
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(pr.x, pr.y);
        ctx.lineTo(pr.x - size * Math.cos(ang - 0.45), pr.y - size * Math.sin(ang - 0.45));
        ctx.moveTo(pr.x, pr.y);
        ctx.lineTo(pr.x - size * Math.cos(ang + 0.45), pr.y - size * Math.sin(ang + 0.45));
        ctx.stroke();
        break;
      }
      case 'label': {
        const b = labelBox(ctx, pr);
        ctx.setLineDash([]);
        ctx.font = pr.font || '600 11px -apple-system, "Segoe UI", sans-serif';
        ctx.textBaseline = 'top';
        if (pr.bg) {
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') ctx.roundRect(b.x, b.y, b.w, b.h, 3);
          else ctx.rect(b.x, b.y, b.w, b.h);
          ctx.fillStyle = pr.bg;
          ctx.fill();
          if (pr.border) {
            ctx.strokeStyle = pr.border;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
        ctx.fillStyle = pr.fg || style.color;
        b.lines.forEach((t, i) => ctx.fillText(t, b.x + b.pad, b.y + (pr.bg ? 3 : 0) + i * b.lineH));
        break;
      }
    }
    ctx.restore();
  }
  if (style.selected) {
    for (const h of layout.handles) {
      ctx.save();
      ctx.fillStyle = style.isDark ? '#131722' : '#ffffff';
      ctx.strokeStyle = style.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(h.x, h.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
}

/**
 * New points for a drawing while a handle is dragged.
 * `orig` are the points when the drag started; `pt` is the snapped pointer point.
 */
export function dragHandleTo(d: DrawingItem, role: HandleRole, pt: DrawingPoint, orig: DrawingPoint[]): DrawingPoint[] {
  const next = orig.map(q => ({ time: q.time, price: q.price }));
  if (typeof role === 'number') {
    if (d.type === 'hline') next[0] = { time: orig[0].time, price: pt.price };
    else if (d.type === 'vline') next[0] = { time: pt.time, price: orig[0].price };
    else if (d.type === 'channel' && role === 0 && orig[2]) {
      // Moving point 1 keeps the channel width
      const width = orig[2].price - orig[0].price;
      next[0] = { time: pt.time, price: pt.price };
      next[2] = { time: pt.time, price: pt.price + width };
    } else next[role] = { time: pt.time, price: pt.price };
    return next;
  }
  if (role === 'offset' && d.type === 'channel' && orig.length >= 2) {
    // Width = pointer price minus the base line's price at the pointer's time
    const [p0, p1] = orig;
    const t = p1.time !== p0.time ? (pt.time - p0.time) / (p1.time - p0.time) : 0;
    const base = p0.price + (p1.price - p0.price) * t;
    next[2] = { time: p0.time, price: p0.price + (pt.price - base) };
    return next;
  }
  // Box handles (rectangle / ellipse): move the matching edges
  const code = role as BoxCode;
  let left = Math.min(orig[0].time, orig[1].time);
  let right = Math.max(orig[0].time, orig[1].time);
  let top = Math.max(orig[0].price, orig[1].price);
  let bottom = Math.min(orig[0].price, orig[1].price);
  if (code.includes('w')) left = pt.time;
  if (code.includes('e')) right = pt.time;
  if (code.includes('n')) top = pt.price;
  if (code.includes('s')) bottom = pt.price;
  return [
    { time: left, price: top },
    { time: right, price: bottom },
  ];
}

/**
 * Channels are stored as [p1, p2, p1 shifted by the channel width]. Converts a freely
 * clicked third point into that form (width measured from the base line at that time).
 */
export function normalizeChannelPoints(points: DrawingPoint[]): DrawingPoint[] {
  if (points.length < 3) return points;
  const [p0, p1, p2] = points;
  const t = p1.time !== p0.time ? (p2.time - p0.time) / (p1.time - p0.time) : 0;
  const base = p0.price + (p1.price - p0.price) * t;
  return [p0, p1, { time: p0.time, price: p0.price + (p2.price - base) }];
}

/** Moves a whole drawing by whole bars (keeps its shape across weekend gaps) and by price */
export function translatePoints(
  orig: DrawingPoint[],
  dBars: number,
  dPrice: number,
  p: Pick<Projector, 'logical' | 'timeAt'>
): DrawingPoint[] {
  return orig.map(q => {
    const l = p.logical(q.time);
    const t = l != null ? p.timeAt(l + dBars) : null;
    return { time: t ?? q.time, price: q.price + dPrice };
  });
}
