import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import AdminUserDetail from '@/components/admin/AdminUserDetail';
import { getCurrentUser, toPublicUser } from '@/lib/server/auth';
import { findTarget } from '@/lib/server/adminGuards';
import { drawingSummaries, userPaper, userTrades } from '@/lib/server/userData';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'User — Admin — Invisible Edge' };

export default async function AdminUserPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) redirect('/login');
  if (me.role !== 'admin') notFound();

  const { target } = await findTarget((await params).id);
  if (!target) notFound();
  const [trades, paper, drawings] = await Promise.all([
    userTrades(target._id),
    userPaper(target._id),
    drawingSummaries(target._id),
  ]);

  return (
    <AdminUserDetail
      me={toPublicUser(me)}
      user={{
        ...toPublicUser(target),
        disabled: target.disabled,
        createdAt: target.createdAt.toISOString(),
        lastLoginAt: target.lastLoginAt?.toISOString() ?? null,
        lastSeenAt: target.lastSeenAt?.toISOString() ?? null,
      }}
      trades={trades}
      drawings={drawings}
      paper={
        paper
          ? {
              balance: paper.balance,
              initialBalance: paper.initialBalance ?? null,
              realizedPnl: paper.realizedPnl,
              accountId: paper.accountId ?? null,
              positions: paper.positions ?? [],
              orders: paper.orders ?? [],
            }
          : null
      }
    />
  );
}
