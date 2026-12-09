import { NextRequest } from 'next/server';
import { authDb, destroyAllSessions, hashPassword, temporaryPassword } from '@/lib/server/auth';
import { findTarget } from '@/lib/server/adminGuards';
import { fail, json, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sets a new temporary password (returned once), signs the user out everywhere and
 * makes them choose their own password at next sign-in.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireUser(req, 'admin');
  if (error) return error;
  const { target, error: notFound, status } = await findTarget((await params).id);
  if (!target) return fail(notFound!, status);

  const password = temporaryPassword();
  const { users } = await authDb();
  await users.updateOne(
    { _id: target._id },
    {
      $set: {
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
        updatedAt: new Date(),
      },
    }
  );
  await destroyAllSessions(target._id);
  return json({ password });
}
