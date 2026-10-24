import { NextRequest, NextResponse } from 'next/server';
import { isInstrumentId } from '@/config/instruments';
import { fetchLiveTicks } from '@/lib/server/dukascopy';
import { scheduleTopUp } from '@/lib/server/history';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 15;

// Dukascopy's live feed rejects (HTTP 400) start times older than ~4 minutes,
// so never ask for more than this; the client reloads candles after longer gaps.
const MAX_LOOKBACK_MS = 150_000;

/**
 * Short-poll live feed (serverless friendly): returns every tick after `since` (ms).
 * The client builds the forming candle from these ticks.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const instrument = (searchParams.get('instrument') || 'xauusd').toLowerCase();
  if (!isInstrumentId(instrument)) {
    return NextResponse.json({ error: `Unknown instrument "${instrument}"` }, { status: 400 });
  }

  const now = Date.now();
  const sinceParam = searchParams.get('since');
  const sinceRaw = sinceParam == null ? NaN : Number(sinceParam);
  const earliest = now - MAX_LOOKBACK_MS;
  // `gap` tells the client that ticks before `since` were skipped and its candles need a reload
  const gap = Number.isFinite(sinceRaw) && sinceRaw < earliest;
  const since = Number.isFinite(sinceRaw) ? Math.max(sinceRaw, earliest) : now - 30_000;

  // While anyone is watching, keep saving finished minutes to the database (background, throttled)
  scheduleTopUp(instrument);

  try {
    const ticks = await fetchLiveTicks(instrument, since);
    return NextResponse.json(
      { instrument, ticks, gap, serverTime: Date.now() },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error(`[api/live] ${instrument}:`, (err as Error).message);
    return NextResponse.json(
      { error: 'Live feed temporarily unavailable' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
