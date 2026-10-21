import { getHistoricalRates, instrumentMetaData } from 'dukascopy-node';
import os from 'os';
import path from 'path';
import { TIMEFRAME_SECONDS } from '@/config/instruments';
import { Candle, InstrumentId, LiveTick, TimeframeId } from '@/types/trading';

// Serverless filesystems are read-only except the temp dir; locally keep the cache in the project
const CACHE_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'dukascopy-cache')
  : path.resolve(process.cwd(), '.dukascopy-cache');

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://www.dukascopy.com',
  Referer: 'https://www.dukascopy.com/',
};

function requestHost(input: RequestInfo | URL): string {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return new URL(raw).hostname;
  } catch {
    return '';
  }
}

// Patch global fetch once so dukascopy-node requests pass CloudFront WAF.
// Only requests to dukascopy.com hosts get the browser headers; everything else is untouched.
const g = globalThis as unknown as { __dukascopyFetchPatched?: boolean };
if (!g.__dukascopyFetchPatched) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const host = requestHost(input);
    if (host !== 'dukascopy.com' && !host.endsWith('.dukascopy.com')) {
      return originalFetch(input, init);
    }
    const headers = new Headers(BROWSER_HEADERS);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    return originalFetch(input, { ...init, headers });
  };
  g.__dukascopyFetchPatched = true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const META = instrumentMetaData as Record<string, any>;

/**
 * Native Dukascopy timeframe to download for each chart timeframe.
 * m3 and h2 don't exist upstream, so they're aggregated from m1 / h1.
 */
const SOURCE_TIMEFRAME: Record<TimeframeId, 'm1' | 'm5' | 'm15' | 'm30' | 'h1' | 'h4' | 'd1'> = {
  m1: 'm1',
  m3: 'm1',
  m5: 'm5',
  m15: 'm15',
  m30: 'm30',
  h1: 'h1',
  h2: 'h1',
  h4: 'h4',
  d1: 'd1',
};

const DAY_MS = 86_400_000;
const MAX_CHUNKS = 5;

function dataStartMs(instrument: InstrumentId): number {
  const meta = META[instrument];
  const start = Date.parse(meta?.startHourForTicks || meta?.startMonthForHourlyCandles || '');
  return Number.isFinite(start) ? start : Date.parse('2010-01-01T00:00:00Z');
}

async function fetchRange(
  instrument: InstrumentId,
  timeframe: (typeof SOURCE_TIMEFRAME)[TimeframeId],
  fromMs: number,
  toMs: number
): Promise<Candle[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (await (getHistoricalRates as any)({
    instrument,
    dates: { from: new Date(fromMs), to: new Date(toMs) },
    timeframe,
    format: 'json',
    priceType: 'bid',
    volumes: true,
    ignoreFlats: true,
    batchSize: 10,
    pauseBetweenBatchesMs: 50,
    useCache: true,
    cacheFolderPath: CACHE_DIR,
    retryCount: 2,
    retryOnEmpty: false,
    failAfterRetryCount: false,
  })) as Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  }> | null;

  const out: Candle[] = [];
  for (const bar of raw || []) {
    if (!Number.isFinite(bar.timestamp) || !Number.isFinite(bar.close)) continue;
    out.push({
      time: Math.floor(bar.timestamp / 1000),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: Number((bar.volume || 0).toFixed(5)),
    });
  }
  return out;
}

function aggregate(bars: Candle[], bucketSec: number): Candle[] {
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const bar of bars) {
    const bucket = Math.floor(bar.time / bucketSec) * bucketSec;
    if (!cur || cur.time !== bucket) {
      if (cur) out.push(cur);
      cur = { ...bar, time: bucket };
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

function sortedUnique(bars: Candle[]): Candle[] {
  bars.sort((a, b) => a.time - b.time);
  const out: Candle[] = [];
  for (const bar of bars) {
    if (out.length && out[out.length - 1].time === bar.time) out[out.length - 1] = bar;
    else out.push(bar);
  }
  return out;
}

/**
 * Walks backwards from `endMs` in growing chunks until `need` source bars are collected
 * (markets close on weekends/holidays, so a fixed span isn't enough).
 */
async function fetchBackward(
  instrument: InstrumentId,
  timeframe: TimeframeId,
  endMs: number,
  need: number
): Promise<{ bars: Candle[]; reachedStart: boolean }> {
  const source = SOURCE_TIMEFRAME[timeframe];
  const sourceMs = TIMEFRAME_SECONDS[source] * 1000;
  const startMs = dataStartMs(instrument);
  let span = Math.max(need * sourceMs * 1.5, source === 'd1' ? 30 * DAY_MS : 3 * DAY_MS);
  let end = endMs;
  let bars: Candle[] = [];

  for (let i = 0; i < MAX_CHUNKS && bars.length < need && end > startMs; i++) {
    const from = Math.max(startMs, end - span);
    const chunk = await fetchRange(instrument, source, from, end);
    bars = chunk.concat(bars);
    end = from;
    span *= 2;
  }
  return { bars: sortedUnique(bars), reachedStart: end <= startMs };
}

export async function getCandleWindow(
  instrument: InstrumentId,
  timeframe: TimeframeId,
  {
    before = null,
    around = null,
    limit = 300,
  }: { before?: number | null; around?: number | null; limit?: number } = {}
) {
  const bucketSec = TIMEFRAME_SECONDS[timeframe];
  const sourceSec = TIMEFRAME_SECONDS[SOURCE_TIMEFRAME[timeframe]];
  const perBar = Math.max(1, Math.round(bucketSec / sourceSec));
  const safeLimit = Math.min(5000, Math.max(1, limit));
  const now = Date.now();

  // For "around", keep ~40% of the window after the target time
  let endMs = before != null ? before * 1000 : now;
  if (around != null) {
    endMs = Math.min(now, (around + Math.ceil(safeLimit * 0.4) * bucketSec * 1.5) * 1000);
  }

  const need = safeLimit * perBar + perBar;
  const fetched = await fetchBackward(instrument, timeframe, endMs, need);
  const { reachedStart } = fetched;
  let bars = fetched.bars;

  // Latest window: the data must end on an exact, known minute boundary so the live
  // tick feed can continue from precisely there (no gap, no double-counted ticks).
  // Upstream source bars (m5..d1) can be unfinished at the tail, so keep only finished
  // ones and rebuild everything after them from finished minute bars.
  let liveFrom: number | null = null;
  const isLatest = before == null && around == null;
  if (isLatest) {
    const nowSec = Math.floor(now / 1000);
    bars = bars.filter(b => b.time + sourceSec <= nowSec);
    // End of the data we hold, in seconds (exclusive)
    let dataEndSec = bars.length ? bars[bars.length - 1].time + sourceSec : null;
    if (sourceSec > 60) {
      const tailFromSec = dataEndSec ?? Math.floor((endMs - DAY_MS) / 1000);
      try {
        const minutes = (await fetchRange(instrument, 'm1', tailFromSec * 1000, now)).filter(
          b => b.time >= tailFromSec && b.time + 60 <= nowSec
        );
        if (minutes.length) {
          bars = bars.concat(minutes);
          dataEndSec = minutes[minutes.length - 1].time + 60;
        }
      } catch (err) {
        console.warn(`[dukascopy] could not load minute tail for ${instrument}:`, err);
      }
    }
    // Everything before this instant is in the candles; live ticks take over from here
    liveFrom = dataEndSec != null ? dataEndSec * 1000 : null;
  }

  let candles = bucketSec !== sourceSec || isLatest ? aggregate(bars, bucketSec) : bars;
  if (before != null) candles = candles.filter(bar => bar.time < before);
  // Drop a leading bucket that only has part of its source bars
  if (perBar > 1 && candles.length > 1 && bars.length && bars[0].time !== candles[0].time) {
    candles.shift();
  }

  let hasMore = !reachedStart;
  if (candles.length > safeLimit) {
    if (around != null) {
      const cIdx = candles.findIndex(c => c.time >= around);
      const center = cIdx === -1 ? candles.length - 1 : cIdx;
      const s = Math.max(0, Math.min(candles.length - safeLimit, center - Math.floor(safeLimit / 2)));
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
    liveFrom,
    candles,
  };
}

function getPriceScale(multiplier: number): number {
  const [coefficient, exponentText = '0'] = multiplier.toString().toLowerCase().split('e');
  const decimalPlaces = coefficient.split('.')[1]?.length || 0;
  const exponent = Number(exponentText);
  return Math.max(0, decimalPlaces - exponent);
}

/** Decodes Dukascopy's delta-encoded live tick feed for everything after `fromMs`. */
export async function fetchLiveTicks(instrument: InstrumentId, fromMs: number): Promise<LiveTick[]> {
  const meta = META[instrument];
  if (!meta) throw new Error(`Unknown instrument: ${instrument}`);

  const url = `https://jetta.dukascopy.com/v1/ticks/${encodeURIComponent(meta.code)}?from=${Math.floor(fromMs)}`;
  const res = await fetch(url, {
    headers: BROWSER_HEADERS,
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Dukascopy live feed responded ${res.status}`);

  const data = await res.json();
  if (!data || !Array.isArray(data.times) || data.times.length === 0) {
    return [];
  }

  const scale = getPriceScale(data.multiplier);
  let timestamp = data.timestamp;
  let askUnits = Math.round(data.ask / data.multiplier);
  let bidUnits = Math.round(data.bid / data.multiplier);

  const ticks: LiveTick[] = [];
  for (let i = 0; i < data.times.length; i++) {
    timestamp += data.times[i];
    askUnits += data.asks[i];
    bidUnits += data.bids[i];
    const ask = Number((askUnits * data.multiplier).toFixed(scale));
    const bid = Number((bidUnits * data.multiplier).toFixed(scale));
    const bidVolume = Number(((data.bidVolumes[i] || 0) / 1e6).toFixed(5));
    if (timestamp > fromMs) ticks.push({ timestamp, ask, bid, bidVolume });
  }
  return ticks;
}
