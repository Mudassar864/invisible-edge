/**
 * Drawing-tools engine (TradingView-style).
 *
 * Every tool is laid out as a list of primitives (segments, polygons, boxes, labels…)
 * plus its edit handles. The same layout is used to paint the drawing AND to hit-test it,
 * so what you click is exactly what you see. Points are stored as (time, price), and all
 * pixel positions come from the chart through the Projector, so drawings stay anchored to
 * the market when the chart is panned, zoomed or switched to another timeframe.
 *
 * This file holds the shared types plus hit-testing and painting; the per-tool layouts
 * live in layout.ts, editing in edit.ts and the tool catalog in tools.ts.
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
  /** smallest price step (one tick) */
  minMove?: number;
  /** traded volume of the bars between two times */
  volumeBetween?: (t1: number, t2: number) => number | null;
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
    }
  | {
      /** text written on a line or box, turned to follow the line */
      k: 'text';
      /** pivot on screen, and the text's angle around it (radians) */
      x: number;
      y: number;
      angle: number;
      /** which part of the text block sits on the pivot: 0 = left / top, 1 = right / bottom */
      ax: number;
      ay: number;
      text: string;
      font: string;
      fg: string;
      /** break the drawing's line around the text */
      cut?: boolean;
      /** the "+ Add text" prompt, not real text */
      prompt?: boolean;
    };

export type TextPrim = Extract<Prim, { k: 'text' }>;

export interface Layout {
  prims: Prim[];
  handles: Handle[];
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
  const fontPx = Number(/(\d+(?:\.\d+)?)px/.exec(l.font || '')?.[1] || 11);
  const lineH = Math.round(fontPx * 1.35);
  const h = lines.length * lineH + (l.bg ? 4 : 0);
  const x = l.anchor === 'center' ? l.x - w / 2 : l.anchor === 'right' ? l.x - w : l.x;
  return { x, y: l.y, w, h, pad, lineH, lines };
}

/** Text block of a 'text' primitive, in coordinates turned with it around its pivot */
export function textBlock(ctx: CanvasRenderingContext2D, t: TextPrim) {
  ctx.save();
  ctx.font = t.font;
  const lines = t.text.split('\n');
  const w = Math.max(...lines.map(l => ctx.measureText(l).width));
  ctx.restore();
  const lineH = Math.round(Number(/(\d+(?:\.\d+)?)px/.exec(t.font)?.[1] || 14) * 1.35);
  const h = lines.length * lineH;
  return { x: -w * t.ax, y: -h * t.ay, w, h, lineH, lines };
}

/** Whether a point is on a 'text' primitive */
export function hitText(ctx: CanvasRenderingContext2D, t: TextPrim, x: number, y: number, tol = 3): boolean {
  const b = textBlock(ctx, t);
  const dx = x - t.x;
  const dy = y - t.y;
  const lx = dx * Math.cos(t.angle) + dy * Math.sin(t.angle);
  const ly = dy * Math.cos(t.angle) - dx * Math.sin(t.angle);
  return lx >= b.x - tol && lx <= b.x + b.w + tol && ly >= b.y - tol && ly <= b.y + b.h + tol;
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
      case 'text':
        if (hitText(ctx, pr, x, y)) return true;
        break;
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
  style: {
    color: string;
    width: number;
    dash?: 'solid' | 'dashed' | 'dotted';
    preview?: boolean;
    /** show the edit anchors (selected, hovered or being drawn) */
    selected?: boolean;
    /** anchor under the pointer: drawn larger and filled */
    hotRole?: HandleRole | null;
    isDark: boolean;
  }
) {
  const baseDash = style.preview ? [5, 4] : style.dash === 'dashed' ? [7, 5] : style.dash === 'dotted' ? [2, 4] : [];
  // Text in the middle of a line leaves a gap in it
  const gap = layout.prims.find((pr): pr is TextPrim => pr.k === 'text' && !!pr.cut);
  const gapBox = gap && textBlock(ctx, gap);
  for (const pr of layout.prims) {
    ctx.save();
    if (gap && gapBox && pr.k === 'seg') {
      const cos = Math.cos(gap.angle);
      const sin = Math.sin(gap.angle);
      const x1 = gapBox.x - 6;
      const x2 = gapBox.x + gapBox.w + 6;
      const y1 = gapBox.y;
      const y2 = gapBox.y + gapBox.h;
      ctx.beginPath();
      ctx.rect(-1e5, -1e5, 2e5, 2e5);
      [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].forEach(([lx, ly], i) => {
        const px = gap.x + lx * cos - ly * sin;
        const py = gap.y + lx * sin + ly * cos;
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.closePath();
      ctx.clip('evenodd');
    }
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
          ctx.fillStyle = rgba(pr.color || style.color, Math.min(1, pr.fill!));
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
      case 'text': {
        const b = textBlock(ctx, pr);
        ctx.setLineDash([]);
        ctx.font = pr.font;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = pr.fg;
        ctx.translate(pr.x, pr.y);
        ctx.rotate(pr.angle);
        // Lines of the block line up on the same side as the block itself
        ctx.textAlign = pr.ax === 0 ? 'left' : pr.ax === 1 ? 'right' : 'center';
        b.lines.forEach((t, i) => ctx.fillText(t, 0, b.y + (i + 0.5) * b.lineH));
        break;
      }
    }
    ctx.restore();
  }
  if (style.selected) paintHandles(ctx, layout.handles, style.isDark, style.hotRole);
}

/** TradingView anchors: hollow blue rings; the one under the pointer grows and fills */
export function paintHandles(
  ctx: CanvasRenderingContext2D,
  handles: { x: number; y: number; role: HandleRole }[],
  isDark: boolean,
  hotRole?: HandleRole | null
) {
  for (const h of handles) {
    const hot = hotRole != null && h.role === hotRole;
    ctx.save();
    ctx.setLineDash([]);
    ctx.fillStyle = hot ? '#2962ff' : isDark ? '#131722' : '#ffffff';
    ctx.strokeStyle = hot ? (isDark ? '#ffffff' : '#2962ff') : '#2962ff';
    ctx.lineWidth = hot ? 2 : 1.5;
    ctx.beginPath();
    ctx.arc(h.x, h.y, hot ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
