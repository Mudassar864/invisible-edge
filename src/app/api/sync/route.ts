import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { downloadAllToCSV } from '@/lib/server/dukascopy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

let isSyncing = false;

/**
 * Full re-sync of every instrument. Expensive, so in production it requires
 * `Authorization: Bearer <SYNC_TOKEN>`; without SYNC_TOKEN set it is disabled there.
 */
function isAuthorized(req: NextRequest): boolean {
  const token = process.env.SYNC_TOKEN;
  if (!token) return process.env.NODE_ENV !== 'production';
  const header = req.headers.get('authorization') || '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = Buffer.from(provided);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (isSyncing) {
    return NextResponse.json({ error: 'Sync already in progress' }, { status: 409 });
  }
  isSyncing = true;
  try {
    await downloadAllToCSV();
    return NextResponse.json({ ok: true, syncedAt: new Date().toISOString() });
  } catch (err) {
    console.error('[api/sync] failed:', err);
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  } finally {
    isSyncing = false;
  }
}
