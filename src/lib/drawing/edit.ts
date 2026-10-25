/**
 * Editing drawings: dragging handles, moving whole drawings, and the Shift constraints
 * (lines lock to 0° / 45° / 90°, boxes become squares) — as in TradingView.
 */
import type { DrawingItem, DrawingPoint } from '@/types/trading';
import type { BoxCode, HandleRole, Projector } from './engine';
import { CHANNEL_TOOLS, TOOL_DEFS } from './tools';

/**
 * New points for a drawing while a handle is dragged.
 * `orig` are the points when the drag started; `pt` is the snapped pointer point.
 */
export function dragHandleTo(d: DrawingItem, role: HandleRole, pt: DrawingPoint, orig: DrawingPoint[]): DrawingPoint[] {
  const next = orig.map(q => ({ time: q.time, price: q.price }));
  if (typeof role === 'number') {
    if (d.type === 'hline') next[0] = { time: orig[0].time, price: pt.price };
    else if (d.type === 'vline') next[0] = { time: pt.time, price: orig[0].price };
    else if (CHANNEL_TOOLS.has(d.type) && role === 0 && orig[2]) {
      // Moving point 1 keeps the channel width
      const width = orig[2].price - orig[0].price;
      next[0] = { time: pt.time, price: pt.price };
      next[2] = { time: pt.time, price: pt.price + width };
    } else if ((d.type === 'flatchannel' || d.type === 'disjoint') && role === 2) {
      // The flat / second line only moves up and down
      next[2] = { time: orig[2].time, price: pt.price };
    } else if (d.type === 'circle' && role === 0 && orig[1]) {
      // Dragging the centre moves the whole circle
      next[0] = { time: pt.time, price: pt.price };
      next[1] = { time: orig[1].time + (pt.time - orig[0].time), price: orig[1].price + (pt.price - orig[0].price) };
    } else next[role] = { time: pt.time, price: pt.price };
    return next;
  }
  if (role === 'offset' && CHANNEL_TOOLS.has(d.type) && orig.length >= 2) {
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
  return [p0, p1, { time: p0.time, price: p0.price + (p2.price - base) }, ...points.slice(3)];
}

/** Points as they are stored once a drawing is finished (channels keep their width form) */
export function finalizePoints(type: string, points: DrawingPoint[]): DrawingPoint[] {
  return CHANNEL_TOOLS.has(type) && points.length >= 3 ? normalizeChannelPoints(points) : points;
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

/**
 * Shift held while placing or dragging a point: lines snap to 0° / 45° / 90° from the
 * anchor point, boxes become squares. Returns the constrained chart point.
 */
export function constrainPoint(
  type: string,
  anchor: DrawingPoint,
  pt: DrawingPoint,
  p: Projector
): DrawingPoint {
  const mode = TOOL_DEFS[type]?.shift;
  const ox = p.x(anchor.time);
  const oy = p.y(anchor.price);
  if (!mode || ox == null || oy == null || pt.x == null || pt.y == null) return pt;
  const dx = pt.x - ox;
  const dy = pt.y - oy;
  if (!dx && !dy) return pt;

  if (mode === 'square') {
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    const q = p.toPoint(ox + Math.sign(dx || 1) * s, oy + Math.sign(dy || 1) * s);
    return q ? { ...q, x: ox + Math.sign(dx || 1) * s, y: oy + Math.sign(dy || 1) * s } : pt;
  }

  const step = Math.PI / 4;
  const k = Math.round(Math.atan2(dy, dx) / step);
  const ang = k * step;
  const len = dx * Math.cos(ang) + dy * Math.sin(ang);
  const x = ox + Math.cos(ang) * len;
  const y = oy + Math.sin(ang) * len;
  const kk = ((k % 4) + 4) % 4;
  if (kk === 0) {
    // Horizontal: exactly the anchor's price
    const q = p.toPoint(x, oy);
    return q ? { time: q.time, price: anchor.price, x, y: oy } : pt;
  }
  if (kk === 2) {
    // Vertical: exactly the anchor's bar
    const q = p.toPoint(ox, y);
    return q ? { time: anchor.time, price: q.price, x: ox, y } : pt;
  }
  const q = p.toPoint(x, y);
  return q ? { ...q, x, y } : pt;
}
