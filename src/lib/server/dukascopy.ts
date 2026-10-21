import { getHistoricalRates, instrumentMetaData } from 'dukascopy-node';
import fs from 'fs';
import path from 'path';
import { LiveTick } from '@/types/trading';

const OUTPUT_DIR = path.resolve(process.cwd(), 'csv_exports');
const CACHE_DIR = path.resolve(process.cwd(), '.dukascopy-cache');
const DEFAULT_FROM_DATE = new Date('2023-01-01T00:00:00Z');

export const INSTRUMENTS = [
  'eurusd',
  'gbpusd',
  'usdjpy',
  'audusd',
  'usdcad',
  'xauusd',
  'usatechidxusd',
  'usa500idxusd',
  'btcusd',
  'ethusd',
];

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
const g = globalThis as unknown as {
  __dukascopyFetchPatched?: boolean;
  __syncLocks?: Map<string, Promise<unknown>>;
};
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

const syncLocks = g.__syncLocks || (g.__syncLocks = new Map());

/** Serializes CSV syncs per instrument so concurrent requests never append the same bars twice. */
function withSyncLock<T>(key: string, job: () => Promise<T>): Promise<T> {
  const prev = syncLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(job);
  syncLocks.set(key, next);
  next
    .finally(() => {
      if (syncLocks.get(key) === next) syncLocks.delete(key);
    })
    .catch(() => {});
  return next;
}

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

export function getCsvPath(instrument: string, timeframe = 'm1'): string {
  // Defense in depth against path traversal: ids are plain lowercase alphanumerics
  if (!/^[a-z0-9]+$/.test(instrument) || !/^[a-z0-9]+$/.test(timeframe)) {
    throw new Error(`Invalid instrument or timeframe: ${instrument} ${timeframe}`);
  }
  return path.join(OUTPUT_DIR, `${instrument}_${timeframe}.csv`);
}

export function getLastTimestampMs(filePath: string): number | null {
  if (!fs.existsSync(filePath)) return null;
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size === 0) return null;
    const readSize = Math.min(512, stat.size);
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, stat.size - readSize);
    const lines = buffer.toString('utf8').trim().split(/\r?\n/);
    const lastLine = lines[lines.length - 1];
    if (!lastLine || lastLine.startsWith('date,')) return null;
    const unixSec = Number(lastLine.split(',')[1]);
    return Number.isFinite(unixSec) ? unixSec * 1000 : null;
  } finally {
    fs.closeSync(fd);
  }
}

function endsWithNewline(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) return true;
    const tail = Buffer.alloc(1);
    fs.readSync(fd, tail, 0, 1, size - 1);
    return tail[0] === 10;
  } finally {
    fs.closeSync(fd);
  }
}

export function syncInstrumentToCSV(
  instrument: string,
  timeframe: 'm1' = 'm1'
): Promise<{ appended: number; lastTimestampMs: number | null }> {
  if (!INSTRUMENTS.includes(instrument)) {
    return Promise.reject(new Error(`Unknown instrument: ${instrument}`));
  }
  return withSyncLock(`${instrument}_${timeframe}`, () => syncUnlocked(instrument, timeframe));
}

async function syncUnlocked(
  instrument: string,
  timeframe: 'm1'
): Promise<{ appended: number; lastTimestampMs: number | null }> {
  const toDate = new Date();
  const filePath = getCsvPath(instrument, timeframe);

  const lastTsMs = getLastTimestampMs(filePath);
  const isIncremental = lastTsMs !== null;
  const fromDate = isIncremental ? new Date(lastTsMs + 60_000) : DEFAULT_FROM_DATE;

  if (fromDate >= toDate) {
    return { appended: 0, lastTimestampMs: lastTsMs };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawData = (await (getHistoricalRates as any)({
    instrument,
    dates: { from: fromDate, to: toDate },
    timeframe,
    format: 'json',
    priceType: 'bid',
    volumes: true,
    ignoreFlats: true,
    batchSize: 10,
    pauseBetweenBatchesMs: 500,
    useCache: true,
    cacheFolderPath: CACHE_DIR,
    retryOnEmpty: false,
    failAfterRetryCount: false,
    retryCount: 3,
  })) as Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  }>;

  // Re-read the tail right before writing: the live feed may have appended bars
  // while the download was in flight. Everything below is synchronous, so nothing
  // else can write to the file between this check and the append.
  const currentLastMs = getLastTimestampMs(filePath);
  const appendMode = currentLastMs !== null;
  const newBars = (rawData || []).filter(
    bar =>
      Number.isFinite(bar.timestamp) &&
      Number.isFinite(bar.close) &&
      (currentLastMs === null || bar.timestamp > currentLastMs)
  );

  if (newBars.length === 0) {
    return { appended: 0, lastTimestampMs: currentLastMs };
  }

  const csvRows = newBars
    .map(bar => {
      const dateStr = new Date(bar.timestamp).toISOString();
      const unixSec = Math.floor(bar.timestamp / 1000);
      return `${dateStr},${unixSec},${bar.open},${bar.high},${bar.low},${bar.close},${bar.volume || 0}`;
    })
    .join('\n');

  if (appendMode) {
    fs.appendFileSync(filePath, (endsWithNewline(filePath) ? '' : '\n') + csvRows + '\n');
  } else {
    const csvHeader = 'date,timestamp,open,high,low,close,volume\n';
    // Write to a temp file then rename so a crash never leaves a half-written CSV
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, csvHeader + csvRows + '\n');
    fs.renameSync(tmpPath, filePath);
  }

  const latestTs = newBars[newBars.length - 1].timestamp;
  return { appended: newBars.length, lastTimestampMs: latestTs };
}

export async function downloadAllToCSV(): Promise<void> {
  for (const instrument of INSTRUMENTS) {
    try {
      await syncInstrumentToCSV(instrument, 'm1');
    } catch (err) {
      console.error(`Error syncing ${instrument}:`, err);
    }
  }
}

function getPriceScale(multiplier: number): number {
  const [coefficient, exponentText = '0'] = multiplier.toString().toLowerCase().split('e');
  const decimalPlaces = coefficient.split('.')[1]?.length || 0;
  const exponent = Number(exponentText);
  return Math.max(0, decimalPlaces - exponent);
}

export async function fetchLiveTicks(instrument: string, fromMs: number): Promise<LiveTick[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const meta = (instrumentMetaData as Record<string, any>)[instrument];
  if (!meta) throw new Error(`Unknown instrument: ${instrument}`);

  const url = `https://jetta.dukascopy.com/v1/ticks/${meta.code}?from=${fromMs}`;
  const res = await fetch(url, { headers: BROWSER_HEADERS, cache: 'no-store' });
  if (!res.ok) return [];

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
    ticks.push({ timestamp, ask, bid, bidVolume });
  }
  return ticks;
}
