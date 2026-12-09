import { NextRequest } from 'next/server';
import {
  authDb,
  destroyAllSessions,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from '@/lib/server/auth';
import { fail, json, readJson, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Changes the password and signs out every other device. */
export async function POST(req: NextRequest) {
  const { user, error } = await requireUser(req);
  if (error) return error;
  const body = await readJson(req);
  const current = typeof body.current === 'string' ? body.current : '';
  if (!(await verifyPassword(current, user.passwordHash))) {
    return fail('Your current password is incorrect.', 400);
  }
  const pwError = passwordProblem(body.next);
  if (pwError) return fail(pwError);
  if (body.next === current) return fail('Choose a password different from the current one.');

  const { users } = await authDb();
  await users.updateOne(
    { _id: user._id },
    {
      $set: { passwordHash: await hashPassword(body.next as string), updatedAt: new Date() },
      $unset: { mustChangePassword: '' },
    }
  );
  await destroyAllSessions(user._id, true);
  return json({ ok: true });
}
