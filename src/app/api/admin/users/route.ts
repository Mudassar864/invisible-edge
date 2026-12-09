import { NextRequest } from 'next/server';
import { ObjectId } from 'mongodb';
import {
  authDb,
  cleanName,
  hashPassword,
  normalizeEmail,
  temporaryPassword,
  toPublicUser,
} from '@/lib/server/auth';
import { fail, json, readJson, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Admin creates an account. Returns a one-time temporary password the admin passes on;
 * the user must choose their own at first sign-in.
 */
export async function POST(req: NextRequest) {
  const { error } = await requireUser(req, 'admin');
  if (error) return error;
  const body = await readJson(req);
  const name = cleanName(body.name);
  const email = normalizeEmail(body.email);
  if (!name) return fail('Enter a name.');
  if (!email) return fail('Enter a valid email address.');
  const role = body.role === 'admin' ? 'admin' : 'user';

  const password = temporaryPassword();
  const now = new Date();
  const doc = {
    _id: new ObjectId(),
    email,
    name,
    passwordHash: await hashPassword(password),
    role,
    disabled: false,
    mustChangePassword: true,
    createdAt: now,
    updatedAt: now,
  } as const;
  const { users } = await authDb();
  try {
    await users.insertOne({ ...doc });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return fail('A user with this email already exists.', 409);
    throw err;
  }
  return json({ user: toPublicUser({ ...doc }), password }, 201);
}
