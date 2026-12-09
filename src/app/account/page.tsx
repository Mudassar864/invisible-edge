import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import AccountSettings from '@/components/auth/AccountSettings';
import { getCurrentUser, toPublicUser } from '@/lib/server/auth';
import { userTrades } from '@/lib/server/userData';
import { journalStats } from '@/lib/tradeJournal';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Account — Invisible Edge' };

export default async function AccountPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const stats = journalStats(await userTrades(user._id));
  return (
    <AccountSettings
      user={toPublicUser(user)}
      memberSince={user.createdAt.toISOString()}
      stats={{ count: stats.count, winRate: stats.winRate, net: stats.net }}
    />
  );
}
