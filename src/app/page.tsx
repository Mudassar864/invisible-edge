import { redirect } from 'next/navigation';
import TradingTerminal from '@/components/TradingTerminal';
import { getCurrentUser, toPublicUser } from '@/lib/server/auth';
import { loadUserState } from '@/lib/server/userData';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  if (user.mustChangePassword) redirect('/account?setPassword=1');
  const { kv, trades } = await loadUserState(user._id);
  return <TradingTerminal user={toPublicUser(user)} initialKv={kv} initialTrades={trades} />;
}
