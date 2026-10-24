/**
 * One-time / catch-up import of 1-minute history into MongoDB.
 *
 *   node scripts/import-history.ts               # all instruments
 *   node scripts/import-history.ts xauusd btcusd  # just these
 *   node scripts/import-history.ts --no-csv       # only top up from Dukascopy
 *
 * 1. Loads csv_exports/<inst>_m1.csv (skipped if the instrument already has data, unless --force)
 * 2. Tops up from the last stored minute to now from Dukascopy
 * Needs MONGODB_URI (read from .env.local).
 */
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { createRequire } from 'module';
import type { PackedBar } from '../src/lib/server/barCodec.ts';
import {
  closeHistoryDb,
  getHistoryDb,
  lastStoredMinute,
  storeMinuteBars,
  STORE_DECIMALS,
} from '../src/lib/server/historyStore.ts';

const require = createRequire(import.meta.url);
const { getHistoricalRates } = require('dukascopy-node');

const ROOT = path.resolve(import.meta.dirname, '..');
for (const line of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
}

// Dukascopy's CDN rejects requests without browser-like headers
const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://www.dukascopy.com',
  Referer: 'https://www.dukascopy.com/',
};
const originalFetch = globalThis.fetch;
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!/dukascopy\.com/.test(url)) return originalFetch(input, init);
  const headers = new Headers(BROWSER_HEADERS);
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  return originalFetch(input, { ...init, headers });
};

const args = process.argv.slice(2);
const force = args.includes('--force');
const noCsv = args.includes('--no-csv');
const picked = args.filter(a => !a.startsWith('--'));
const instruments = picked.length ? picked : Object.keys(STORE_DECIMALS);
const DAY = 86400;

async function importCsv(inst: string): Promise<void> {
  const file = path.join(ROOT, 'csv_exports', `${inst}_m1.csv`);
  if (!fs.existsSync(file)) {
    console.log(`  no CSV for ${inst}, skipping CSV import`);
    return;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const rl = readline.createInterface({ input: fs.createReadStream(file) });
  let chunk: PackedBar[] = [];
  let chunkDay = -1;
  let daysInChunk = 0;
  let total = 0;
  const flush = async () => {
    if (!chunk.length) return;
    await storeMinuteBars(inst, chunk, nowSec, { fresh: true });
    total += chunk.length;
    process.stdout.write(`\r  ${inst}: ${total.toLocaleString()} bars imported from CSV`);
    chunk = [];
    daysInChunk = 0;
  };
  for await (const line of rl) {
    if (!line || line.startsWith('date')) continue;
    const p = line.split(',');
    const time = Number(p[1]);
    if (!Number.isFinite(time)) continue;
    const day = Math.floor(time / DAY) * DAY;
    if (day !== chunkDay) {
      // Flush on whole-day boundaries so every day document is written complete
      if (daysInChunk >= 20) await flush();
      chunkDay = day;
      daysInChunk++;
    }
    chunk.push({ time, open: +p[2], high: +p[3], low: +p[4], close: +p[5], volume: +p[6] || 0 });
  }
  await flush();
  process.stdout.write('\n');
}

async function fetchMinutes(inst: string, fromSec: number, toSec: number): Promise<PackedBar[]> {
  const raw = (await getHistoricalRates({
    instrument: inst,
    dates: { from: new Date(fromSec * 1000), to: new Date(toSec * 1000) },
    timeframe: 'm1',
    format: 'json',
    priceType: 'bid',
    volumes: true,
    ignoreFlats: true,
    batchSize: 5,
    pauseBetweenBatchesMs: 200,
    useCache: true,
    cacheFolderPath: path.join(ROOT, '.dukascopy-cache'),
    retryCount: 3,
    failAfterRetryCount: false,
  })) as Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume?: number }>;
  return (raw || [])
    .filter(b => Number.isFinite(b.timestamp) && Number.isFinite(b.close))
    .map(b => ({
      time: Math.floor(b.timestamp / 1000),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: Number((b.volume || 0).toFixed(5)),
    }));
}

async function topUp(inst: string): Promise<void> {
  const last = await lastStoredMinute(inst);
  let from = last != null ? last + 60 : Date.UTC(2023, 0, 1) / 1000;
  const nowSec = Math.floor(Date.now() / 1000);
  const until = Math.floor(nowSec / 60) * 60; // only finished minutes
  let added = 0;
  while (from < until) {
    const to = Math.min(until, from + 3 * DAY);
    const bars = (await fetchMinutes(inst, from, to)).filter(b => b.time >= from && b.time + 60 <= until);
    if (bars.length) {
      await storeMinuteBars(inst, bars, Math.floor(Date.now() / 1000));
      added += bars.length;
    }
    process.stdout.write(`\r  ${inst}: topped up to ${new Date(to * 1000).toISOString().slice(0, 16)} (+${added} bars)`);
    from = to;
  }
  process.stdout.write('\n');
}

const t0 = Date.now();
const db = await getHistoryDb();
for (const inst of instruments) {
  console.log(`\n${inst}`);
  const existing = await db.collection('bars_m1').countDocuments({ inst }, { limit: 1 });
  if (!noCsv && (force || !existing)) await importCsv(inst);
  else if (!noCsv) console.log('  already has data, skipping CSV (use --force to re-import)');
  try {
    await topUp(inst);
  } catch (err) {
    console.log(`\n  top-up failed for ${inst}: ${(err as Error).message} (re-run later)`);
  }
}
const stats = await db.stats();
const m1 = await db.collection('bars_m1').estimatedDocumentCount();
const h1 = await db.collection('bars_h1').estimatedDocumentCount();
console.log(
  `\nDone in ${((Date.now() - t0) / 60000).toFixed(1)} min. day docs: ${m1}, month docs: ${h1}, ` +
    `data ${(stats.dataSize / 1048576).toFixed(1)} MB, storage ${(stats.storageSize / 1048576).toFixed(1)} MB, ` +
    `indexes ${(stats.indexSize / 1048576).toFixed(1)} MB`
);
await closeHistoryDb();
