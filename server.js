import http from 'http';
import fs from 'fs';
import path from 'path';
import { URL } from 'url';
import { instrumentMetaData } from 'dukascopy-node';
import { TIMEFRAME_SECONDS } from './resample_m1.js';
import { getCandleWindow } from './candle_window.js';
import { downloadAllToCSV, getLastTimestampMs, syncInstrumentToCSV } from './download_all_csv.js';

const PORT = 3000;

function getPriceScale(multiplier) {
  const [coefficient, exponentText = '0'] = multiplier.toString().toLowerCase().split('e');
  const decimalPlaces = coefficient.split('.')[1]?.length || 0;
  const exponent = Number(exponentText);
  return Math.max(0, decimalPlaces - exponent);
}

/**
 * Fetches and decodes raw sub-second ticks from Dukascopy's live endpoint since `fromMs`.
 */
async function fetchLiveTicks(instrument, fromMs) {
  const meta = instrumentMetaData[instrument];
  if (!meta) throw new Error(`Unknown instrument: ${instrument}`);

  const url = `https://jetta.dukascopy.com/v1/ticks/${meta.code}?from=${fromMs}`;
  const res = await fetch(url);
  if (!res.ok) return [];

  const data = await res.json();
  if (!data || !Array.isArray(data.times) || data.times.length === 0) {
    return [];
  }

  const scale = getPriceScale(data.multiplier);
  let timestamp = data.timestamp;
  let askUnits = Math.round(data.ask / data.multiplier);
  let bidUnits = Math.round(data.bid / data.multiplier);

  const ticks = [];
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

async function getCandles(instrument, timeframe, limit, syncFirst = false, before = null) {
  // Only the live edge is synced, and only the minutes missing since the last CSV row.
  // Historical pages are read from the local file for that window alone.
  if (syncFirst && before == null) {
    try {
      const csvPath = path.join('./csv_exports', `${instrument}_m1.csv`);
      const lastMs = getLastTimestampMs(csvPath);
      if (lastMs == null || Date.now() - lastMs > 90_000) {
        await syncInstrumentToCSV(instrument, 'm1');
      }
    } catch (e) {
      console.error(`Warning: incremental sync failed for ${instrument}:`, e.message);
    }
  }
  return getCandleWindow(instrument, timeframe, { before, limit });
}

function formatM1Row(candle) {
  const dateStr = new Date(candle.time * 1000).toISOString();
  const volume = Number(candle.volume.toFixed(5));
  return `${dateStr},${candle.time},${candle.open},${candle.high},${candle.low},${candle.close},${volume}`;
}

function replaceLastLine(filePath, line) {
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
    const start = stat.size - Buffer.byteLength(text, 'utf8') + Buffer.byteLength(text.slice(0, startInBuffer), 'utf8');
    fs.ftruncateSync(fd, start);
    fs.writeSync(fd, `${line}\n`, start);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Writes a finished 1-minute candle once.
 * If that minute is already the last CSV row (the still-open bar from sync), replace it
 * instead of appending a second copy.
 */
function upsertClosedM1(instrument, candle) {
  const csvPath = path.join('./csv_exports', `${instrument}_m1.csv`);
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

function applyTickToCandle(candle, bucket, price, vol) {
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

// One poller per instrument. Each browser tab used to poll and append on its own,
// which replayed the whole minute and wrote duplicate rows with doubled volume.
const liveHubs = new Map();

async function ensureLiveHub(instrument) {
  const existing = liveHubs.get(instrument);
  if (existing) return existing;

  const initialM1 = await getCandles(instrument, 'm1', 1, false);
  const hub = {
    instrument,
    subscribers: new Set(),
    activeM1: initialM1.candles[0] ? { ...initialM1.candles[0] } : null,
    // Start at "now" so ticks already baked into the CSV candle are not added again.
    lastTickMs: Date.now(),
    timer: null,
    polling: false,
  };
  liveHubs.set(instrument, hub);

  const poll = async () => {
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
          upsertClosedM1(instrument, hub.activeM1);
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
        sub.res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    } catch (err) {
      for (const sub of hub.subscribers) {
        sub.res.write(`data: ${JSON.stringify({ type: 'error', message: err.message })}\n\n`);
      }
    } finally {
      hub.polling = false;
    }
  };

  hub.timer = setInterval(poll, 1000);
  poll();
  return hub;
}

let isSyncing = false;

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);

    if (req.method === 'GET' && (parsedUrl.pathname === '/' || parsedUrl.pathname === '/index.html')) {
      const html = fs.readFileSync(path.join('./public', 'index.html'), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (req.method === 'GET' && parsedUrl.pathname === '/api/candles') {
      const instrument = (parsedUrl.searchParams.get('instrument') || 'xauusd').toLowerCase();
      const timeframe = (parsedUrl.searchParams.get('timeframe') || 'm1').toLowerCase();
      let limit = Number(parsedUrl.searchParams.get('limit') || 300);
      if (!Number.isFinite(limit) || limit <= 0) limit = 300;
      limit = Math.min(1500, Math.floor(limit));
      const beforeParam = parsedUrl.searchParams.get('before');
      const before = beforeParam ? Number(beforeParam) : null;

      const data = await getCandles(instrument, timeframe, limit, before == null, Number.isFinite(before) ? before : null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
      return;
    }

    // Real-time 1-second Server-Sent Events (SSE) tick & candle stream
    if (req.method === 'GET' && parsedUrl.pathname === '/api/live') {
      const instrument = (parsedUrl.searchParams.get('instrument') || 'xauusd').toLowerCase();
      const timeframe = (parsedUrl.searchParams.get('timeframe') || 'm1').toLowerCase();
      const bucketSec = TIMEFRAME_SECONDS[timeframe] || 60;

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
      });

      const hub = await ensureLiveHub(instrument);
      const initial = await getCandles(instrument, timeframe, 1, false);
      const sub = {
        res,
        timeframe,
        bucketSec,
        activeCandle: timeframe === 'm1'
          ? hub.activeM1
          : (initial.candles[0] ? { ...initial.candles[0] } : null),
      };
      hub.subscribers.add(sub);

      req.on('close', () => {
        hub.subscribers.delete(sub);
        if (hub.subscribers.size === 0) {
          clearInterval(hub.timer);
          liveHubs.delete(instrument);
        }
      });
      return;
    }

    if (req.method === 'POST' && parsedUrl.pathname === '/api/sync') {
      if (isSyncing) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Sync already in progress' }));
        return;
      }
      isSyncing = true;
      try {
        await downloadAllToCSV();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, syncedAt: new Date().toISOString() }));
      } finally {
        isSyncing = false;
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  } catch (err) {
    console.error('Server error:', err);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, () => {
  console.log(`📊 TradingView Lightweight Charts (Real-Time 1s Stream) running at: http://localhost:${PORT}`);
});
