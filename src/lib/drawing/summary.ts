import { TOOL_DEFS } from './tools';
import { InstrumentId } from '@/types/trading';

export const DRAWINGS_KEY_PREFIX = 'chart-drawings:';

/** One line in a drawings list: what it is, where it is and when. */
export interface DrawingSummary {
  id: string;
  symbol: InstrumentId;
  type: string;
  label: string;
  text: string;
  color: string | null;
  /** Earliest and latest point times (Unix seconds) */
  start: number;
  end: number;
  /** Price of the first point */
  price: number;
}

/** Summaries of the drawings saved under one chart-drawings:<symbol> value. */
export function summarizeDrawings(symbol: InstrumentId, raw: unknown): DrawingSummary[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: DrawingSummary[] = [];
  for (const d of list) {
    if (!d || typeof d !== 'object' || d.preview) continue;
    const pts = Array.isArray(d.points)
      ? d.points.filter((p: { time?: unknown; price?: unknown }) => typeof p?.time === 'number' && p.time > 0)
      : [];
    if (!pts.length || typeof d.id !== 'string') continue;
    const type = d.type === 'measure' ? 'datepricerange' : String(d.type);
    const times = pts.map((p: { time: number }) => p.time);
    out.push({
      id: d.id,
      symbol,
      type,
      label: TOOL_DEFS[type]?.label ?? type,
      text: typeof d.text === 'string' ? d.text.trim().slice(0, 80) : '',
      color: typeof d.color === 'string' ? d.color : null,
      start: Math.min(...times),
      end: Math.max(...times),
      price: typeof pts[0].price === 'number' ? pts[0].price : NaN,
    });
  }
  return out;
}

/** "12 Mar 2025, 14:05 UTC" */
export function fmtDrawingTime(sec: number): string {
  const d = new Date(sec * 1000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

/** "3 days ago", "5 months ago" */
export function fmtAgo(sec: number, nowMs = Date.now()): string {
  const diff = Math.max(0, nowMs / 1000 - sec);
  const units: [number, string][] = [
    [365 * 86400, 'year'],
    [30 * 86400, 'month'],
    [7 * 86400, 'week'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  for (const [size, name] of units) {
    const n = Math.floor(diff / size);
    if (n >= 1) return `${n} ${name}${n === 1 ? '' : 's'} ago`;
  }
  return 'just now';
}
