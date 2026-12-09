import { NextRequest } from 'next/server';
import { authDb, cleanName, toPublicUser } from '@/lib/server/auth';
import { fail, json, readJson, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Updates the signed-in user's profile (name). */
export async function PATCH(req: NextRequest) {
  const { user, error } = await requireUser(req);
  if (error) return error;
  const name = cleanName((await readJson(req)).name);
  if (!name) return fail('Please enter your name.');
  const { users } = await authDb();
  await users.updateOne({ _id: user._id }, { $set: { name, updatedAt: new Date() } });
  return json({ user: toPublicUser({ ...user, name }) });
}
