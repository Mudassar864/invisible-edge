import { NextRequest } from 'next/server';
import { destroyAllSessions } from '@/lib/server/auth';
import { json, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Signs the user out on every other device. */
export async function DELETE(req: NextRequest) {
  const { user, error } = await requireUser(req);
  if (error) return error;
  await destroyAllSessions(user._id, true);
  return json({ ok: true });
}
