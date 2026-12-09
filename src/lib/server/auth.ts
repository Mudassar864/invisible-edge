import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies, headers } from 'next/headers';
import { Collection, Db, ObjectId } from 'mongodb';
import { getAppDb } from './historyStore';

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
  opts: { N: number; r: number; p: number; maxmem: number }
) => Promise<Buffer>;

export const SESSION_COOKIE = 'ie_session';
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export type Role = 'user' | 'admin';

export interface UserDoc {
  _id: ObjectId;
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
  disabled: boolean;
  /** Set when an admin resets the password; the user is asked to pick a new one */
  mustChangePassword?: boolean;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt?: Date;
  lastSeenAt?: Date;
}

interface SessionDoc {
  _id: string; // sha256 of the cookie token
  userId: ObjectId;
  createdAt: Date;
  expiresAt: Date;
  ip?: string;
  userAgent?: string;
}

interface AttemptDoc {
  _id: string; // "<email>|<ip>"
  count: number;
  expiresAt: Date;
}

/** What the browser is allowed to know about a user */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
}

export function toPublicUser(u: UserDoc): PublicUser {
  return {
    id: u._id.toHexString(),
    email: u.email,
    name: u.name,
    role: u.role,
    mustChangePassword: !!u.mustChangePassword,
  };
}

const g = globalThis as unknown as { __authIndexes?: Promise<unknown> };

export async function authDb(): Promise<{
  db: Db;
  users: Collection<UserDoc>;
  sessions: Collection<SessionDoc>;
  attempts: Collection<AttemptDoc>;
}> {
  const db = await getAppDb();
  const users = db.collection<UserDoc>('users');
  const sessions = db.collection<SessionDoc>('sessions');
  const attempts = db.collection<AttemptDoc>('login_attempts');
  if (!g.__authIndexes) {
    g.__authIndexes = Promise.all([
      users.createIndex({ email: 1 }, { unique: true }),
      sessions.createIndex({ userId: 1 }),
      sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      attempts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      db.collection('user_kv').createIndex({ userId: 1, key: 1 }, { unique: true }),
      db.collection('trades').createIndex({ userId: 1, closeTime: -1 }),
      db.collection('trades').createIndex({ userId: 1, id: 1 }, { unique: true }),
    ]).catch(err => {
      g.__authIndexes = undefined;
      console.error('[auth] index setup failed', err);
    });
  }
  await g.__authIndexes;
  return { db, users, sessions, attempts };
}

// ---------- validation ----------

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > 80) return null;
  return name;
}

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string') return 'Password is required.';
  if (pw.length < 8) return 'Password must be at least 8 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers.';
  return null;
}

// ---------- passwords ----------

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A readable temporary password for admin resets, e.g. "k7Qm-2xPa-9TzR" */
export function temporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += alphabet[bytes[i] % alphabet.length];
    if (i === 3 || i === 7) out += '-';
  }
  return /[0-9]/.test(out) ? out : out.slice(0, -1) + '7';
}

// ---------- brute-force protection ----------

const MAX_ATTEMPTS = 8;
const LOCK_MINUTES = 15;

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get('x-forwarded-for')?.split(',')[0] || h.get('x-real-ip') || 'unknown').trim();
}

export async function loginLocked(email: string): Promise<boolean> {
  const { attempts } = await authDb();
  const doc = await attempts.findOne({ _id: `${email}|${await clientIp()}` });
  return !!doc && doc.count >= MAX_ATTEMPTS && doc.expiresAt > new Date();
}

export async function recordFailedLogin(email: string): Promise<void> {
  const { attempts } = await authDb();
  await attempts.updateOne(
    { _id: `${email}|${await clientIp()}` },
    { $inc: { count: 1 }, $set: { expiresAt: new Date(Date.now() + LOCK_MINUTES * 60_000) } },
    { upsert: true }
  );
}

export async function clearFailedLogins(email: string): Promise<void> {
  const { attempts } = await authDb();
  await attempts.deleteOne({ _id: `${email}|${await clientIp()}` });
}

// ---------- sessions ----------

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createSession(userId: ObjectId): Promise<void> {
  const { sessions } = await authDb();
  const token = randomBytes(32).toString('base64url');
  const h = await headers();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await sessions.insertOne({
    _id: sha256(token),
    userId,
    createdAt: new Date(),
    expiresAt,
    ip: await clientIp(),
    userAgent: h.get('user-agent')?.slice(0, 300) || undefined,
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const { sessions } = await authDb();
    await sessions.deleteOne({ _id: sha256(token) });
  }
  jar.delete(SESSION_COOKIE);
}

export async function destroyAllSessions(userId: ObjectId, exceptCurrent = false): Promise<void> {
  const { sessions } = await authDb();
  const filter: Record<string, unknown> = { userId };
  if (exceptCurrent) {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (token) filter._id = { $ne: sha256(token) };
  }
  await sessions.deleteMany(filter);
}

/** The signed-in user, or null. Disabled users count as signed out. */
export async function getCurrentUser(): Promise<UserDoc | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { users, sessions } = await authDb();
    const session = await sessions.findOne({ _id: sha256(token) });
    if (!session || session.expiresAt <= new Date()) return null;
    const user = await users.findOne({ _id: session.userId });
    if (!user || user.disabled) return null;
    // Track activity at most every 5 minutes
    if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > 300_000) {
      users.updateOne({ _id: user._id }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
    }
    return user;
  } catch (err) {
    console.error('[auth] session lookup failed', err);
    return null;
  }
}

/** Emails in ADMIN_EMAILS always get the admin role. */
export function isConfiguredAdmin(email: string): boolean {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email);
}

export async function adminExists(): Promise<boolean> {
  const { users } = await authDb();
  return !!(await users.findOne({ role: 'admin', disabled: false }, { projection: { _id: 1 } }));
}
