import fs from 'fs';
import { TIMEFRAME_SECONDS } from '@/config/instruments';
import { Candle, TimeframeId } from '@/types/trading';
import { getCsvPath } from './dukascopy';

interface FileIndex {
  mtimeMs: number;
  size: number;
  times: Float64Array;
  offsets: Float64Array;
}

const g = globalThis as unknown as {
  __candleIndexes?: Map<string, FileIndex>;
  __candleIndexBuilds?: Map<string, Promise<FileIndex>>;
};
const indexes = g.__candleIndexes || (g.__candleIndexes = new Map());
const indexBuilds = g.__candleIndexBuilds || (g.__candleIndexBuilds = new Map());

function parseLine(line: string): Candle | null {
  if (!line || line.startsWith('date,')) return null;
  const parts = line.split(',');
  if (parts.length < 7) return null;
  const time = Number(parts[1]);
  if (!Number.isFinite(time)) return null;
  return {
    time,
    open: Number(parts[2]),
    high: Number(parts[3]),
    low: Number(parts[4]),
    close: Number(parts[5]),
    volume: Number(parts[6]) || 0,
  };
}

function timestampFromLine(buf: Buffer): number | null {
  const comma = buf.indexOf(0x2c);
  if (comma < 0) return null;
  const comma2 = buf.indexOf(0x2c, comma + 1);
  if (comma2 < 0) return null;
  const ts = Number(buf.toString('utf8', comma + 1, comma2));
  return Number.isFinite(ts) ? ts : null;
}

function readTailM1(filePath: string, count: number): { bars: Candle[]; hasMore: boolean } {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) return { bars: [], hasMore: false };
    const chunk = 64 * 1024;
    let pos = size;
    const pieces: Buffer[] = [];
    let newlines = 0;
    while (pos > 0 && newlines <= count + 2) {
      const n = Math.min(chunk, pos);
      pos -= n;
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, pos);
      pieces.push(buf);
      for (let i = 0; i < n; i++) if (buf[i] === 10) newlines++;
    }
    pieces.reverse();
    const lines = Buffer.concat(pieces)
      .toString('utf8')
      .split(/\r?\n/)
      .filter(line => line && !line.startsWith('date,'));
    const hasMore = pos > 0 || lines.length > count;
    const slice = lines.length > count ? lines.slice(-count) : lines;
    const bars: Candle[] = [];
    let prev: number | null = null;
    for (const line of slice) {
      const bar = parseLine(line);
      if (!bar || bar.time === prev) continue;
      prev = bar.time;
      bars.push(bar);
    }
    return { bars, hasMore };
  } finally {
    fs.closeSync(fd);
  }
}

async function scanFile(
  filePath: string,
  size: number,
  startPos: number,
  seed: { prev: number | null; isHeader: boolean }
): Promise<{ times: number[]; offsets: number[] }> {
  const fh = await fs.promises.open(filePath, 'r');
  const times: number[] = [];
  const offsets: number[] = [];
  let prev = seed.prev;
  let isHeader = seed.isHeader;
  let pos = startPos;
  let lineStart = startPos;
  let pending: Buffer = Buffer.alloc(0);
  let loops = 0;
  try {
    while (pos < size) {
      const n = Math.min(1024 * 1024, size - pos);
      const buf = Buffer.alloc(n);
      await fh.read(buf, 0, n, pos);
      pos += n;
      const data = pending.length ? Buffer.concat([pending, buf]) : buf;
      let start = 0;
      for (let i = 0; i < data.length; i++) {
        if (data[i] !== 10) continue;
        const line = data.subarray(start, i);
        const abs = lineStart;
        lineStart += i - start + 1;
        start = i + 1;
        if (isHeader) {
          isHeader = false;
          continue;
        }
        if (line.length === 0) continue;
        const ts = timestampFromLine(line);
        if (ts == null || ts === prev) continue;
        prev = ts;
        times.push(ts);
        offsets.push(abs);
      }
      pending = Buffer.from(data.subarray(start));
      if (++loops % 4 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    if (pending.length && !isHeader) {
      const ts = timestampFromLine(pending);
      if (ts != null && ts !== prev) {
        times.push(ts);
        offsets.push(lineStart);
      }
    }
  } finally {
    await fh.close();
  }
  return { times, offsets };
}

async function ensureIndex(instrument: string): Promise<FileIndex> {
  const filePath = getCsvPath(instrument);
  const stat = await fs.promises.stat(filePath);
  const cached = indexes.get(instrument);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
  if (indexBuilds.has(instrument)) return indexBuilds.get(instrument)!;

  const job = (async () => {
    let prefixTimes: number[] = [];
    let prefixOffsets: number[] = [];
    let startPos = 0;
    let prev: number | null = null;
    let isHeader = true;
    const sizeDrop = cached ? cached.size - stat.size : 0;
    if (cached && cached.offsets.length > 2 && sizeDrop < 8192 && stat.size + 8192 >= cached.size) {
      const keep = cached.offsets.length - 2;
      prefixTimes = Array.from(cached.times.subarray(0, keep));
      prefixOffsets = Array.from(cached.offsets.subarray(0, keep));
      startPos = cached.offsets[keep];
      if (startPos >= stat.size)
        startPos = prefixOffsets.length ? prefixOffsets[prefixOffsets.length - 1] : 0;
      prev = prefixTimes.length ? prefixTimes[prefixTimes.length - 1] : null;
      isHeader = false;
    }
    const scanned = await scanFile(filePath, stat.size, startPos, { prev, isHeader });
    const index: FileIndex = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      times: Float64Array.from(prefixTimes.concat(scanned.times)),
      offsets: Float64Array.from(prefixOffsets.concat(scanned.offsets)),
    };
    indexes.set(instrument, index);
    return index;
  })();

  indexBuilds.set(instrument, job);
  try {
    return await job;
  } finally {
    indexBuilds.delete(instrument);
  }
}

function upperBound(times: Float64Array, target: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function readIndexedBars(filePath: string, index: FileIndex, start: number, end: number): Candle[] {
  if (start >= end) return [];
  const from = index.offsets[start];
  const to = end >= index.offsets.length ? index.size : index.offsets[end];
  if (!(to > from)) return [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const bars: Candle[] = [];
    let prev: number | null = null;
    for (const line of buf.toString('utf8').split(/\r?\n/)) {
      const bar = parseLine(line);
      if (!bar || bar.time === prev) continue;
      prev = bar.time;
      bars.push(bar);
    }
    return bars;
  } finally {
    fs.closeSync(fd);
  }
}

function aggregate(m1bars: Candle[], bucketSec: number): Candle[] {
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const bar of m1bars) {
    const bucket = Math.floor(bar.time / bucketSec) * bucketSec;
    if (!cur || cur.time !== bucket) {
      if (cur) out.push(cur);
      cur = {
        time: bucket,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      };
    } else {
      if (bar.high > cur.high) cur.high = bar.high;
      if (bar.low < cur.low) cur.low = bar.low;
      cur.close = bar.close;
      cur.volume += bar.volume;
    }
  }
  if (cur) out.push(cur);
  for (const bar of out) bar.volume = Number(bar.volume.toFixed(5));
  return out;
}

export async function getCandleWindow(
  instrument: string,
  timeframe: TimeframeId,
  {
    before = null,
    around = null,
    limit = 300,
  }: { before?: number | null; around?: number | null; limit?: number } = {}
) {
  const bucketSec = TIMEFRAME_SECONDS[timeframe];
  if (!bucketSec) {
    throw new Error(`Unsupported timeframe "${timeframe}"`);
  }
  const filePath = getCsvPath(instrument);
  if (!fs.existsSync(filePath)) {
    throw new Error(`CSV file not found for ${instrument}`);
  }

  const safeLimit = Math.min(5000, Math.max(1, limit));
  const m1PerBar = Math.max(1, Math.round(bucketSec / 60));
  const m1Count = Math.min(600000, safeLimit * m1PerBar + m1PerBar);

  let m1bars: Candle[];
  let hasMore: boolean;
  if (around != null) {
    const index = await ensureIndex(instrument);
    const idx = upperBound(index.times, around);
    // Allocate ~60% before around and ~40% after around
    const beforeCount = Math.floor(m1Count * 0.6);
    const afterCount = m1Count - beforeCount;
    const start = Math.max(0, idx - beforeCount);
    const end = Math.min(index.times.length, idx + afterCount);
    m1bars = readIndexedBars(filePath, index, start, end);
    hasMore = start > 0;
  } else if (before == null) {
    const tail = readTailM1(filePath, m1Count);
    m1bars = tail.bars;
    hasMore = tail.hasMore;
  } else {
    const index = await ensureIndex(instrument);
    const end = upperBound(index.times, before);
    const start = Math.max(0, end - m1Count);
    m1bars = readIndexedBars(filePath, index, start, end);
    hasMore = start > 0;
  }

  let candles = aggregate(m1bars, bucketSec);
  if (before != null) candles = candles.filter(bar => bar.time < before);
  const partialFirst =
    m1bars.length > 0 && m1bars[0].time !== Math.floor(m1bars[0].time / bucketSec) * bucketSec;
  if (partialFirst && hasMore && candles.length > 1) candles.shift();

  if (candles.length > safeLimit) {
    if (around != null) {
      const cIdx = candles.findIndex(c => c.time >= around);
      const targetCenter = cIdx === -1 ? candles.length - 1 : cIdx;
      const half = Math.floor(safeLimit / 2);
      const s = Math.max(0, Math.min(candles.length - safeLimit, targetCenter - half));
      candles = candles.slice(s, s + safeLimit);
    } else {
      candles = candles.slice(-safeLimit);
    }
    hasMore = true;
  }

  return {
    instrument,
    timeframe,
    returnedBars: candles.length,
    hasMore,
    firstTime: candles.length ? candles[0].time : null,
    lastTime: candles.length ? candles[candles.length - 1].time : null,
    candles,
  };
}
