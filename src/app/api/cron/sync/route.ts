import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { INSTRUMENT_LIST } from '@/config/instruments';
import { syncRecent } from '@/lib/server/history';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`; nothing else may trigger this. */
function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get('authorization') || '';
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Daily catch-up: saves every finished minute since the newest stored bar, for all
 * instruments, so the database stays complete even when nobody is using the app.
 */
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const results = await Promise.allSettled(
    INSTRUMENT_LIST.map(async ({ id }) => ({ id, added: await syncRecent(id, 3) }))
  );
  const summary = results.map((r, i) =>
    r.status === 'fulfilled'
      ? r.value
      : { id: INSTRUMENT_LIST[i].id, error: (r.reason as Error)?.message || 'failed' }
  );
  return NextResponse.json({ ok: true, at: new Date().toISOString(), summary });
}
