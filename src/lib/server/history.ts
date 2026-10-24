import { after } from 'next/server';
import { TIMEFRAME_SECONDS } from '@/config/instruments';
import { Candle, InstrumentId, TimeframeId } from '@/types/trading';
import { fetchMinuteRange } from './dukascopy';
import {
  acquireSyncLease,
  lastStoredMinute,
  readBarsBackward,
  readBarsRange,
  storeMinuteBars,
} from './historyStore';

const DAY = 86400;
// Minimum time between Dukascopy top-ups of one instrument (across all server instances)
const SYNC_INTERVAL_SEC = 90;
// How long a chart request waits for a top-up before answering from the database alone
const SYNC_WAIT_MS = 7000;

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

/**
 * Downloads the finished minutes between the newest stored bar and now from Dukascopy
 * and saves them, so the database keeps up with the market. At most one top-up per
 * instrument runs every SYNC_INTERVAL_SEC across all server instances.
 * Returns the number of bars added, or null when skipped.
 */
export async function syncRecent(instrument: InstrumentId, maxDays = 2): Promise<number | null> {
  if (!(await acquireSyncLease(instrument, SYNC_INTERVAL_SEC))) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const until = Math.floor(nowSec / 60) * 60; // only finished minutes
  const last = await lastStoredMinute(instrument);
  const from = last != null ? last + 60 : until - 3 * DAY;
  if (from >= until) return 0;
  // Large gaps are filled oldest-first a couple of days per call (the daily cron catches up)
  const to = Math.min(until, from + maxDays * DAY);
  const bars = await fetchMinuteRange(instrument, from, to);
  if (bars.length) await storeMinuteBars(instrument, bars, nowSec);
  return bars.length;
}

/** Starts a top-up; waits briefly for it, and lets it finish in the background otherwise. */
async function topUpIfStale(instrument: InstrumentId, dataEndSec: number | null): Promise<boolean> {
  const nowSec = Date.now() / 1000;
  if (dataEndSec != null && nowSec - dataEndSec < 120) return false;
  const job = syncRecent(instrument).catch(err => {
    console.error(`[history] top-up failed for ${instrument}:`, (err as Error).message);
    return null;
  });
  const result = await Promise.race([
    job,
    new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), SYNC_WAIT_MS)),
  ]);
  if (result === 'pending') {
    // Keep the serverless function alive until the top-up has been saved
    after(() => job.then(() => undefined));
    return false;
  }
  return typeof result === 'number' && result > 0;
}

/**
 * A window of candles for the chart, built from the bars stored in MongoDB:
 * minute bars for 1m–30m, hourly bars (plus the current hour's minutes) for 1H–1D.
 */
export async function getCandleWindow(
  instrument: InstrumentId,
  timeframe: TimeframeId,
  {
    before = null,
    around = null,
    limit = 300,
  }: { before?: number | null; around?: number | null; limit?: number } = {},
  allowTopUp = true
): Promise<{
  instrument: InstrumentId;
  timeframe: TimeframeId;
  returnedBars: number;
  hasMore: boolean;
  firstTime: number | null;
  lastTime: number | null;
  liveFrom: number | null;
  candles: Candle[];
}> {
  const bucketSec = TIMEFRAME_SECONDS[timeframe];
  const kind = bucketSec >= 3600 ? 'h1' : 'm1';
  const sourceSec = kind === 'h1' ? 3600 : 60;
  const perBar = Math.max(1, Math.round(bucketSec / sourceSec));
  const safeLimit = Math.min(5000, Math.max(1, limit));
  const nowSec = Math.floor(Date.now() / 1000);
  const isLatest = before == null && around == null;

  let endSec = before ?? nowSec + 60;
  if (around != null) {
    endSec = Math.min(nowSec + 60, around + Math.ceil(safeLimit * 0.4) * bucketSec * 1.5);
  }

  const need = safeLimit * perBar + perBar;
  const { bars, reachedStart } = await readBarsBackward(kind, instrument, endSec, need);

  let source: Candle[] = bars;
  let dataEndSec: number | null = bars.length ? bars[bars.length - 1].time + sourceSec : null;
  if (isLatest && kind === 'h1') {
    // Hourly documents hold finished hours only: add the current hour from minute bars
    const tailFrom = dataEndSec ?? nowSec - 2 * DAY;
    const tail = await readBarsRange('m1', instrument, tailFrom, nowSec + 60);
    if (tail.length) {
      source = bars.concat(tail);
      dataEndSec = tail[tail.length - 1].time + 60;
    }
  }

  if (isLatest && allowTopUp && (await topUpIfStale(instrument, dataEndSec))) {
    // Fresh minutes were just saved: answer with them included
    return getCandleWindow(instrument, timeframe, { before, around, limit }, false);
  }

  let candles = perBar > 1 || kind === 'h1' ? aggregate(source, bucketSec) : source;
  if (before != null) candles = candles.filter(bar => bar.time < before);
  // Drop a leading bucket that only has part of its source bars
  if (perBar > 1 && candles.length > 1 && source.length && source[0].time !== candles[0].time) {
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
    // Everything before this instant is in the candles; live ticks take over from here
    liveFrom: isLatest && dataEndSec != null ? dataEndSec * 1000 : null,
    candles,
  };
}
