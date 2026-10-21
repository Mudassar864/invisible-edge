import fs from 'fs';
import path from 'path';
import { TIMEFRAME_SECONDS } from './resample_m1.js';

const indexes = new Map();
const indexBuilds = new Map();

function csvPath(instrument) {
  return path.join('./csv_exports', `${instrument}_m1.csv`);
}

function parseLine(line) {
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

function timestampFromLine(buf) {
  const comma = buf.indexOf(0x2c);
  if (comma < 0) return null;
  const comma2 = buf.indexOf(0x2c, comma + 1);
  if (comma2 < 0) return null;
  const ts = Number(buf.toString('utf8', comma + 1, comma2));
  return Number.isFinite(ts) ? ts : null;
}

/**
 * Reads the last `count` 1-minute rows without scanning the rest of the file.
 */
function readTailM1(filePath, count) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) return { bars: [], hasMore: false };
    const chunk = 64 * 1024;
    let pos = size;
    const pieces = [];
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
    const lines = Buffer.concat(pieces).toString('utf8').split(/\r?\n/).filter(line => line && !line.startsWith('date,'));
    const hasMore = pos > 0 || lines.length > count;
    const slice = lines.length > count ? lines.slice(-count) : lines;
    const bars = [];
    let prev = null;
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

async function scanFile(filePath, size, startPos, seed) {
  const fh = await fs.promises.open(filePath, 'r');
  const times = [];
  const offsets = [];
  let prev = seed.prev;
  let isHeader = seed.isHeader;
  let pos = startPos;
  let lineStart = startPos;
  let pending = Buffer.alloc(0);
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
        lineStart += (i - start) + 1;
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
      if ((++loops % 4) === 0) await new Promise(resolve => setImmediate(resolve));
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

async function ensureIndex(instrument) {
  const filePath = csvPath(instrument);
  const stat = await fs.promises.stat(filePath);
  const cached = indexes.get(instrument);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
  if (indexBuilds.has(instrument)) return indexBuilds.get(instrument);

  const job = (async () => {
    let prefixTimes = [];
    let prefixOffsets = [];
    let startPos = 0;
    let prev = null;
    let isHeader = true;
    const sizeDrop = cached ? cached.size - stat.size : 0;
    if (cached && cached.offsets.length > 2 && sizeDrop < 8192 && stat.size + 8192 >= cached.size) {
      const keep = cached.offsets.length - 2;
      prefixTimes = Array.from(cached.times.subarray(0, keep));
      prefixOffsets = Array.from(cached.offsets.subarray(0, keep));
      startPos = cached.offsets[keep];
      if (startPos >= stat.size) startPos = prefixOffsets.length ? prefixOffsets[prefixOffsets.length - 1] : 0;
      prev = prefixTimes.length ? prefixTimes[prefixTimes.length - 1] : null;
      isHeader = false;
    }
    const scanned = await scanFile(filePath, stat.size, startPos, { prev, isHeader });
    const index = {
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

function upperBound(times, target) {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function readIndexedBars(filePath, index, start, end) {
  if (start >= end) return [];
  const from = index.offsets[start];
  const to = end >= index.offsets.length ? index.size : index.offsets[end];
  if (!(to > from)) return [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const bars = [];
    let prev = null;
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

function aggregate(m1bars, bucketSec) {
  const out = [];
  let cur = null;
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

/**
 * Returns only the candles needed for one chart page.
 * `before` (unix seconds) loads the page older than that time; omit it for the live edge.
 */
export async function getCandleWindow(instrument, timeframe, { before = null, limit = 300 } = {}) {
  const bucketSec = TIMEFRAME_SECONDS[timeframe];
  if (!bucketSec) {
    throw new Error(`Unsupported timeframe "${timeframe}"`);
  }
  const filePath = csvPath(instrument);
  if (!fs.existsSync(filePath)) {
    throw new Error(`CSV file not found for ${instrument}`);
  }

  const safeLimit = Math.min(1500, Math.max(1, limit));
  const m1PerBar = Math.max(1, Math.round(bucketSec / 60));
  const m1Count = Math.min(600000, safeLimit * m1PerBar + m1PerBar);

  let m1bars;
  let hasMore;
  if (before == null) {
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
  const partialFirst = m1bars.length > 0
    && m1bars[0].time !== Math.floor(m1bars[0].time / bucketSec) * bucketSec;
  if (partialFirst && hasMore && candles.length > 1) candles.shift();

  if (candles.length > safeLimit) {
    candles = candles.slice(-safeLimit);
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
