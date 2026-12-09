import { NextRequest } from 'next/server';
import { ObjectId } from 'mongodb';
import {
  adminExists,
  authDb,
  cleanName,
  createSession,
  hashPassword,
  isConfiguredAdmin,
  normalizeEmail,
  passwordProblem,
  toPublicUser,
} from '@/lib/server/auth';
import { crossSite, fail, json, readJson } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Creates an account. The very first account (no admin yet) becomes the admin. */
export async function POST(req: NextRequest) {
  if (crossSite(req)) return fail('Cross-site request blocked.', 403);
  const body = await readJson(req);
  const name = cleanName(body.name);
  const email = normalizeEmail(body.email);
  if (!name) return fail('Please enter your name.');
  if (!email) return fail('Please enter a valid email address.');
  const pwError = passwordProblem(body.password);
  if (pwError) return fail(pwError);

  const { users } = await authDb();
  const role = !(await adminExists()) || isConfiguredAdmin(email) ? 'admin' : 'user';
  const now = new Date();
  const doc = {
    _id: new ObjectId(),
    email,
    name,
    passwordHash: await hashPassword(body.password as string),
    role,
    disabled: false,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
    lastSeenAt: now,
  } as const;
  try {
    await users.insertOne({ ...doc });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      return fail('An account with this email already exists. Sign in instead.', 409);
    }
    throw err;
  }
  await createSession(doc._id);
  return json({ user: toPublicUser({ ...doc }) }, 201);
}
