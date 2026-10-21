import fs from 'fs';
import readline from 'readline';
import path from 'path';

export const TIMEFRAME_SECONDS = {
  m1: 60,
  m3: 180,
  m5: 300,
  m15: 900,
  m30: 1800,
  h1: 3600,
  h2: 7200,
  h4: 14400,
  d1: 86400,
};

/**
 * Reconstructs higher-timeframe OHLCV candles from a 1-minute CSV file using streaming
 * (low memory footprint even on 1.9M+ row files).
 *
 * Usage from CLI:
 *   node resample_m1.js eurusd h1
 *   node resample_m1.js xauusd m15 --save
 */
export async function resampleFromM1(instrument, timeframe) {
  const bucketSec = TIMEFRAME_SECONDS[timeframe];
  if (!bucketSec) {
    throw new Error(`Unsupported timeframe "${timeframe}". Supported: ${Object.keys(TIMEFRAME_SECONDS).join(', ')}`);
  }

  const inputPath = path.join('./csv_exports', `${instrument}_m1.csv`);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Missing 1-minute source file: ${inputPath}`);
  }

  const fileStream = fs.createReadStream(inputPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

  const bars = [];
  let currentBar = null;
  let isHeader = true;
  let lastSourceTs = null;

  for await (const line of rl) {
    if (isHeader) {
      isHeader = false;
      continue;
    }
    if (!line) continue;

    const [, tsStr, openStr, highStr, lowStr, closeStr, volStr] = line.split(',');
    const ts = Number(tsStr);
    // Live writes used to append the same minute again with inflated volume.
    // Keep the first row so those duplicates are not summed into the candle.
    if (ts === lastSourceTs) continue;
    lastSourceTs = ts;
    const open = Number(openStr);
    const high = Number(highStr);
    const low = Number(lowStr);
    const close = Number(closeStr);
    const volume = Number(volStr);

    const bucketTimestamp = Math.floor(ts / bucketSec) * bucketSec;

    if (!currentBar || currentBar.timestamp !== bucketTimestamp) {
      if (currentBar) {
        currentBar.volume = Number(currentBar.volume.toFixed(4));
        bars.push(currentBar);
      }
      currentBar = {
        date: new Date(bucketTimestamp * 1000).toISOString(),
        timestamp: bucketTimestamp,
        open,
        high,
        low,
        close,
        volume,
      };
    } else {
      if (high > currentBar.high) currentBar.high = high;
      if (low < currentBar.low) currentBar.low = low;
      currentBar.close = close;
      currentBar.volume += volume;
    }
  }

  if (currentBar) {
    currentBar.volume = Number(currentBar.volume.toFixed(4));
    bars.push(currentBar);
  }

  return bars;
}

// Allow running directly from terminal: node resample_m1.js <instrument> <timeframe> [--save]
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('resample_m1.js')) {
  const [instrument = 'eurusd', timeframe = 'h1', flag] = process.argv.slice(2);
  resampleFromM1(instrument.toLowerCase(), timeframe.toLowerCase()).then(bars => {
    console.log(`✅ Reconstructed ${bars.length.toLocaleString()} [${timeframe}] candles from ${instrument}_m1.csv`);
    console.log('First candle:', bars[0]);
    console.log('Last candle: ', bars[bars.length - 1]);

    if (flag === '--save') {
      const outPath = path.join('./csv_exports', `${instrument}_${timeframe}.csv`);
      const header = 'date,timestamp,open,high,low,close,volume\n';
      const rows = bars.map(b => `${b.date},${b.timestamp},${b.open},${b.high},${b.low},${b.close},${b.volume}`).join('\n');
      fs.writeFileSync(outPath, header + rows);
      console.log(`💾 Saved to ${outPath}`);
    }
  });
}
