import { ObjectId } from 'mongodb';
import { UserDoc, authDb } from './auth';

export function parseUserId(id: string): ObjectId | null {
  return ObjectId.isValid(id) && /^[0-9a-f]{24}$/i.test(id) ? new ObjectId(id) : null;
}

/** The target user, or why the admin can't act on them. */
export async function findTarget(id: string): Promise<{ target?: UserDoc; error?: string; status?: number }> {
  const _id = parseUserId(id);
  if (!_id) return { error: 'User not found.', status: 404 };
  const { users } = await authDb();
  const target = await users.findOne({ _id });
  if (!target) return { error: 'User not found.', status: 404 };
  return { target };
}

/** True when removing this admin (demote, disable, delete) would leave no active admin. */
export async function isLastAdmin(target: UserDoc): Promise<boolean> {
  if (target.role !== 'admin' || target.disabled) return false;
  const { users } = await authDb();
  const others = await users.countDocuments({ role: 'admin', disabled: false, _id: { $ne: target._id } });
  return others === 0;
}
