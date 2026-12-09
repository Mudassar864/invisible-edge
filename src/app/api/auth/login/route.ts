import { NextRequest } from 'next/server';
import {
  authDb,
  clearFailedLogins,
  createSession,
  isConfiguredAdmin,
  loginLocked,
  normalizeEmail,
  recordFailedLogin,
  toPublicUser,
  verifyPassword,
} from '@/lib/server/auth';
import { crossSite, fail, json, readJson } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Compared against when the email is unknown, so both cases take the same time
const DUMMY_HASH =
  'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');

export async function POST(req: NextRequest) {
  if (crossSite(req)) return fail('Cross-site request blocked.', 403);
  const body = await readJson(req);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) return fail('Enter your email and password.');

  if (await loginLocked(email)) {
    return fail('Too many failed attempts. Try again in 15 minutes.', 429);
  }

  const { users } = await authDb();
  const user = await users.findOne({ email });
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    await recordFailedLogin(email);
    return fail('Incorrect email or password.', 401);
  }
  if (user.disabled) return fail('This account has been disabled. Contact the administrator.', 403);

  await clearFailedLogins(email);
  const role = isConfiguredAdmin(email) ? 'admin' : user.role;
  await users.updateOne(
    { _id: user._id },
    { $set: { lastLoginAt: new Date(), lastSeenAt: new Date(), role } }
  );
  await createSession(user._id);
  return json({ user: toPublicUser({ ...user, role }) });
}
