import { NextRequest } from 'next/server';
import { KV_MAX_BYTES, KV_MAX_KEYS, saveUserKv, validKey } from '@/lib/server/userData';
import { fail, json, readJson, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Saves the terminal's settings for the signed-in user: selected symbol and timeframe,
 * drawings per symbol, tool styles, theme and the paper account.
 * Body: { set: { key: value }, del: [key] }
 */
export async function PUT(req: NextRequest) {
  const { user, error } = await requireUser(req);
  if (error) return error;
  const body = await readJson(req);
  const rawSet = body.set && typeof body.set === 'object' ? (body.set as Record<string, unknown>) : {};
  const rawDel = Array.isArray(body.del) ? body.del : [];

  const set: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawSet)) {
    if (!validKey(key) || typeof value !== 'string') return fail(`Invalid setting "${key}".`);
    if (value.length > KV_MAX_BYTES) return fail(`"${key}" is too large to save.`, 413);
    set[key] = value;
  }
  const del = rawDel.filter(validKey);
  if (Object.keys(set).length + del.length > KV_MAX_KEYS) return fail('Too many settings at once.');

  await saveUserKv(user._id, set, del);
  return json({ ok: true });
}
