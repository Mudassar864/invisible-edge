import { NextRequest, NextResponse } from 'next/server';
import { isInstrumentId, isTimeframeId } from '@/config/instruments';
import { getCandlesWithOptionalSync } from '@/lib/server/liveHub';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
    const data = await getCandlesWithOptionalSync(
      instrument,
      timeframe,
      limit,
      before == null && around == null,
      before,
      around
    );
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error(`[api/candles] ${instrument} ${timeframe}:`, err);
    const message = (err as Error).message || 'Failed to load candles';
    const status = /not found/i.test(message) ? 404 : 500;
    return NextResponse.json(
      { error: status === 404 ? message : 'Failed to load candles' },
      { status }
    );
  }
}
