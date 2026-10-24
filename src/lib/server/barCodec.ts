/**
 * Compact binary encoding for a bucket of OHLCV bars (one instrument-day of 1-minute bars,
 * or one instrument-month of hourly bars), so years of history fit in a small MongoDB.
 *
 * Layout (before zlib): version u8 | scale-exponent u8 | n u32 |
 *   n × slot u16 (delta-coded) | n × close i32 (delta vs previous close) |
 *   n × open i32 | n × high i32 | n × low i32 (each relative to the bar's close) |
 *   n × volume u32 (volume × 1e5)
 * Columns of small deltas compress very well with deflate.
 *
 * Kept free of path aliases so Node scripts can import it directly.
 */
import { deflateRawSync, inflateRawSync } from 'zlib';

export interface PackedBar {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const VERSION = 1;
const VOLUME_SCALE = 1e5;

/** Encodes bars that all fall inside [bucketStart, bucketStart + slots × slotSec). */
export function encodeBars(
  bars: PackedBar[],
  bucketStart: number,
  slotSec: number,
  decimals: number
): Buffer {
  const n = bars.length;
  const scale = 10 ** decimals;
  const buf = Buffer.alloc(6 + n * 2 + n * 4 * 5);
  let o = 0;
  buf.writeUInt8(VERSION, o++);
  buf.writeUInt8(decimals, o++);
  buf.writeUInt32LE(n, o);
  o += 4;

  let prevSlot = 0;
  for (const b of bars) {
    const slot = Math.round((b.time - bucketStart) / slotSec);
    buf.writeUInt16LE(slot - prevSlot, o);
    o += 2;
    prevSlot = slot;
  }
  const q = (p: number) => Math.round(p * scale);
  let prevClose = 0;
  for (const b of bars) {
    const c = q(b.close);
    buf.writeInt32LE(c - prevClose, o);
    o += 4;
    prevClose = c;
  }
  for (const key of ['open', 'high', 'low'] as const) {
    for (const b of bars) {
      buf.writeInt32LE(q(b[key]) - q(b.close), o);
      o += 4;
    }
  }
  for (const b of bars) {
    const v = Math.min(0xffffffff, Math.max(0, Math.round((b.volume || 0) * VOLUME_SCALE)));
    buf.writeUInt32LE(v, o);
    o += 4;
  }
  return deflateRawSync(buf, { level: 9 });
}

export function decodeBars(data: Buffer | Uint8Array, bucketStart: number, slotSec: number): PackedBar[] {
  const buf = inflateRawSync(Buffer.from(data));
  let o = 0;
  const version = buf.readUInt8(o++);
  if (version !== VERSION) throw new Error(`Unsupported bar encoding v${version}`);
  const decimals = buf.readUInt8(o++);
  const n = buf.readUInt32LE(o);
  o += 4;
  const scale = 10 ** decimals;

  const times = new Array<number>(n);
  let slot = 0;
  for (let i = 0; i < n; i++) {
    slot += buf.readUInt16LE(o);
    o += 2;
    times[i] = bucketStart + slot * slotSec;
  }
  const closes = new Array<number>(n);
  let c = 0;
  for (let i = 0; i < n; i++) {
    c += buf.readInt32LE(o);
    o += 4;
    closes[i] = c;
  }
  const rel = (i: number, col: number) => buf.readInt32LE(o + (col * n + i) * 4);
  const bars: PackedBar[] = new Array(n);
  for (let i = 0; i < n; i++) {
    bars[i] = {
      time: times[i],
      open: (closes[i] + rel(i, 0)) / scale,
      high: (closes[i] + rel(i, 1)) / scale,
      low: (closes[i] + rel(i, 2)) / scale,
      close: closes[i] / scale,
      volume: buf.readUInt32LE(o + (3 * n + i) * 4) / VOLUME_SCALE,
    };
  }
  return bars;
}
