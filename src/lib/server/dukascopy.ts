import { getHistoricalRates, instrumentMetaData } from 'dukascopy-node';
import os from 'os';
import path from 'path';
import { Candle, InstrumentId, LiveTick } from '@/types/trading';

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
 * Downloads finished 1-minute bars for [fromSec, toSec) from Dukascopy's history files.
 * Only used to top up MongoDB; charts themselves are served from the database.
 */
export async function fetchMinuteRange(
  instrument: InstrumentId,
  fromSec: number,
  toSec: number
): Promise<Candle[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (await (getHistoricalRates as any)({
    instrument,
    dates: { from: new Date(fromSec * 1000), to: new Date(toSec * 1000) },
    timeframe: 'm1',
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
    const time = Math.floor(bar.timestamp / 1000);
    if (time < fromSec || time >= toSec) continue;
    out.push({
      time,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: Number((bar.volume || 0).toFixed(5)),
    });
  }
  return out;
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
