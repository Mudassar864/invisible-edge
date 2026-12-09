#!/usr/bin/env node
/**
 * Creates an admin account, or makes an existing account an admin.
 *
 *   npm run create-admin -- you@example.com "Your Name"
 *
 * A new account gets a temporary password (printed once) and must choose its own at first
 * sign-in. Reads MONGODB_URI and APP_DB_NAME from the environment or .env.local.
 */
import { randomBytes, scrypt as scryptCb } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { MongoClient, ObjectId } from 'mongodb';

const scrypt = promisify(scryptCb);

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
// Same files, same order of precedence as `next dev`
loadEnvFile('.env.development.local');
loadEnvFile('.env.local');

const [emailArg, ...nameParts] = process.argv.slice(2);
const email = (emailArg || '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run create-admin -- <email> "<full name>"');
  process.exit(1);
}
const name = nameParts.join(' ').trim() || email.split('@')[0];

if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is not set (in the environment or .env.local).');
  process.exit(1);
}

function temporaryPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += alphabet[bytes[i] % alphabet.length];
    if (i === 3 || i === 7) out += '-';
  }
  return /[0-9]/.test(out) ? out : out.slice(0, -1) + '7';
}

async function hashPassword(password) {
  const N = 16384, r = 8, p = 1;
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

const client = await new MongoClient(process.env.MONGODB_URI).connect();
try {
  const dbName = process.env.APP_DB_NAME?.trim();
  const db = dbName ? client.db(dbName) : client.db();
  const users = db.collection('users');
  await users.createIndex({ email: 1 }, { unique: true });

  const existing = await users.findOne({ email });
  if (existing) {
    await users.updateOne(
      { _id: existing._id },
      { $set: { role: 'admin', disabled: false, updatedAt: new Date() } }
    );
    console.log(`\n${email} is now an admin (database "${db.databaseName}"). Their password is unchanged.\n`);
  } else {
    const password = temporaryPassword();
    const now = new Date();
    await users.insertOne({
      _id: new ObjectId(),
      email,
      name,
      passwordHash: await hashPassword(password),
      role: 'admin',
      disabled: false,
      mustChangePassword: true,
      createdAt: now,
      updatedAt: now,
    });
    console.log(`\nAdmin created in database "${db.databaseName}".`);
    console.log(`  Email:              ${email}`);
    console.log(`  Temporary password: ${password}`);
    console.log('Sign in with it; you will be asked to choose your own password.\n');
  }
} finally {
  await client.close();
}
