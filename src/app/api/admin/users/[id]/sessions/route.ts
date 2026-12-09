import { NextRequest } from 'next/server';
import { destroyAllSessions } from '@/lib/server/auth';
import { findTarget } from '@/lib/server/adminGuards';
import { fail, json, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Signs a user out on every device. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireUser(req, 'admin');
  if (error) return error;
  const { target, error: notFound, status } = await findTarget((await params).id);
  if (!target) return fail(notFound!, status);
  await destroyAllSessions(target._id);
  return json({ ok: true });
}
