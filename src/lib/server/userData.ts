import { ObjectId } from 'mongodb';
import { authDb } from './auth';
import { JournalTrade, parseJournal } from '@/lib/tradeJournal';
import { PaperAccountState } from '@/types/trading';
import { isInstrumentId } from '@/config/instruments';
import { DRAWINGS_KEY_PREFIX, DrawingSummary, summarizeDrawings } from '@/lib/drawing/summary';

/**
 * Per-user saved state. Small settings, the selected symbol/timeframe, drawings per symbol
 * and the paper account are stored as key/value pairs (the same keys the terminal used in
 * localStorage). Closed trades are separate documents so admins can query them.
 */
interface KvDoc {
  userId: ObjectId;
  key: string;
  value: string;
  updatedAt: Date;
}

export interface TradeDoc extends JournalTrade {
  userId: ObjectId;
  createdAt: Date;
}

export const KV_MAX_BYTES = 1_000_000;
export const KV_MAX_KEYS = 200;

/** Keys the terminal may save for a user. */
export function validKey(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    key.length <= 80 &&
    /^(tv_[a-z0-9_]+|chart-drawings:[a-z0-9]+)$/.test(key) &&
    // the trade journal now lives in the trades collection
    key !== 'tv_trade_journal_v1'
  );
}

async function collections() {
  const { db } = await authDb();
  return {
    kv: db.collection<KvDoc>('user_kv'),
    trades: db.collection<TradeDoc>('trades'),
  };
}

export async function loadUserState(
  userId: ObjectId
): Promise<{ kv: Record<string, string>; trades: JournalTrade[] }> {
  const { kv, trades } = await collections();
  const [rows, tradeRows] = await Promise.all([
    kv.find({ userId }).toArray(),
    trades.find({ userId }, { projection: { _id: 0, userId: 0, createdAt: 0 } }).sort({ closeTime: -1 }).limit(5000).toArray(),
  ]);
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value;
  return { kv: out, trades: tradeRows as unknown as JournalTrade[] };
}

export async function saveUserKv(
  userId: ObjectId,
  set: Record<string, string>,
  del: string[]
): Promise<void> {
  const { kv } = await collections();
  const ops = [
    ...Object.entries(set).map(([key, value]) => ({
      updateOne: {
        filter: { userId, key },
        update: { $set: { value, updatedAt: new Date() } },
        upsert: true,
      },
    })),
    ...del.map(key => ({ deleteOne: { filter: { userId, key } } })),
  ];
  if (ops.length) await kv.bulkWrite(ops, { ordered: false });
}

/** Validates trades from the browser and stores them (re-sending one is harmless). */
export async function saveTrades(userId: ObjectId, raw: unknown): Promise<number> {
  const list = parseJournal(JSON.stringify(Array.isArray(raw) ? raw.slice(0, 1000) : []));
  if (!list.length) return 0;
  const { trades } = await collections();
  await trades.bulkWrite(
    list.map(t => ({
      updateOne: {
        filter: { userId, id: t.id },
        update: { $setOnInsert: { ...t, userId, createdAt: new Date() } },
        upsert: true,
      },
    })),
    { ordered: false }
  );
  return list.length;
}

export async function clearTrades(userId: ObjectId): Promise<void> {
  const { trades } = await collections();
  await trades.deleteMany({ userId });
}

export async function deleteUserData(userId: ObjectId): Promise<void> {
  const { kv, trades } = await collections();
  await Promise.all([kv.deleteMany({ userId }), trades.deleteMany({ userId })]);
}

// ---------- admin queries ----------

export interface UserTradeSummary {
  count: number;
  wins: number;
  net: number;
  lastTradeAt: number | null;
}

export async function tradeSummaries(): Promise<Map<string, UserTradeSummary>> {
  const { trades } = await collections();
  const rows = await trades
    .aggregate<{ _id: ObjectId; count: number; wins: number; net: number; last: number }>([
      {
        $group: {
          _id: '$userId',
          count: { $sum: 1 },
          wins: { $sum: { $cond: [{ $gt: ['$pnl', 0] }, 1, 0] } },
          net: { $sum: '$pnl' },
          last: { $max: '$closeTime' },
        },
      },
    ])
    .toArray();
  return new Map(
    rows.map(r => [
      r._id.toHexString(),
      { count: r.count, wins: r.wins, net: r.net, lastTradeAt: r.last || null },
    ])
  );
}

/** Each user's paper account (balance etc.), for the admin list. */
export async function paperAccounts(): Promise<Map<string, PaperAccountState>> {
  const { kv } = await collections();
  const rows = await kv.find({ key: 'tv_paper_trading_v1' }).toArray();
  const out = new Map<string, PaperAccountState>();
  for (const r of rows) {
    try {
      out.set(r.userId.toHexString(), JSON.parse(r.value));
    } catch {
      // ignore malformed
    }
  }
  return out;
}

export async function userTrades(userId: ObjectId): Promise<JournalTrade[]> {
  return (await loadUserState(userId)).trades;
}

/** Every drawing the user has saved, on every symbol, newest first. */
export async function drawingSummaries(userId: ObjectId): Promise<DrawingSummary[]> {
  const { kv } = await collections();
  const rows = await kv.find({ userId, key: { $regex: '^chart-drawings:' } }).toArray();
  const out: DrawingSummary[] = [];
  for (const r of rows) {
    const symbol = r.key.slice(DRAWINGS_KEY_PREFIX.length);
    if (isInstrumentId(symbol)) out.push(...summarizeDrawings(symbol, r.value));
  }
  return out.sort((a, b) => b.start - a.start);
}

export async function userPaper(userId: ObjectId): Promise<PaperAccountState | null> {
  const { kv } = await collections();
  const row = await kv.findOne({ userId, key: 'tv_paper_trading_v1' });
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}
