import { getHistoricalRates, instrumentMetaData } from 'dukascopy-node';
import fs from 'fs';
import path from 'path';

// Add browser headers to global fetch so Dukascopy's CloudFront WAF doesn't return HTTP 202 Challenge
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Origin': 'https://www.dukascopy.com',
    'Referer': 'https://www.dukascopy.com/',
    ...(options.headers || {}),
  };
  return originalFetch(url, { ...options, headers });
};

// Create output directory for CSV files
const OUTPUT_DIR = './csv_exports';
if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

// Full catalog of instruments to download
export const INSTRUMENTS = [
  'eurusd', 'gbpusd', 'usdjpy', 'audusd', 'usdcad',
  'xauusd', 'usatechidxusd', 'usa500idxusd', 'btcusd', 'ethusd'
];

// Only 1-minute timeframe is needed (higher timeframes can be reconstructed from m1)
const TIMEFRAMES = ['m1'];

// Default start date when creating a file from scratch
const DEFAULT_FROM_DATE = new Date('2023-01-01T00:00:00Z');

/**
 * Reads the last line of an existing CSV file in O(1) time (reading only the last 512 bytes)
 * and returns the last Unix timestamp in milliseconds, or null if the file is empty/missing.
 */
export function getLastTimestampMs(filePath) {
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

/**
 * Incrementally syncs a single instrument's 1-minute CSV up to `new Date()`.
 */
export async function syncInstrumentToCSV(instrument, timeframe = 'm1') {
  const toDate = new Date();
  const fileName = `${instrument}_${timeframe}.csv`;
  const filePath = path.join(OUTPUT_DIR, fileName);

  const lastTsMs = getLastTimestampMs(filePath);
  const isIncremental = lastTsMs !== null;
  const fromDate = isIncremental ? new Date(lastTsMs + 60_000) : DEFAULT_FROM_DATE;

  if (fromDate >= toDate) {
    return { appended: 0, lastTimestampMs: lastTsMs };
  }

  const rawData = await getHistoricalRates({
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
    cacheFolderPath: './.dukascopy-cache',
    retryOnEmpty: false,
    failAfterRetryCount: false,
    retryCount: 3,
  });

  const newBars = isIncremental
    ? (rawData || []).filter(bar => bar.timestamp > lastTsMs)
    : (rawData || []);

  if (newBars.length === 0) {
    return { appended: 0, lastTimestampMs: lastTsMs };
  }

  const csvRows = newBars.map(bar => {
    const dateStr = new Date(bar.timestamp).toISOString();
    const unixSec = Math.floor(bar.timestamp / 1000);
    return `${dateStr},${unixSec},${bar.open},${bar.high},${bar.low},${bar.close},${bar.volume || 0}`;
  }).join('\n');

  if (isIncremental) {
    fs.appendFileSync(filePath, '\n' + csvRows);
  } else {
    const csvHeader = 'date,timestamp,open,high,low,close,volume\n';
    fs.writeFileSync(filePath, csvHeader + csvRows);
  }

  const latestTs = newBars[newBars.length - 1].timestamp;
  return { appended: newBars.length, lastTimestampMs: latestTs };
}

export async function downloadAllToCSV() {
  const toDate = new Date();
  console.log(`\n🚀 Starting CSV sync from Dukascopy (up to ${toDate.toISOString()})...\n`);

  for (const instrument of INSTRUMENTS) {
    for (const timeframe of TIMEFRAMES) {
      const fileName = `${instrument}_${timeframe}.csv`;
      try {
        const res = await syncInstrumentToCSV(instrument, timeframe);
        if (res.appended > 0) {
          console.log(`✅ Appended ${res.appended.toLocaleString()} new rows to ${fileName} (latest: ${new Date(res.lastTimestampMs).toISOString()})`);
        } else {
          console.log(`✅ ${fileName} is already up to date (${res.lastTimestampMs ? new Date(res.lastTimestampMs).toISOString() : 'empty'})`);
        }
      } catch (err) {
        console.error(`❌ Error syncing ${instrument} [${timeframe}]:`, err.message);
      }
    }
  }

  console.log('\n🎉 Sync complete! All CSV files inside ./csv_exports/ are up to date.');
}

// Run from CLI if invoked directly
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('download_all_csv.js')) {
  const watchArg = process.argv.find(arg => arg.startsWith('--watch'));
  if (watchArg) {
    const intervalMinutes = Number(watchArg.split('=')[1]) || 5;
    console.log(`⏱️ Auto-sync mode enabled: syncing every ${intervalMinutes} minute(s). Press Ctrl+C to stop.`);
    await downloadAllToCSV();
    setInterval(downloadAllToCSV, intervalMinutes * 60 * 1000);
  } else {
    await downloadAllToCSV();
  }
}
