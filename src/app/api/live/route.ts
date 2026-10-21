import { NextRequest, NextResponse } from 'next/server';
import { isInstrumentId } from '@/config/instruments';
import { fetchLiveTicks } from '@/lib/server/dukascopy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 15;

// Never replay more than this much tick history in one poll (e.g. after a sleeping tab wakes up)
const MAX_LOOKBACK_MS = 2 * 60_000;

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
  const sinceRaw = Number(searchParams.get('since'));
  const since =
    Number.isFinite(sinceRaw) && sinceRaw > now - MAX_LOOKBACK_MS ? sinceRaw : now - 30_000;

  try {
    const ticks = await fetchLiveTicks(instrument, since);
    return NextResponse.json(
      { instrument, ticks, serverTime: Date.now() },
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
