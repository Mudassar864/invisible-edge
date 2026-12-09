import { NextRequest } from 'next/server';
import { authDb, cleanName, destroyAllSessions } from '@/lib/server/auth';
import { findTarget, isLastAdmin } from '@/lib/server/adminGuards';
import { deleteUserData } from '@/lib/server/userData';
import { fail, json, readJson, requireUser } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Changes a user's name, role or disabled status. Body: { name?, role?, disabled? } */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { user: admin, error } = await requireUser(req, 'admin');
  if (error) return error;
  const { target, error: notFound, status } = await findTarget((await params).id);
  if (!target) return fail(notFound!, status);

  const body = await readJson(req);
  const set: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return fail('Enter a name.');
    set.name = name;
  }
  if (body.role !== undefined) {
    if (body.role !== 'admin' && body.role !== 'user') return fail('Unknown role.');
    if (body.role === 'user' && (await isLastAdmin(target))) {
      return fail('This is the only admin. Make someone else an admin first.', 409);
    }
    set.role = body.role;
  }
  if (body.disabled !== undefined) {
    if (typeof body.disabled !== 'boolean') return fail('Invalid status.');
    if (body.disabled && target._id.equals(admin._id)) return fail("You can't disable your own account.", 409);
    if (body.disabled && (await isLastAdmin(target))) {
      return fail('This is the only admin. Make someone else an admin first.', 409);
    }
    set.disabled = body.disabled;
  }
  if (!Object.keys(set).length) return fail('Nothing to change.');

  const { users } = await authDb();
  await users.updateOne({ _id: target._id }, { $set: { ...set, updatedAt: new Date() } });
  if (set.disabled === true) await destroyAllSessions(target._id);
  return json({ ok: true });
}

/** Permanently deletes a user, their sessions, settings and trades. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const { user: admin, error } = await requireUser(req, 'admin');
  if (error) return error;
  const { target, error: notFound, status } = await findTarget((await params).id);
  if (!target) return fail(notFound!, status);
  if (target._id.equals(admin._id)) return fail("You can't delete your own account here.", 409);
  if (await isLastAdmin(target)) return fail('This is the only admin. Make someone else an admin first.', 409);

  const { users } = await authDb();
  await destroyAllSessions(target._id);
  await deleteUserData(target._id);
  await users.deleteOne({ _id: target._id });
  return json({ ok: true });
}
