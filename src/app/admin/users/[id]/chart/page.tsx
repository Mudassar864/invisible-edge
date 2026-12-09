import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import TradingTerminal from '@/components/TradingTerminal';
import { isInstrumentId } from '@/config/instruments';
import { getCurrentUser, toPublicUser } from '@/lib/server/auth';
import { findTarget } from '@/lib/server/adminGuards';
import { loadUserState } from '@/lib/server/userData';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: "User's chart — Admin — Invisible Edge" };

/**
 * Admin view of a user's chart: their symbols, drawings, open positions with TP/SL and
 * closed trades, exactly as the user sees them. Read-only.
 */
export default async function AdminUserChartPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ symbol?: string }>;
}) {
  const me = await getCurrentUser();
  if (!me) redirect('/login');
  if (me.role !== 'admin') notFound();

  const { id } = await params;
  const { target } = await findTarget(id);
  if (!target) notFound();

  const { kv, trades } = await loadUserState(target._id);
  const view = { ...kv };
  // Open on a particular symbol, e.g. from a trade in the admin table
  const symbol = (await searchParams).symbol?.toLowerCase();
  if (symbol && isInstrumentId(symbol)) view.tv_selected_instrument = symbol;
  // Always show their trades on the chart here, whatever their own toggle says
  view.tv_show_trade_history = 'true';

  return (
    <TradingTerminal
      user={toPublicUser(me)}
      initialKv={view}
      initialTrades={trades}
      viewing={{ name: target.name, email: target.email, backHref: `/admin/users/${id}` }}
    />
  );
}
