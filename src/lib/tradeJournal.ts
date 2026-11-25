import { PRECISION_MAP } from '@/config/instruments';
import { InstrumentId, OrderSide, PaperTradeRecord } from '@/types/trading';

/**
 * Trade journal: every closed trade the trader has taken, kept in its own localStorage
 * key so it survives balance resets (the paper account's own history does not).
 */
export interface JournalTrade {
  /** Unique per journal row (a partial close and the final close of one position are two rows) */
  id: string;
  positionId: string;
  /** Paper account the trade was taken on; a balance reset starts a new account */
  accountId: string;
  instrument: InstrumentId;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  exitPrice: number;
  tp: number | null;
  sl: number | null;
  pnl: number;
  /** Price move in the trade's favour, in pips (FX/gold) or points (indices/crypto) */
  pips: number;
  reason: string;
  /** Bar times (Unix seconds) the trade opened and closed at */
  openTime: number;
  closeTime: number;
  /** Human label of the close time, e.g. "2026-11-25 14:02:11 UTC" */
  closedAt: string;
  mode: 'live' | 'replay';
}

export const JOURNAL_STORAGE_KEY = 'tv_trade_journal_v1';
/** ~300 bytes a row: 5000 rows stays well inside the localStorage quota */
export const JOURNAL_MAX = 5000;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown): number | null => (isNum(v) && v > 0 ? v : null);

export function calcPips(inst: InstrumentId, side: OrderSide, entry: number, exit: number): number {
  const pipSize = PRECISION_MAP[inst]?.pipSize || 1;
  const diff = side === 'buy' ? exit - entry : entry - exit;
  return Math.round((diff / pipSize) * 10) / 10;
}

/** Validates persisted journal JSON, dropping malformed rows. Newest first. */
export function parseJournal(raw: string | null): JournalTrade[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: JournalTrade[] = [];
  for (const x of data) {
    if (!x || typeof x !== 'object') continue;
    const t = x as Record<string, unknown>;
    if (
      typeof t.id !== 'string' ||
      typeof t.instrument !== 'string' ||
      !PRECISION_MAP[t.instrument as InstrumentId] ||
      (t.side !== 'buy' && t.side !== 'sell') ||
      !isNum(t.lots) ||
      !isNum(t.entryPrice) ||
      !isNum(t.exitPrice) ||
      !isNum(t.pnl)
    ) {
      continue;
    }
    const inst = t.instrument as InstrumentId;
    const side = t.side as OrderSide;
    out.push({
      id: t.id,
      positionId: typeof t.positionId === 'string' ? t.positionId : t.id,
      accountId: typeof t.accountId === 'string' ? t.accountId : 'legacy',
      instrument: inst,
      side,
      lots: t.lots,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      tp: numOrNull(t.tp),
      sl: numOrNull(t.sl),
      pnl: t.pnl,
      pips: isNum(t.pips) ? t.pips : calcPips(inst, side, t.entryPrice, t.exitPrice),
      reason: typeof t.reason === 'string' ? t.reason : '',
      openTime: isNum(t.openTime) ? t.openTime : 0,
      closeTime: isNum(t.closeTime) ? t.closeTime : 0,
      closedAt: typeof t.closedAt === 'string' ? t.closedAt : '',
      mode: t.mode === 'replay' ? 'replay' : 'live',
    });
  }
  return out.slice(0, JOURNAL_MAX);
}

/** Converts the paper account's old history rows so trades taken before the journal existed are kept. */
export function fromLegacyHistory(history: PaperTradeRecord[], accountId: string): JournalTrade[] {
  return history.map((h, i) => ({
    id: `${h.id}_legacy${i}`,
    positionId: h.id,
    accountId,
    instrument: h.instrument,
    side: h.side,
    lots: h.lots,
    entryPrice: h.entryPrice,
    exitPrice: h.exitPrice,
    tp: null,
    sl: null,
    pnl: h.pnl,
    pips: calcPips(h.instrument, h.side, h.entryPrice, h.exitPrice),
    reason: h.reason,
    openTime: 0,
    closeTime: h.closeBarTime || 0,
    closedAt: h.closedAt,
    mode: /replay/i.test(h.closedAt) ? 'replay' : 'live',
  }));
}

export interface JournalStats {
  count: number;
  wins: number;
  losses: number;
  winRate: number;
  net: number;
  grossWin: number;
  grossLoss: number;
  /** null when there are no losing trades */
  profitFactor: number | null;
  avgWin: number;
  avgLoss: number;
  best: number;
  worst: number;
}

export function journalStats(trades: JournalTrade[]): JournalStats {
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let best = 0;
  let worst = 0;
  for (const t of trades) {
    if (t.pnl > 0) {
      wins++;
      grossWin += t.pnl;
    } else if (t.pnl < 0) {
      losses++;
      grossLoss += -t.pnl;
    }
    best = Math.max(best, t.pnl);
    worst = Math.min(worst, t.pnl);
  }
  return {
    count: trades.length,
    wins,
    losses,
    winRate: trades.length ? (wins / trades.length) * 100 : 0,
    net: grossWin - grossLoss,
    grossWin,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    avgWin: wins ? grossWin / wins : 0,
    avgLoss: losses ? grossLoss / losses : 0,
    best,
    worst,
  };
}

const isoUtc = (sec: number) =>
  sec ? new Date(sec * 1000).toISOString().replace('T', ' ').slice(0, 19) : '';

/** Duration like "2h 15m" between two bar times; empty when the open time is unknown. */
export function fmtDuration(openSec: number, closeSec: number): string {
  if (!openSec || !closeSec || closeSec < openSec) return '';
  const mins = Math.round((closeSec - openSec) / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function journalToCsv(trades: JournalTrade[]): string {
  const header = [
    'Open Time (UTC)',
    'Close Time (UTC)',
    'Duration',
    'Symbol',
    'Side',
    'Lots',
    'Entry',
    'Exit',
    'Take Profit',
    'Stop Loss',
    'Pips/Points',
    'P&L (USD)',
    'Reason',
    'Mode',
    'Account',
  ];
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = trades.map(t => [
    isoUtc(t.openTime),
    isoUtc(t.closeTime) || t.closedAt,
    fmtDuration(t.openTime, t.closeTime),
    t.instrument.toUpperCase(),
    t.side.toUpperCase(),
    t.lots,
    t.entryPrice,
    t.exitPrice,
    t.tp ?? '',
    t.sl ?? '',
    t.pips,
    t.pnl.toFixed(2),
    t.reason,
    t.mode,
    t.accountId,
  ]);
  return [header, ...rows].map(r => r.map(esc).join(',')).join('\n');
}
