import fs from 'fs';
import { Candle, TimeframeId } from '@/types/trading';
import { fetchLiveTicks, getCsvPath, getLastTimestampMs, syncInstrumentToCSV } from './dukascopy';
import { getCandleWindow } from './candleWindow';

export interface LiveSubscriber {
  timeframe: TimeframeId;
  bucketSec: number;
  activeCandle: Candle | null;
  send: (payload: unknown) => void;
}

interface LiveHub {
  instrument: string;
  subscribers: Set<LiveSubscriber>;
  activeM1: Candle | null;
  lastTickMs: number;
  timer: ReturnType<typeof setInterval> | null;
  polling: boolean;
}

const g = globalThis as unknown as { __liveHubsV2?: Map<string, Promise<LiveHub>> };
const liveHubs = g.__liveHubsV2 || (g.__liveHubsV2 = new Map());

export async function getCandlesWithOptionalSync(
  instrument: string,
  timeframe: TimeframeId,
  limit: number,
  syncFirst = false,
  before: number | null = null,
  around: number | null = null
) {
  if (syncFirst && before == null && around == null) {
    try {
      const csvPath = getCsvPath(instrument);
      const lastMs = getLastTimestampMs(csvPath);
      if (lastMs == null || Date.now() - lastMs > 90_000) {
        await syncInstrumentToCSV(instrument, 'm1');
      }
    } catch (e) {
      console.error(`Warning: incremental sync failed for ${instrument}:`, (e as Error).message);
    }
  }
  return getCandleWindow(instrument, timeframe, { before, around, limit });
}

function formatM1Row(candle: Candle): string {
  const dateStr = new Date(candle.time * 1000).toISOString();
  const volume = Number(candle.volume.toFixed(5));
  return `${dateStr},${candle.time},${candle.open},${candle.high},${candle.low},${candle.close},${volume}`;
}

function replaceLastLine(filePath: string, line: string): void {
  const fd = fs.openSync(filePath, 'r+');
  try {
    const stat = fs.fstatSync(fd);
    const readSize = Math.min(8192, stat.size);
    const buffer = Buffer.alloc(readSize);
    fs.readSync(fd, buffer, 0, readSize, stat.size - readSize);
    const text = buffer.toString('utf8');
    const trimmed = text.replace(/\n+$/, '');
    const lastNl = trimmed.lastIndexOf('\n');
    const startInBuffer = lastNl === -1 ? 0 : lastNl + 1;
    const start =
      stat.size -
      Buffer.byteLength(text, 'utf8') +
      Buffer.byteLength(text.slice(0, startInBuffer), 'utf8');
    fs.ftruncateSync(fd, start);
    fs.writeSync(fd, `${line}\n`, start);
  } finally {
    fs.closeSync(fd);
  }
}

function upsertClosedM1(instrument: string, candle: Candle): void {
  const csvPath = getCsvPath(instrument);
  if (!fs.existsSync(csvPath)) return;
  const lastMs = getLastTimestampMs(csvPath);
  const candleMs = candle.time * 1000;
  if (lastMs != null && candleMs < lastMs) return;

  const row = formatM1Row(candle);
  if (lastMs != null && candleMs === lastMs) {
    replaceLastLine(csvPath, row);
  } else {
    const stat = fs.statSync(csvPath);
    let prefix = '';
    if (stat.size > 0) {
      const fd = fs.openSync(csvPath, 'r');
      try {
        const tail = Buffer.alloc(1);
        fs.readSync(fd, tail, 0, 1, stat.size - 1);
        if (tail[0] !== 10) prefix = '\n';
      } finally {
        fs.closeSync(fd);
      }
    }
    fs.appendFileSync(csvPath, `${prefix}${row}\n`);
  }
}

function applyTickToCandle(
  candle: Candle | null,
  bucket: number,
  price: number,
  vol: number
): Candle {
  if (!candle || bucket > candle.time) {
    return {
      time: bucket,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: vol,
    };
  }
  if (bucket === candle.time) {
    if (price > candle.high) candle.high = price;
    if (price < candle.low) candle.low = price;
    candle.close = price;
    candle.volume = Number((candle.volume + vol).toFixed(5));
  }
  return candle;
}

async function loadActiveM1(instrument: string): Promise<Candle | null> {
  try {
    const initialM1 = await getCandlesWithOptionalSync(instrument, 'm1', 1, false);
    return initialM1.candles[0] ? { ...initialM1.candles[0] } : null;
  } catch {
    // No CSV yet: the live feed will build the first candle from ticks
    return null;
  }
}

function getOrCreateHub(instrument: string): Promise<LiveHub> {
  const existing = liveHubs.get(instrument);
  if (existing) return existing;
  // Store the promise (not the hub) so concurrent callers share one hub + one poll timer
  const created = (async (): Promise<LiveHub> => ({
    instrument,
    subscribers: new Set(),
    activeM1: await loadActiveM1(instrument),
    lastTickMs: Date.now(),
    timer: null,
    polling: false,
  }))();
  liveHubs.set(instrument, created);
  created.catch(() => liveHubs.delete(instrument));
  return created;
}

/**
 * Registers a subscriber on the instrument's hub, starting the 1s poll loop if it was idle.
 */
export async function addSubscriber(instrument: string, sub: LiveSubscriber): Promise<void> {
  const hub = await getOrCreateHub(instrument);
  if (sub.timeframe === 'm1') sub.activeCandle = hub.activeM1;
  hub.subscribers.add(sub);
  if (!hub.timer) {
    if (hub.subscribers.size === 1 && Date.now() - hub.lastTickMs > 60_000) {
      // Hub was idle: resume from the latest stored bar rather than replaying a long gap
      hub.activeM1 = (await loadActiveM1(instrument)) ?? hub.activeM1;
      hub.lastTickMs = Date.now();
      if (sub.timeframe === 'm1') sub.activeCandle = hub.activeM1;
    }
    if (!hub.timer && hub.subscribers.size > 0) {
      hub.timer = setInterval(() => pollHub(hub), 1000);
      pollHub(hub);
    }
  }
}

export function removeSubscriber(instrument: string, sub: LiveSubscriber): void {
  const pending = liveHubs.get(instrument);
  if (!pending) return;
  pending
    .then((hub: LiveHub) => {
      hub.subscribers.delete(sub);
      if (hub.subscribers.size === 0 && hub.timer) {
        clearInterval(hub.timer);
        hub.timer = null;
      }
    })
    .catch(() => {});
}

async function pollHub(hub: LiveHub): Promise<void> {
  const { instrument } = hub;
  if (hub.polling || hub.subscribers.size === 0) return;
  hub.polling = true;
  try {
    const ticks = await fetchLiveTicks(instrument, hub.lastTickMs);
    const newTicks = ticks.filter(t => t.timestamp > hub.lastTickMs);

    for (const tick of newTicks) {
      hub.lastTickMs = tick.timestamp;
      const tickSec = Math.floor(tick.timestamp / 1000);
      const price = tick.bid;
      const vol = tick.bidVolume;
      const m1Bucket = Math.floor(tickSec / 60) * 60;

      if (hub.activeM1 && m1Bucket > hub.activeM1.time) {
        try {
          upsertClosedM1(instrument, hub.activeM1);
        } catch (err) {
          console.error(`[liveHub] failed to persist M1 bar for ${instrument}:`, (err as Error).message);
        }
        hub.activeM1 = {
          time: m1Bucket,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: vol,
        };
      } else {
        hub.activeM1 = applyTickToCandle(hub.activeM1, m1Bucket, price, vol);
      }

      for (const sub of hub.subscribers) {
        const tfBucket = Math.floor(tickSec / sub.bucketSec) * sub.bucketSec;
        if (sub.timeframe === 'm1') {
          sub.activeCandle = hub.activeM1;
        } else if (!sub.activeCandle || tfBucket > sub.activeCandle.time) {
          sub.activeCandle = {
            time: tfBucket,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: vol,
          };
        } else {
          sub.activeCandle = applyTickToCandle(sub.activeCandle, tfBucket, price, vol);
        }
      }
    }

    const latestTick = newTicks.length > 0 ? newTicks[newTicks.length - 1] : null;
    for (const sub of hub.subscribers) {
      const payload = latestTick
        ? {
            type: 'tick',
            instrument,
            timeframe: sub.timeframe,
            tick: latestTick,
            ticksCount: newTicks.length,
            candle: sub.activeCandle,
            serverTime: Date.now(),
          }
        : {
            type: 'heartbeat',
            instrument,
            timeframe: sub.timeframe,
            candle: sub.activeCandle,
            serverTime: Date.now(),
          };
      sub.send(payload);
    }
  } catch (err) {
    console.error(`[liveHub] poll failed for ${instrument}:`, (err as Error).message);
    for (const sub of hub.subscribers) {
      sub.send({ type: 'error', message: 'Live feed temporarily unavailable' });
    }
  } finally {
    hub.polling = false;
  }
}
