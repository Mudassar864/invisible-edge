import { NextRequest, NextResponse } from 'next/server';
import { isInstrumentId, isTimeframeId } from '@/config/instruments';
import { getCandleWindow } from '@/lib/server/dukascopy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Deep history requests can fan out into many upstream downloads
export const maxDuration = 60;

const SETTLED_AFTER_SEC = 2 * 86_400;

function parseTime(value: string | null): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const instrument = (searchParams.get('instrument') || 'xauusd').toLowerCase();
  const timeframe = (searchParams.get('timeframe') || 'm1').toLowerCase();
  if (!isInstrumentId(instrument)) {
    return NextResponse.json({ error: `Unknown instrument "${instrument}"` }, { status: 400 });
  }
  if (!isTimeframeId(timeframe)) {
    return NextResponse.json({ error: `Unsupported timeframe "${timeframe}"` }, { status: 400 });
  }

  let limit = Number(searchParams.get('limit') || 300);
  if (!Number.isFinite(limit) || limit <= 0) limit = 300;
  limit = Math.min(5000, Math.floor(limit));
  const before = parseTime(searchParams.get('before'));
  const around = parseTime(searchParams.get('around'));

  try {
    const data = await getCandleWindow(instrument, timeframe, { before, around, limit });
    // Windows that end well in the past never change, so the CDN can keep them for a long time
    const nowSec = Date.now() / 1000;
    const anchor = before ?? around;
    const settled = anchor != null && nowSec - anchor > SETTLED_AFTER_SEC;
    const cacheControl = settled
      ? 'public, s-maxage=86400, stale-while-revalidate=604800'
      : 'public, s-maxage=15, stale-while-revalidate=60';
    return NextResponse.json(data, { headers: { 'Cache-Control': cacheControl } });
  } catch (err) {
    console.error(`[api/candles] ${instrument} ${timeframe}:`, err);
    return NextResponse.json(
      { error: 'Failed to load candles from the data provider' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
