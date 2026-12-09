import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import AdminUsers, { AdminUserRow } from '@/components/admin/AdminUsers';
import { authDb, getCurrentUser, toPublicUser } from '@/lib/server/auth';
import { paperAccounts, tradeSummaries } from '@/lib/server/userData';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Admin — Invisible Edge' };

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me) redirect('/login');
  if (me.role !== 'admin') notFound();

  const { users } = await authDb();
  const [list, summaries, papers] = await Promise.all([
    users.find({}, { projection: { passwordHash: 0 } }).sort({ createdAt: -1 }).toArray(),
    tradeSummaries(),
    paperAccounts(),
  ]);

  const rows: AdminUserRow[] = list.map(u => {
    const id = u._id.toHexString();
    const s = summaries.get(id);
    const paper = papers.get(id);
    return {
      id,
      name: u.name,
      email: u.email,
      role: u.role,
      disabled: u.disabled,
      createdAt: u.createdAt.toISOString(),
      lastSeenAt: (u.lastSeenAt ?? u.lastLoginAt)?.toISOString() ?? null,
      trades: s?.count ?? 0,
      winRate: s && s.count ? (s.wins / s.count) * 100 : 0,
      net: s?.net ?? 0,
      lastTradeAt: s?.lastTradeAt ?? null,
      balance: typeof paper?.balance === 'number' ? paper.balance : null,
      openPositions: Array.isArray(paper?.positions) ? paper.positions.length : 0,
    };
  });

  return <AdminUsers me={toPublicUser(me)} rows={rows} />;
}
