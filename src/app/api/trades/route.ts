import { NextRequest } from 'next/server';
import { clearTrades, saveTrades } from '@/lib/server/userData';
import { json, readJson, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Records closed trades for the signed-in user. Body: { trades: JournalTrade[] } */
export async function POST(req: NextRequest) {
  const { user, error } = await requireUser(req);
  if (error) return error;
  const saved = await saveTrades(user._id, (await readJson(req)).trades);
  return json({ saved });
}

/** Clears the signed-in user's trade history. */
export async function DELETE(req: NextRequest) {
  const { user, error } = await requireUser(req);
  if (error) return error;
  await clearTrades(user._id);
  return json({ ok: true });
}
